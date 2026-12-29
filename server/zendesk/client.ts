/** Cliente de la API de Zendesk con la sesión de la persona. Toda escritura pasa por `updateTicket`. */
import { PRIORITY_LABEL, STATUS_LABEL, STATUS_ORDER, type AssignAgent, type AssignGroup, type Priority, type StatusOption, type Stay, type Ticket, type TicketChanges, type TicketComment, type TicketDetail, type TicketEvent, type TicketFile, type TicketScope, type TicketStatus } from "../../shared/types.ts";
import { cookieHeader, mergeSetCookie, type ZendeskSession } from "./session.ts";

export type ZendeskErrorKind = "sesion" | "permiso" | "no-existe" | "conflicto" | "limite" | "validacion" | "red" | "servidor";

export class ZendeskError extends Error {
  kind: ZendeskErrorKind;
  /** En una escritura: no se sabe si Zendesk alcanzó a aplicarla. */
  uncertain: boolean;
  constructor(kind: ZendeskErrorKind, message: string, uncertain = false) {
    super(message);
    this.kind = kind;
    this.uncertain = uncertain;
  }
}

export type Me = { id: number; name: string; email: string; role: "end-user" | "agent" | "admin" };
export type Scope = { kind: "mios" } | { kind: "grupos" } | { kind: "vista"; id: number };
export type View = { id: number; title: string };
export type TicketHistory = { mine: { at: string; note: string }[]; statuses: { at: string; label: string; category: TicketStatus }[]; stays: Stay[] };

type Raw = Record<string, unknown>;
type Names = { users: Map<number, string>; groups: Map<number, string>; organizations: Map<number, string> };

const UA = "TikZen/1.0";
const PAGE = 100;
/** Cuánto historial de resueltos se guarda: el tablero compara 30 días con los 30 anteriores. */
const SOLVED_WINDOW_MS = 60 * 86_400_000;
const MAX_COMMENT_PAGES = 5;
/** Un ticket admite 5.000 comentarios. */
export const ALL_COMMENT_PAGES = 50;
/** Cuánto historial se lee de un ticket para saber cuándo entró y salió del grupo: hasta 1.000 cambios. */
const STAY_PAGES = 10;
const MAX_IMAGE = 15_000_000;
const IMAGE = /^image\/(png|x-png|jpe?g|pjpeg|gif|webp)$/;
/** Páginas a las que Zendesk manda cuando pide iniciar sesión. */
const LOGIN_PATH = /^\/(access|auth|login)(\/|$)|\/signin$/;

/** Si parece una imagen. Zendesk a veces la entrega como archivo genérico: ahí decide el nombre. */
function isPicture(type: string, name: string): boolean {
  const t = type.split(";")[0].trim().toLowerCase();
  return IMAGE.test(t) || ((!t || t.endsWith("/octet-stream")) && /\.(png|jpe?g|gif|webp)$/i.test(name));
}
/** Qué imagen es según su contenido, que no depende de cómo la rotulen. Nulo si no es ninguna de las que se muestran. */
function pictureType(data: Buffer): string | null {
  const text = data.toString("latin1", 0, 12);
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(text)) return "image/gif";
  return /^RIFF[^]{4}WEBP/.test(text) ? "image/webp" : null;
}
/** Dónde guarda Zendesk los archivos, además de la dirección de la cuenta. */
const FILE_HOST = /\.(zendesk|zdusercontent|zdassets)\.com$/;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" ? v : null);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Texto de un comentario que llega como HTML. */
function htmlText(html: string): string {
  const entity: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/\s*<br\s*\/?>\s*|\s*<\/(p|div|li|tr|h\d)>\s*/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[\da-f]+|\w+);/gi, (all, name: string) => {
      if (name[0] !== "#") return entity[name.toLowerCase()] ?? all;
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Mensajes sin texto propio: formularios, opciones o ubicación. Se muestra lo legible que traigan. */
function optionsText(content: Raw): string {
  const rows = [...((content.fields as Raw[] | undefined) ?? []), ...((content.items as Raw[] | undefined) ?? []), ...((content.actions as Raw[] | undefined) ?? [])];
  const text = rows.map((r) => [str(r.label) || str(r.title), str(r.text) || str(r.email) || str(r.description)].filter(Boolean).join(": ")).filter(Boolean);
  return text.join("\n") || (content.type === "location" ? "Ubicación compartida" : "");
}

function namesFrom(...pages: Raw[]): Names {
  const names: Names = { users: new Map(), groups: new Map(), organizations: new Map() };
  for (const page of pages) {
    for (const key of ["users", "groups", "organizations"] as const) {
      for (const r of (page[key] as Raw[] | undefined) ?? []) names[key].set(Number(r.id), str(r.name));
    }
  }
  return names;
}

/** El primer SLA que sigue corriendo (los pausados o cumplidos no vencen). */
function nextSla(raw: Raw): { at: string | null; metric: string | null } {
  const metrics = ((raw.slas as Raw | undefined)?.policy_metrics as Raw[] | undefined) ?? [];
  const running = metrics.filter((m) => str(m.breach_at) && m.stage !== "paused" && m.stage !== "achieved").sort((a, b) => str(a.breach_at).localeCompare(str(b.breach_at)));
  return running.length ? { at: str(running[0].breach_at), metric: str(running[0].metric) || null } : { at: null, metric: null };
}

/** Zendesk entrega las métricas dentro del ticket o en una lista aparte, según la ruta. */
function withMetrics(rows: Raw[], page: Raw): Raw[] {
  const byTicket = new Map(((page.metric_sets as Raw[] | undefined) ?? []).map((m) => [Number(m.ticket_id), m]));
  return byTicket.size ? rows.map((r) => ({ ...r, metric_set: r.metric_set ?? byTicket.get(Number(r.id)) })) : rows;
}

export function mapTicket(raw: Raw, names: Names, baseUrl: string, statuses: StatusOption[] = []): Ticket {
  const id = Number(raw.id);
  const status = (str(raw.status) || "open") as TicketStatus;
  const customStatusId = num(raw.custom_status_id);
  const metrics = raw.metric_set as Raw | undefined;
  const assigneeId = num(raw.assignee_id);
  const requesterId = num(raw.requester_id);
  const groupId = num(raw.group_id);
  const orgId = num(raw.organization_id);
  const sla = nextSla(raw);
  return {
    id,
    subject: str(raw.subject) || str(raw.raw_subject) || "(sin asunto)",
    status,
    customStatusId,
    statusLabel: (status !== "closed" && statuses.find((s) => s.id === customStatusId)?.label) || STATUS_LABEL[status],
    formId: num(raw.ticket_form_id),
    priority: (str(raw.priority) || null) as Priority | null,
    type: str(raw.type) || null,
    requester: (requesterId !== null && names.users.get(requesterId)) || "Solicitante",
    assignee: assigneeId === null ? null : (names.users.get(assigneeId) ?? null),
    assigneeId,
    group: groupId === null ? null : (names.groups.get(groupId) ?? null),
    groupId,
    organization: orgId === null ? null : (names.organizations.get(orgId) ?? null),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    createdAt: str(raw.created_at),
    updatedAt: str(raw.updated_at),
    dueAt: str(raw.due_at) || null,
    slaAt: sla.at,
    slaMetric: sla.metric,
    solvedAt: status === "solved" || status === "closed" ? str(metrics?.solved_at) || str(raw.updated_at) : null,
    firstReplyMin: num((metrics?.reply_time_in_minutes as Raw | undefined)?.calendar),
    url: baseUrl + "/agent/tickets/" + id,
  };
}

/** Mensaje de error de Zendesk en una línea (incluye los campos obligatorios que falten). */
function errorDetail(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const b = body as Raw;
  const parts: string[] = [];
  const details = b.details as Record<string, { description?: string }[]> | undefined;
  if (details && typeof details === "object") {
    for (const list of Object.values(details)) if (Array.isArray(list)) for (const d of list) if (d?.description) parts.push(d.description);
  }
  if (!parts.length) {
    const err = b.error as Raw | string | undefined;
    const text = str(b.description) || (typeof err === "object" ? str(err.message) || str(err.title) : str(err));
    if (text) parts.push(text);
  }
  return parts.join(" · ").slice(0, 400);
}

export type ZendeskDeps = {
  session(): ZendeskSession | null;
  saveSession(s: ZendeskSession): void;
  /** Estados propios de la cuenta que ya se conocen. */
  statuses?(): StatusOption[];
  timeoutMs?: number;
};

export function createZendesk(deps: ZendeskDeps) {
  let csrf: string | null = null;
  const timeoutMs = deps.timeoutMs ?? 25_000;

  async function request(method: "GET" | "PUT", path: string, body?: unknown, given?: ZendeskSession): Promise<Raw> {
    const session = given ?? deps.session();
    if (!session) throw new ZendeskError("sesion", "Zendesk no está conectado.");
    const write = method !== "GET";
    const url = session.baseUrl + path;
    for (let attempt = 1; ; attempt++) {
      const headers: Record<string, string> = { accept: "application/json", "user-agent": UA };
      if (session.kind === "oauth") headers.authorization = "Bearer " + session.token;
      else headers.cookie = cookieHeader(session.cookies);
      if (write) {
        headers["content-type"] = "application/json";
        if (session.kind === "cookies" && csrf) headers["x-csrf-token"] = csrf;
      }
      let res: Response;
      let text: string;
      try {
        res = await fetch(url, { method, headers, body: write ? JSON.stringify(body) : undefined, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
        text = await res.text();
      } catch (e) {
        if (!write && attempt === 1) {
          await wait(700);
          continue;
        }
        const slow = e instanceof Error && e.name === "TimeoutError";
        throw new ZendeskError("red", slow ? "Zendesk tardó demasiado en responder." : "No se pudo llegar a Zendesk. Revisa tu conexión.", write);
      }
      if (!given && session.kind === "cookies") {
        const merged = mergeSetCookie(session.cookies, res.headers.getSetCookie());
        // Solo si la sesión sigue siendo la misma: otra conexión pudo reemplazarla mientras tanto.
        if (merged && deps.session()?.savedAt === session.savedAt) deps.saveSession({ ...session, cookies: merged });
      }
      if (res.status === 429 && attempt <= 2) {
        const pause = Number(res.headers.get("retry-after") || 5);
        if (pause <= 20) {
          await wait(pause * 1000);
          continue;
        }
      }
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* no es JSON: se decide por el código */
      }
      if (res.ok && json && typeof json === "object") return json as Raw;
      const detail = errorDetail(json);
      const tail = detail ? " " + detail : "";
      if (res.status === 401 || (res.status >= 300 && res.status < 400)) throw new ZendeskError("sesion", "Tu sesión de Zendesk venció. Vuelve a conectarla.");
      if (res.status === 403) throw new ZendeskError("permiso", "Zendesk no te permite esta acción." + tail);
      if (res.status === 404) throw new ZendeskError("no-existe", "Ese ticket no existe o no tienes acceso.");
      if (res.status === 409) throw new ZendeskError("conflicto", "El ticket cambió mientras tanto.");
      if (res.status === 429) throw new ZendeskError("limite", "Zendesk pidió bajar el ritmo. Intenta en un minuto.");
      if (res.status >= 400 && res.status < 500) throw new ZendeskError("validacion", "Zendesk rechazó la solicitud (" + res.status + ")." + tail);
      if (!write && attempt === 1 && res.status >= 500) {
        await wait(1000);
        continue;
      }
      throw new ZendeskError("servidor", "Zendesk respondió con un error (" + res.status + ").", write);
    }
  }

  /** Quién es la persona de esta sesión. Una sesión vencida responde 200 con un usuario anónimo (id nulo). */
  async function me(given?: ZendeskSession): Promise<Me> {
    const user = (await request("GET", "/api/v2/users/me.json", undefined, given)).user as Raw | undefined;
    const id = num(user?.id);
    if (!user || id === null) throw new ZendeskError("sesion", "Tu sesión de Zendesk venció. Vuelve a conectarla.");
    if (!given) csrf = str(user.authenticity_token) || null;
    return { id, name: str(user.name), email: str(user.email), role: (str(user.role) || "end-user") as Me["role"] };
  }

  const base = () => deps.session()?.baseUrl ?? "";
  const known = () => deps.statuses?.() ?? [];
  const isAgent = (m: Me) => m.role !== "end-user";
  const INCLUDE = "users,groups,organizations,slas,metric_sets";

  async function searchPages(query: string, maxPages: number): Promise<Ticket[]> {
    const out: Ticket[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const q = new URLSearchParams({ query, sort_by: "updated_at", sort_order: "desc", per_page: String(PAGE), page: String(page), include: "tickets(" + INCLUDE + ")" });
      const res = await request("GET", "/api/v2/search.json?" + q);
      const names = namesFrom(res);
      const rows = ((res.results as Raw[]) ?? []).filter((r) => r.result_type === undefined || r.result_type === "ticket");
      out.push(...withMetrics(rows, res).map((r) => mapTicket(r, names, base(), known())));
      if (!res.next_page) break;
    }
    return out;
  }

  /** Grupos a los que pertenece la persona. */
  async function groupIds(m: Me): Promise<number[]> {
    const res = await request("GET", "/api/v2/users/" + m.id + "/group_memberships.json?per_page=100");
    return ((res.group_memberships as Raw[]) ?? []).map((g) => num(g.group_id)).filter((x) => x !== null);
  }

  /** Condición de búsqueda con los grupos de la persona, o null si no tiene. */
  async function myGroups(m: Me): Promise<string | null> {
    const ids = await groupIds(m);
    // Varias condiciones del mismo campo se suman (o una, u otra) en la búsqueda de Zendesk.
    return ids.length ? ids.map((id) => "group:" + id).join(" ") : null;
  }

  /** Lo que hay ahora en los grupos de la persona, con o sin responsable. */
  async function groupTickets(m: Me, solvedDays: number): Promise<TicketScope> {
    if (!isAgent(m)) throw new ZendeskError("permiso", "Hace falta una cuenta de agente para ver los tickets de un grupo.");
    const who = await myGroups(m);
    if (!who) return { list: [], truncated: false, noGroups: true };
    const active = await searchPages("type:ticket status<solved " + who, 10);
    const solved = await searchPages("type:ticket solved>=" + new Date(Date.now() - solvedDays * 86_400_000).toISOString().slice(0, 10) + " " + who, 3);
    return { list: [...new Map([...solved, ...active].map((t) => [t.id, t])).values()], truncated: active.length >= 10 * PAGE, noGroups: false };
  }

  /** Tickets por seguir: los activos del alcance elegido y los resueltos hace poco. */
  async function listTickets(m: Me, scope: Scope): Promise<Ticket[]> {
    const found = new Map<number, Ticket>();
    const add = (list: Ticket[]) => {
      for (const t of list) {
        const other = found.get(t.id);
        if (!other || other.updatedAt <= t.updatedAt) found.set(t.id, { ...t, firstReplyMin: t.firstReplyMin ?? other?.firstReplyMin ?? null });
      }
    };
    if (!isAgent(m)) {
      const res = await request("GET", "/api/v2/requests.json?per_page=100&sort_by=updated_at&sort_order=desc&include=users,groups,organizations");
      add(((res.requests as Raw[]) ?? []).map((r) => requestTicket(r, namesFrom(res), m)));
    } else if (scope.kind === "vista") {
      for (let page = 1; page <= 5; page++) {
        const res = await request("GET", "/api/v2/views/" + scope.id + "/tickets.json?per_page=100&page=" + page + "&include=" + INCLUDE);
        add(withMetrics((res.tickets as Raw[]) ?? [], res).map((r) => mapTicket(r, namesFrom(res), base(), known())));
        if (!res.next_page) break;
      }
    } else {
      let who = "assignee:" + m.id;
      if (scope.kind === "grupos") who = (await myGroups(m)) ?? who;
      add(await searchPages("type:ticket status<solved " + who, 10));
      add(await searchPages("type:ticket solved>=" + new Date(Date.now() - SOLVED_WINDOW_MS).toISOString().slice(0, 10) + " " + who, 5));
      // La búsqueda tarda minutos en indexar; la lista directa de asignados trae lo más reciente al instante.
      const res = await request("GET", "/api/v2/users/" + m.id + "/tickets/assigned.json?sort_by=updated_at&sort_order=desc&per_page=100&include=" + INCLUDE);
      add(withMetrics((res.tickets as Raw[]) ?? [], res).map((r) => mapTicket(r, namesFrom(res), base(), known())));
    }
    const since = new Date(Date.now() - SOLVED_WINDOW_MS).toISOString();
    return [...found.values()].filter((t) => t.solvedAt === null || t.solvedAt >= since);
  }

  /** Un solicitante ve sus tickets como "solicitudes", con menos campos. */
  function requestTicket(raw: Raw, names: Names, m: Me): Ticket {
    const t = mapTicket(raw, names, base(), known());
    return { ...t, requester: num(raw.requester_id) === m.id ? m.name : t.requester, url: base() + "/hc/requests/" + t.id };
  }

  async function getTicket(m: Me, id: number): Promise<Ticket> {
    if (!isAgent(m)) {
      const res = await request("GET", "/api/v2/requests/" + id + ".json?include=users,groups,organizations");
      return requestTicket(res.request as Raw, namesFrom(res), m);
    }
    const res = await request("GET", "/api/v2/tickets/" + id + ".json?include=" + INCLUDE);
    return mapTicket(withMetrics([res.ticket as Raw], res)[0], namesFrom(res), base(), known());
  }

  /** Varios tickets por su número. Zendesk omite los que no existen o no se pueden ver. */
  async function ticketsById(m: Me, ids: number[]): Promise<Ticket[]> {
    if (!isAgent(m)) throw new ZendeskError("permiso", "Hace falta una cuenta de agente para seguir tickets.");
    const out: Ticket[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const res = await request("GET", "/api/v2/tickets/show_many.json?ids=" + ids.slice(i, i + 100).join(",") + "&include=" + INCLUDE);
      out.push(...withMetrics((res.tickets as Raw[]) ?? [], res).map((r) => mapTicket(r, namesFrom(res), base(), known())));
    }
    return out;
  }

  /** Estados propios de la cuenta, en el orden en que se muestran. Vacío si la cuenta no los usa. */
  async function statuses(m: Me): Promise<StatusOption[]> {
    const optional = (e: unknown): Raw => {
      if (e instanceof ZendeskError && (e.kind === "permiso" || e.kind === "no-existe" || e.kind === "validacion")) return {};
      throw e;
    };
    const list = ((await request("GET", "/api/v2/custom_statuses.json?active=true").catch(optional)).custom_statuses as Raw[] | undefined) ?? [];
    const links = list.length && isAgent(m) ? (((await request("GET", "/api/v2/ticket_form_statuses.json").catch(optional)).ticket_form_statuses as Raw[] | undefined) ?? []) : [];
    return list
      .filter((s) => s.active !== false)
      .map((s): StatusOption => {
        const id = Number(s.id);
        const category = str(s.status_category) as StatusOption["category"];
        return {
          id,
          label: ((!isAgent(m) && str(s.end_user_label)) || str(s.agent_label)).trim() || STATUS_LABEL[category],
          category,
          isDefault: s.default === true,
          forms: links.filter((l) => Number(l.custom_status_id) === id).map((l) => Number(l.ticket_form_id)),
        };
      })
      .sort((a, b) => STATUS_ORDER.indexOf(a.category) - STATUS_ORDER.indexOf(b.category) || Number(b.isDefault) - Number(a.isDefault));
  }

  /** Últimos comentarios, del más antiguo al más nuevo. */
  async function comments(m: Me, ticket: Ticket, limit = PAGE, pages = 1): Promise<{ list: TicketComment[]; truncated: boolean }> {
    const list: TicketComment[] = [];
    let more = true;
    for (let page = 1; more && page <= pages; page++) {
      const root = isAgent(m) ? "/api/v2/tickets/" : "/api/v2/requests/";
      const res = await request("GET", root + ticket.id + "/comments.json?include=users" + (isAgent(m) ? "&include_inline_images=true" : "") + "&sort_order=desc&per_page=" + limit + "&page=" + page);
      list.push(...readComments(res, m));
      more = Boolean(res.next_page);
    }
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
    return { list, truncated: more };
  }

  function readComments(res: Raw, m: Me): TicketComment[] {
    const roles = new Map(((res.users as Raw[]) ?? []).map((u) => [Number(u.id), { name: str(u.name), role: str(u.role), agent: u.agent === true }]));
    return ((res.comments as Raw[]) ?? []).map((c): TicketComment => {
      const authorId = num(c.author_id);
      const who = authorId === null ? undefined : roles.get(authorId);
      const staff = who ? who.agent || (who.role !== "" && who.role !== "end-user") : false;
      return {
        id: Number(c.id),
        author: who?.name || "Sistema",
        authorId,
        role: authorId === m.id ? "yo" : staff ? "agente" : "solicitante",
        public: c.public !== false,
        body: (str(c.plain_body) || str(c.body)).replace(/&nbsp;/g, " ").trim(),
        createdAt: str(c.created_at),
        attachments: files(c.attachments),
      };
    });
  }

  /** Una imagen de un comentario. La sesión solo se envía a la dirección de la cuenta, nunca al sitio donde está el archivo. */
  async function image(id: number): Promise<{ type: string; data: Buffer }> {
    let a: Raw | undefined;
    try {
      a = (await request("GET", "/api/v2/attachments/" + id + ".json")).attachment as Raw | undefined;
    } catch (e) {
      if (!(e instanceof ZendeskError) || (e.kind !== "permiso" && e.kind !== "no-existe")) throw e;
      // Algunas cuentas no dejan consultar el adjunto suelto: sirve la dirección que ya vino con el comentario.
      const url = pictures.get(id);
      if (!url) throw no("Zendesk no encontró la imagen o no te permite verla.");
      return download(url);
    }
    if (!a || a.deleted === true || a.malware_scan_result === "malware_found" || !isPicture(str(a.content_type), str(a.file_name))) throw no("Esa imagen no se puede mostrar.");
    if (Number(a.size) > MAX_IMAGE) throw no("La imagen es demasiado grande para mostrarla aquí.");
    return download(str(a.content_url));
  }

  /** Imagen de un mensaje de chat que ya se leyó. La dirección no la elige quien la pide. */
  async function chatImage(id: string): Promise<{ type: string; data: Buffer }> {
    const url = media.get(id);
    if (!url) throw no("Vuelve a abrir el ticket para ver esa imagen.");
    return download(url);
  }

  const media = new Map<string, string>();
  const pictures = new Map<number, string>();
  const no = (why: string) => new ZendeskError("validacion", why);

  /**
   * Un adjunto puede venir con la dirección de otra marca o con una propia de la empresa. Es el mismo archivo de la
   * cuenta, así que primero se pide a la dirección donde la persona tiene su sesión.
   */
  async function download(from: string): Promise<{ type: string; data: Buffer }> {
    const session = deps.session();
    if (!session) throw new ZendeskError("sesion", "Zendesk no está conectado.");
    if (!URL.canParse(from)) throw no("Zendesk no dio una dirección válida para la imagen.");
    const u = new URL(from);
    if (u.origin !== session.baseUrl && u.pathname.startsWith("/attachments/token/")) {
      const found = await fetchImage(session.baseUrl + u.pathname + u.search, session).catch(() => null);
      if (found) return found;
    }
    return fetchImage(from, session);
  }

  async function fetchImage(from: string, session: ZendeskSession): Promise<{ type: string; data: Buffer }> {
    let u = new URL(from);
    for (let hop = 0; hop < 5; hop++) {
      const own = u.origin === session.baseUrl;
      if (!own && (u.protocol !== "https:" || !FILE_HOST.test(u.hostname))) throw no("Zendesk la entrega desde " + u.hostname + ", una dirección que TikZen no reconoce.");
      if (hop > 0 && LOGIN_PATH.test(u.pathname)) throw no("Zendesk pidió iniciar sesión en " + u.hostname + " para entregar la imagen.");
      const headers: Record<string, string> = { accept: "image/*,*/*;q=0.8", "user-agent": UA };
      if (own && session.kind === "oauth") headers.authorization = "Bearer " + session.token;
      else if (own && session.kind === "cookies") headers.cookie = cookieHeader(session.cookies);
      let res: Response;
      let data: Buffer;
      try {
        res = await fetch(u, { headers, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
        const skip = !res.ok || Number(res.headers.get("content-length")) > MAX_IMAGE;
        if (skip) await res.body?.cancel();
        data = skip ? Buffer.alloc(0) : Buffer.from(await res.arrayBuffer());
      } catch {
        throw new ZendeskError("red", "No se pudo descargar la imagen de " + u.hostname + ".");
      }
      const next = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && next && URL.canParse(next, u.href)) {
        u = new URL(next, u);
        continue;
      }
      if (!res.ok) throw no(u.hostname + " respondió con un error (" + res.status + ") al pedir la imagen.");
      if (!data.length || data.length > MAX_IMAGE) throw no(data.length || Number(res.headers.get("content-length")) > MAX_IMAGE ? "La imagen es demasiado grande para mostrarla aquí." : "La imagen llegó vacía.");
      const type = pictureType(data);
      if (!type) throw no("Lo que entregó " + u.hostname + " no es una imagen PNG, JPG, GIF o WebP.");
      return { type, data };
    }
    throw no("Zendesk no entregó la imagen.");
  }

  /** Cambios de estado, grupo, responsable, prioridad y asunto, como los eventos que muestra Zendesk. */
  async function events(m: Me, id: number, groups: AssignGroup[] = []): Promise<TicketEvent[]> {
    if (!isAgent(m)) return [];
    const audits: Raw[] = [];
    const users = new Map<number, string>();
    const groupNames = new Map(groups.map((g) => [g.id, g.name]));
    for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
      const res = await request("GET", "/api/v2/tickets/" + id + "/audits.json?include=users,groups&sort_order=desc&per_page=100&page=" + page);
      audits.push(...((res.audits as Raw[]) ?? []));
      const names = namesFrom(res);
      names.users.forEach((v, k) => users.set(k, v));
      names.groups.forEach((v, k) => groupNames.set(k, v));
      if (!res.next_page) break;
    }
    const changes = (a: Raw) => ((a.events as Raw[]) ?? []).filter((e) => e.type === "Change");
    const people = new Set<number>();
    for (const a of audits) {
      const list = changes(a);
      if (list.length) people.add(Number(a.author_id));
      for (const e of list) if (e.field_name === "assignee_id") [e.value, e.previous_value].forEach((v) => people.add(Number(v)));
    }
    const unknown = [...people].filter((x) => x > 0 && !users.has(x)).slice(0, 100);
    if (unknown.length) namesFrom(await request("GET", "/api/v2/users/show_many.json?ids=" + unknown.join(",")).catch(() => ({}))).users.forEach((v, k) => users.set(k, v));
    const show: Record<string, [string, (v: unknown) => string | null]> = {
      custom_status_id: ["Estado", (v) => known().find((s) => s.id === Number(v))?.label ?? null],
      status: ["Estado", (v) => STATUS_LABEL[str(v) as TicketStatus] ?? null],
      group_id: ["Grupo", (v) => (v ? (groupNames.get(Number(v)) ?? "Otro grupo") : "Sin grupo")],
      assignee_id: ["Responsable", (v) => (v ? (users.get(Number(v)) ?? "Otra persona") : "Nadie")],
      priority: ["Prioridad", (v) => (v ? (PRIORITY_LABEL[str(v) as Priority] ?? null) : "Sin prioridad")],
      subject: ["Asunto", (v) => str(v) || null],
    };
    return audits
      .map((a): TicketEvent => {
        const list = changes(a);
        const own = list.some((e) => e.field_name === "custom_status_id" && show.custom_status_id[1](e.value));
        const out = list.flatMap((e) => {
          const field = str(e.field_name);
          if (!Object.hasOwn(show, field) || (field === "status" && own)) return [];
          const [what, name] = show[field];
          const to = name(e.value);
          return to === null ? [] : [{ what, from: e.previous_value === undefined ? null : name(e.previous_value), to }];
        });
        const author = Number(a.author_id);
        return { id: Number(a.id), at: str(a.created_at), author: author > 0 ? (users.get(author) ?? "Otra persona") : "Zendesk (automático)", changes: out.filter((c) => c.from !== c.to) };
      })
      .filter((e) => e.changes.length)
      .sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  }

  async function detail(m: Me, id: number, pages = MAX_COMMENT_PAGES): Promise<TicketDetail> {
    const ticket = await getTicket(m, id);
    const [{ list, truncated }, log] = await Promise.all([comments(m, ticket, PAGE, pages), isAgent(m) ? conversation(m, id, pages) : { messages: [], comments: [], error: undefined }]);
    // Con el historial recortado, lo más viejo queda fuera a propósito.
    const from = truncated && list.length ? list[0].createdAt : "";
    const seen = new Set(list.map((c) => c.id));
    const near = (a: TicketComment, b: TicketComment) => a.public === b.public && Math.abs(Date.parse(a.createdAt) - Date.parse(b.createdAt)) < 2000;
    const missing = log.comments.filter((c) => !seen.has(c.id) && !list.some((x) => near(x, c)));
    const all = [...list, ...[...missing, ...log.messages].filter((c) => c.createdAt >= from)].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    return { ticket, comments: all, truncated, ...(log.error ? { chatError: log.error } : {}) };
  }

  function file(a: Raw): TicketFile {
    const url = safeUrl(str(a.content_url));
    const image = isPicture(str(a.content_type), str(a.file_name)) && a.malware_scan_result !== "malware_found";
    if (image && url) {
      if (pictures.size > 2000) pictures.clear();
      pictures.set(Number(a.id), url);
    }
    return { id: Number(a.id), name: str(a.file_name), size: Number(a.size) || 0, image, url };
  }
  const safeUrl = (u: string) => (/^https:\/\//.test(u) || (base() && u.startsWith(base() + "/")) ? u : null);
  const files = (list: unknown) => ((list as Raw[] | undefined) ?? []).filter((a) => a.deleted !== true).map(file);

  /** Archivo que viene dentro de un mensaje, no como adjunto del ticket. */
  function mediaFile(id: string, name: string, type: string, size: number, url: string): TicketFile {
    const image = isPicture(type, name) && safeUrl(url) !== null;
    if (image) {
      if (media.size > 2000) media.clear();
      media.set(id, url);
    }
    return { id: "chat/" + encodeURIComponent(id), name: name || "archivo", size, image, url: safeUrl(url) };
  }

  /**
   * Mensajes de chat y mensajería (web, WhatsApp…). Zendesk no los entrega como comentarios: están en el registro de
   * conversación y, en los chats anteriores a él, en el historial del ticket.
   */
  async function conversation(m: Me, id: number, pages: number): Promise<{ messages: TicketComment[]; comments: TicketComment[]; error?: string }> {
    const messages: TicketComment[] = [];
    const comments: TicketComment[] = [];
    let error: string | undefined;
    const role = (userId: number | null, type: string, subtypes: unknown = []): TicketComment["role"] =>
      userId === m.id ? "yo" : /^(bot|system)$/.test(type) || (Array.isArray(subtypes) && subtypes.some((x) => x === "ai" || x === "bot")) ? "bot" : /^(agent|admin)$/.test(type) ? "agente" : "solicitante";
    try {
      let after = "";
      for (let page = 1; page <= pages; page++) {
        const res = await request("GET", "/api/v2/tickets/" + id + "/conversation_log?sort=-created_at&page%5Bsize%5D=100" + (after && "&page%5Bafter%5D=" + encodeURIComponent(after)));
        for (const e of (res.events as Raw[]) ?? []) {
          const by = (e.author as Raw) ?? {};
          const what = (e.content as Raw) ?? {};
          const meta = (e.metadata as Raw) ?? {};
          const key = str(e.id) || str(e.reference);
          const authorId = num(by["zen:support:user_id"]);
          const raw = str(what.text) || str(what.body);
          const entry: TicketComment = {
            id: 0,
            author: str(by.display_name) || "Sin nombre",
            authorId,
            role: role(authorId, str(by.type), by.subtypes),
            public: meta.public !== false,
            body: what.type === "html" || e.type === "Comment" ? htmlText(raw) : raw.trim(),
            createdAt: str(e.created_at),
            attachments: files(e.attachments),
          };
          if (e.type === "Comment") {
            comments.push({ ...entry, id: Number(/(\d+)$/.exec(str(e.reference))?.[1] ?? 0) });
            continue;
          }
          if (str(what.media_url)) entry.attachments.push(mediaFile(key, str(what.alt_text), str(what.media_type), Number(what.media_size) || 0, str(what.media_url)));
          if (!entry.body) entry.body = optionsText(what);
          messages.push({ ...entry, chat: key });
        }
        after = str((res.meta as Raw | undefined)?.after_cursor);
        if ((res.meta as Raw | undefined)?.has_more !== true || !after) break;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    if (messages.length) return { messages, comments };
    try {
      for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
        const res = await request("GET", "/api/v2/tickets/" + id + "/audits.json?sort_order=desc&per_page=100&page=" + page);
        for (const a of (res.audits as Raw[]) ?? []) {
          for (const e of (a.events as Raw[]) ?? []) {
            const chat = e.type === "ChatStartedEvent" ? (e.value as Raw | undefined) : undefined;
            for (const h of (chat?.history as Raw[] | undefined) ?? []) {
              const isFile = h.type === "ChatFileAttachment";
              if (h.type !== "ChatMessage" && !isFile) continue;
              const key = str(h.message_id) || str(chat?.chat_id) + ":" + h.chat_index;
              const authorId = num(h.actor_id);
              messages.push({
                id: 0,
                chat: key,
                author: str(h.actor_name) || "Sin nombre",
                authorId,
                role: role(authorId, str(h.actor_type)),
                public: true,
                body: str(h.message).trim(),
                createdAt: num(h.timestamp) ? new Date(Number(h.timestamp)).toISOString() : str(a.created_at),
                attachments: isFile ? [mediaFile(key, str(h.filename), str(h.mime_type), Number(h.size) || 0, str(h.url))] : [],
              });
            }
          }
        }
        if (!res.next_page) break;
      }
    } catch (e) {
      error ??= e instanceof Error ? e.message : String(e);
    }
    return { messages, comments, ...(error && !messages.length ? { error } : {}) };
  }

  async function search(m: Me, text: string): Promise<Ticket[]> {
    if (isAgent(m)) return (await searchPages("type:ticket " + text, 1)).slice(0, 50);
    const res = await request("GET", "/api/v2/requests/search.json?per_page=50&query=" + encodeURIComponent(text));
    return ((res.requests as Raw[]) ?? []).map((r) => requestTicket(r, namesFrom(res), m));
  }

  /** Tickets donde la persona pudo trabajar desde un día, aunque hoy los tenga alguien más. */
  async function workedTickets(m: Me, since: string, by = ["assignee:", "commenter:"]): Promise<Ticket[]> {
    if (!isAgent(m)) throw new ZendeskError("permiso", "Hace falta una cuenta de agente para revisar tu gestión.");
    const found = new Map<number, Ticket>();
    for (const who of by) for (const t of await searchPages("type:ticket updated>=" + since + " " + who + m.id, 3)) found.set(t.id, t);
    return [...found.values()];
  }

  /** Historial de un ticket: qué hizo la persona, en qué estado quedó tras cada cambio y sus períodos en los grupos dados. */
  async function history(m: Me, t: Ticket, groups: Set<number>): Promise<TicketHistory> {
    const out: TicketHistory = { mine: [], statuses: [], stays: [] };
    const audits: Raw[] = [];
    for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
      const res = await request("GET", "/api/v2/tickets/" + t.id + "/audits.json?per_page=100&page=" + page);
      audits.push(...((res.audits as Raw[]) ?? []));
      for (const a of (res.audits as Raw[]) ?? []) {
        const at = str(a.created_at);
        const events = (a.events as Raw[]) ?? [];
        const value = (field: string) => events.find((e) => (e.type === "Change" || e.type === "Create") && e.field_name === field)?.value;
        const own = known().find((s) => s.id === Number(value("custom_status_id")));
        const category = str(value("status")) as TicketStatus;
        const status = own ? { label: own.label, category: own.category as TicketStatus } : STATUS_LABEL[category] ? { label: STATUS_LABEL[category], category } : null;
        if (status) out.statuses.push({ at, ...status });
        if (num(a.author_id) !== m.id) continue;
        const comment = events.find((e) => e.type === "Comment");
        const note = comment ? (str(comment.plain_body) || str(comment.body)).replace(/&nbsp;/g, " ").trim() : "";
        // Pasar el ticket a otro grupo también es gestión, aunque no se escriba nada.
        if (note || status || events.some((e) => e.type === "Change" && e.field_name === "group_id")) out.mine.push({ at, note });
      }
      if (!res.next_page) {
        out.stays = readStays(m, t, groups, audits, true);
        break;
      }
    }
    const byDate = (x: { at: string }, y: { at: string }) => x.at.localeCompare(y.at);
    out.mine.sort(byDate);
    out.statuses.sort(byDate);
    return out;
  }

  async function stays(m: Me, t: Ticket, groups: Set<number>): Promise<Stay[]> {
    const audits: Raw[] = [];
    let complete = false;
    for (let page = 1; page <= STAY_PAGES && !complete; page++) {
      const res = await request("GET", "/api/v2/tickets/" + t.id + "/audits.json?sort_order=desc&per_page=100&page=" + page);
      audits.push(...((res.audits as Raw[]) ?? []));
      complete = !res.next_page;
    }
    return readStays(m, t, groups, audits, complete);
  }

  /**
   * Períodos del ticket en los grupos dados, según su historial. Empieza uno cuando llega al grupo o se reabre, y
   * termina cuando pasa a otro grupo o se resuelve. El cierre automático de Zendesk, días después, no cuenta.
   */
  function readStays(m: Me, t: Ticket, groups: Set<number>, audits: Raw[], complete: boolean): Stay[] {
    audits.sort((a, b) => str(a.created_at).localeCompare(str(b.created_at)) || Number(a.id) - Number(b.id));
    const id = (v: unknown) => Number(v) || null;
    const solved = (v: unknown) => v === "solved" || v === "closed";
    // Una regla puede cambiar lo mismo varias veces en un instante: vale cómo quedó.
    const last = (a: Raw, type: string, field: string) => ((a.events as Raw[]) ?? []).findLast((e) => e.type === type && e.field_name === field);
    const initial = (field: string, now: number | null) => {
      const created = audits.map((a) => last(a, "Create", field)).find(Boolean);
      const changed = audits.flatMap((a) => (a.events as Raw[]) ?? []).find((e) => e.type === "Change" && e.field_name === field);
      return created ? id(created.value) : changed ? id(changed.previous_value) : now;
    };
    let group = initial("group_id", t.groupId);
    let holder = initial("assignee_id", t.assigneeId);
    let done = audits.some((a) => solved(last(a, "Create", "status")?.value));

    const out: Stay[] = [];
    const inside = () => group !== null && groups.has(group) && !done;
    // Con el historial incompleto no se sabe cuándo llegó por primera vez: se cuenta desde el siguiente ingreso.
    if (group !== null && groups.has(group) && complete) out.push({ groupId: group, from: t.createdAt, to: done ? t.createdAt : null, ...(done ? { end: "resuelto" as const, mine: holder === m.id } : {}) });
    let open = inside() && complete;
    for (const a of audits) {
      const before = group;
      const had = holder;
      const was = inside();
      const move = last(a, "Change", "group_id");
      if (move) group = id(move.value);
      const handed = last(a, "Change", "assignee_id");
      if (handed) holder = id(handed.value);
      const status = last(a, "Change", "status");
      const own = known().find((s) => s.id === Number(last(a, "Change", "custom_status_id")?.value));
      if (status) done = solved(status.value);
      else if (own) done = own.category === "solved";
      const at = str(a.created_at);
      if (open && (!inside() || group !== before)) {
        // Entre dos grupos de la persona solo es una devolución si ella deja de tenerlo.
        const away = group !== before && (group === null || !groups.has(group) || (had === m.id && holder !== m.id));
        Object.assign(out.at(-1)!, { to: at, end: done ? "resuelto" : away ? "devuelto" : "movido", next: group, mine: had === m.id || holder === m.id || num(a.author_id) === m.id } satisfies Partial<Stay>);
        open = false;
      }
      if (inside() && (!was || group !== before)) {
        out.push({ groupId: group!, from: at, to: null });
        open = true;
      }
    }
    return out;
  }

  /** Grupos a los que se puede pasar un ticket. */
  async function assignableGroups(): Promise<AssignGroup[]> {
    const out: AssignGroup[] = [];
    for (let page = 1; page <= 10; page++) {
      const res = await request("GET", "/api/v2/groups/assignable.json?per_page=100&page=" + page);
      for (const g of (res.groups as Raw[]) ?? []) if (g.deleted !== true) out.push({ id: Number(g.id), name: str(g.name).trim() });
      if (!res.next_page) break;
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  }

  /** Personas de un grupo que pueden recibir tickets. */
  async function groupAgents(groupId: number): Promise<AssignAgent[]> {
    const ids: number[] = [];
    const names = new Map<number, string>();
    const learn = (users: unknown) => ((users as Raw[] | undefined) ?? []).forEach((u) => names.set(Number(u.id), str(u.name)));
    for (let page = 1; page <= 5; page++) {
      const res = await request("GET", "/api/v2/groups/" + groupId + "/memberships/assignable.json?include=users&per_page=100&page=" + page);
      ids.push(...((res.group_memberships as Raw[]) ?? []).map((g) => Number(g.user_id)));
      learn(res.users);
      if (!res.next_page) break;
    }
    const unknown = ids.filter((id) => !names.has(id));
    for (let i = 0; i < unknown.length; i += 100) learn((await request("GET", "/api/v2/users/show_many.json?ids=" + unknown.slice(i, i + 100).join(","))).users);
    return [...new Set(ids)].map((id) => ({ id, name: names.get(id) || "Agente " + id })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  }

  /** Nombres de varias personas por su número. */
  async function userNames(ids: number[]): Promise<Map<number, string>> {
    const res = await request("GET", "/api/v2/users/show_many.json?ids=" + ids.slice(0, 100).join(","));
    return namesFrom(res).users;
  }

  async function views(): Promise<View[]> {
    const res = await request("GET", "/api/v2/views/active.json?per_page=100");
    return ((res.views as Raw[]) ?? []).map((v) => ({ id: Number(v.id), title: str(v.title) }));
  }

  /**
   * Única escritura. Antes confirma la sesión y toma un token CSRF nuevo; Zendesk la rechaza (409) si el ticket
   * cambió desde `ticket.updatedAt`.
   */
  async function updateTicket(ticket: Ticket, changes: TicketChanges): Promise<Ticket> {
    const m = await me();
    const comment = changes.comment ? { body: changes.comment.body, public: changes.comment.public } : undefined;
    if (!isAgent(m)) {
      const res = await request("PUT", "/api/v2/requests/" + ticket.id + ".json", { request: { comment: { body: comment?.body } } });
      return { ...requestTicket(res.request as Raw, namesFrom(), m), group: ticket.group, organization: ticket.organization, assignee: ticket.assignee };
    }
    const body: Raw = { safe_update: true, updated_stamp: ticket.updatedAt };
    if (comment) body.comment = comment;
    const option = known().find((s) => s.id === changes.customStatusId);
    // Con un solo estado en la categoría basta la categoría, que también acepta una cuenta sin estados propios.
    if (option && known().filter((s) => s.category === option.category).length === 1) body.status = option.category;
    else if (changes.customStatusId) body.custom_status_id = changes.customStatusId;
    else if (changes.status) body.status = changes.status;
    if (changes.assign) {
      body.group_id = changes.assign.groupId;
      body.assignee_id = changes.assign.userId;
    } else if (changes.assignToMe) body.assignee_id = m.id;
    if (changes.addTags?.length || changes.removeTags?.length) {
      const drop = new Set(changes.removeTags ?? []);
      body.tags = [...new Set([...ticket.tags, ...(changes.addTags ?? [])])].filter((t) => !drop.has(t));
    }
    const res = await request("PUT", "/api/v2/tickets/" + ticket.id + ".json", { ticket: body });
    const saved = mapTicket(res.ticket as Raw, namesFrom(), base(), known());
    // La respuesta no trae nombres ni SLA: se conservan los que ya se conocían.
    return {
      ...saved,
      requester: ticket.requester,
      organization: ticket.organization,
      group: saved.groupId === ticket.groupId ? ticket.group : saved.groupId === changes.assign?.groupId ? (changes.assign?.group ?? null) : null,
      assignee: saved.assigneeId === null ? null : saved.assigneeId === m.id ? m.name : saved.assigneeId === ticket.assigneeId ? ticket.assignee : saved.assigneeId === changes.assign?.userId ? (changes.assign?.user ?? null) : null,
      slaAt: saved.status === "solved" ? null : ticket.slaAt,
      slaMetric: ticket.slaMetric,
      firstReplyMin: ticket.firstReplyMin,
    };
  }

  return { me, statuses, groupIds, stays, listTickets, groupTickets, getTicket, comments, detail, search, workedTickets, history, image, chatImage, events, ticketsById, assignableGroups, groupAgents, userNames, views, updateTicket, resetToken: () => void (csrf = null) };
}

export type Zendesk = ReturnType<typeof createZendesk>;
