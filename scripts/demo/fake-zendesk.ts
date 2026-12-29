/**
 * Zendesk de mentira, en este equipo y en memoria, para la demostración y las pruebas. Imita lo que TikZen usa:
 * sesión por cookies, token CSRF, usuario anónimo al vencer, búsqueda, comentarios y rechazo si el ticket cambió.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";
import { startFakeRadar } from "./fake-radar.ts";

type FakeComment = { id: number; author_id: number; body: string; public: boolean; created_at: string; attachments: FakeFile[] };
type FakeFile = { id: number; file_name: string; size: number; content_type: string; content_url: string; inline: boolean };
type FakeMessage = { id: string; at: string; by: { type: string; id: number; name: string; subtypes?: string[] }; content: Record<string, unknown> };
type FakeAudit = { id: number; author_id: number; created_at: string; events: Record<string, unknown>[] };
export type FakeTicket = {
  id: number;
  subject: string;
  status: string;
  priority: string | null;
  type: string | null;
  requester_id: number;
  assignee_id: number | null;
  group_id: number;
  organization_id: number;
  tags: string[];
  created_at: string;
  updated_at: string;
  due_at: string | null;
  custom_status_id?: number;
  ticket_form_id: number;
  first_reply_min?: number;
  slas?: { policy_metrics: { breach_at: string; stage: string; metric: string }[] };
  comments: FakeComment[];
  /** Cambios que no son comentarios. */
  changes: FakeAudit[];
  /** Mensajes de chat: como en Zendesk, no salen en los comentarios. */
  chat: FakeMessage[];
};

/** Una captura de pantalla inventada: barras de colores sobre fondo claro. */
function drawing(): Buffer {
  const [w, h] = [420, 170];
  const rows = Buffer.alloc(h * (w * 3 + 1));
  const paint = (x0: number, y0: number, x1: number, y1: number, rgb: number[]) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgb.forEach((c, i) => (rows[y * (w * 3 + 1) + 1 + x * 3 + i] = c));
  };
  paint(0, 0, w, h, [238, 242, 241]);
  paint(0, 0, w, 26, [13, 118, 105]);
  for (let i = 0; i < 4; i++) paint(18, 44 + i * 30, 180 + ((i * 97) % 220), 60 + i * 30, i === 1 || i === 2 ? [201, 74, 74] : [170, 184, 181]);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const USERS = [
  { id: 1, name: "Persona Demo", email: "persona@example.com", role: "agent" },
  { id: 2, name: "Otra Agente", email: "agente@example.com", role: "agent" },
  { id: 3, name: "Nora Segundo Nivel", email: "nora@example.com", role: "agent" },
  { id: 4, name: "Diego Desarrollo", email: "diego@example.com", role: "agent" },
  { id: 11, name: "Ana Prueba", email: "ana@example.com", role: "end-user" },
  { id: 12, name: "Luis Ejemplo", email: "luis@example.com", role: "end-user" },
  { id: 13, name: "Marta Ficticia", email: "marta@example.com", role: "end-user" },
];
const GROUPS = [{ id: 21, name: "Datos" }, { id: 22, name: "Soporte" }, { id: 23, name: "N2 - Mesa" }, { id: 24, name: "Desarrollo" }];
/** Quién está en cada grupo. */
const MEMBERS: Record<number, number[]> = { 21: [1, 2], 22: [1, 2], 23: [3], 24: [4] };
const ORGS = [{ id: 31, name: "Entidad Demo" }];

/** Como los de una cuenta real: varios nombres propios por cada categoría fija. */
export const STATUSES = [
  { id: 501, status_category: "new", agent_label: "Nuevo", end_user_label: "Recibido", active: true, default: true },
  { id: 502, status_category: "open", agent_label: "Abierto", end_user_label: "Abierto", active: true, default: true },
  { id: 503, status_category: "open", agent_label: "En curso", end_user_label: "Abierto", active: true, default: false },
  { id: 504, status_category: "pending", agent_label: "Espera por cliente", end_user_label: "Esperamos tu respuesta", active: true, default: true },
  { id: 505, status_category: "hold", agent_label: "En espera", end_user_label: "Abierto", active: true, default: true },
  { id: 506, status_category: "hold", agent_label: "En aprobación", end_user_label: "Abierto", active: true, default: false },
  { id: 507, status_category: "solved", agent_label: "Resuelto", end_user_label: "Resuelto", active: true, default: true },
  { id: 508, status_category: "solved", agent_label: "Resuelto por notificar", end_user_label: "Resuelto", active: true, default: false },
  { id: 510, status_category: "open", agent_label: "Bloqueado", end_user_label: "Abierto", active: true, default: false },
  { id: 509, status_category: "open", agent_label: "Estado retirado", end_user_label: "Abierto", active: false, default: false },
];
/** Como en Zendesk: los predeterminados no se ligan a ningún formulario. "Bloqueado" no está en ninguno y el 602 no tiene propios. */
const FORM_STATUSES = STATUSES.filter((s) => [503, 506, 508].includes(s.id)).map((s) => ({ id: "f" + s.id, ticket_form_id: 601, custom_status_id: s.id }));

export type FakeZendesk = Awaited<ReturnType<typeof startFakeZendesk>>;

export async function startFakeZendesk(options: { now?: number; empty?: boolean; autoLogin?: boolean; history?: boolean } = {}) {
  const start = options.now ?? Date.now();
  const ago = (h: number) => new Date(start - h * 3_600_000).toISOString();
  let clock = start;
  const tick = () => new Date((clock = Math.max(clock + 1000, Date.now()))).toISOString();
  let commentId = 5000;
  const tickets = new Map<number, FakeTicket>();
  const state = {
    session: "sesion-demo-1",
    csrf: "csrf-demo-1",
    /** Falla de la próxima escritura: cortar antes o después de aplicarla, o responder con un error. */
    nextWrite: null as null | "cortar-antes" | "cortar-despues" | "422" | "500",
    /** Zendesk manda los nombres junto con los miembros del grupo. */
    sideUsers: true,
    /** Grupos de la persona. */
    groups: [21],
    /** Tickets cuyo historial no se puede leer. */
    lockedAudits: [] as number[],
    /** Tickets que la persona ya no puede ver: están en un grupo sin acceso. */
    hidden: [] as number[],
    /** El registro de conversación responde, no existe en la cuenta o está prohibido. */
    conversationLog: 200 as 200 | 403 | 404,
    writes: [] as { id: number; body: Record<string, unknown> }[],
    rotate: false,
    role: "agent",
    /** Cuentas sin estados propios: la ruta no existe. */
    customStatuses: true,
    requests: [] as string[],
  };

  const files = new Map<number, FakeFile>();
  const origin = () => "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  /**
   * Los nombres que empiezan por "pegada" son imágenes dentro del texto: Zendesk solo las lista si se le pide. Con
   * "generica" el archivo no dice que es una imagen y con "ajena" está en una dirección que no es de Zendesk.
   */
  const file = (file_name: string): FakeFile => {
    const id = 7000 + files.size;
    const ext = file_name.split(".").at(-1)!;
    const f = { id, file_name, size: 48_200, content_type: file_name.startsWith("generica") ? "application/octet-stream" : ext === "png" ? "image/png" : ext === "svg" ? "image/svg+xml" : "application/pdf", content_url: file_name.startsWith("ajena") ? "https://archivos.ejemplo.com/" + file_name : "/attachments/token/" + id + "/?name=" + file_name, inline: file_name.startsWith("pegada") };
    files.set(id, f);
    return f;
  };
  const publicFile = (f: FakeFile) => ({ ...f, content_url: f.content_url.startsWith("/") ? origin() + f.content_url : f.content_url });

  function add(t: Partial<FakeTicket> & { id: number; subject: string }, comments: [author: number, body: string, hoursAgo: number, isPublic?: boolean, files?: string[]][] = []): FakeTicket {
    const ticket: FakeTicket = {
      status: "open",
      priority: "normal",
      type: "incident",
      requester_id: 11,
      assignee_id: 1,
      group_id: 21,
      organization_id: 31,
      tags: [],
      created_at: ago(30),
      updated_at: ago(5),
      due_at: null,
      ticket_form_id: 601,
      ...t,
      comments: comments.map(([author_id, body, h, isPublic = true, files = []]) => ({ id: ++commentId, author_id, body, public: isPublic, created_at: ago(h), attachments: files.map(file) })),
      changes: t.changes ?? [],
      chat: t.chat ?? [],
    };
    tickets.set(ticket.id, ticket);
    return ticket;
  }

  if (!options.empty) {
    const sla = (hours: number) => ({ policy_metrics: [{ breach_at: new Date(start + hours * 3_600_000).toISOString(), stage: "active", metric: "next_reply_time" }] });
    add({ id: 90110, subject: "No puedo descargar el reporte mensual de radicados", status: "new", priority: "high", created_at: ago(3), updated_at: ago(3), slas: sla(0.6), tags: ["reportes"] }, [
      [11, "Buenos días. Desde esta mañana el reporte mensual de radicados no descarga: queda cargando y al final sale \"Error 504\".\n\nLo necesito para la reunión de las 3. Mi correo es ana@example.com y mi celular 300 123 4567.", 3, true, ["captura-error.png"]],
    ]);
    add({ id: 90107, subject: "Radicado de salida aparece duplicado", priority: "urgent", requester_id: 12, created_at: ago(26), updated_at: ago(2), slas: sla(-1), tags: ["radicados", "duplicado", "correspondencia_salida", "entidad_demo", "modulo_radicacion", "canal_correo"], changes: [
      { id: 6001, author_id: -1, created_at: ago(25.5), events: [{ type: "Notification", body: "Aviso automático" }, { type: "Change", field_name: "priority", previous_value: "normal", value: "urgent" }] },
      { id: 6002, author_id: 2, created_at: ago(25), events: [{ type: "Change", field_name: "status", previous_value: "new", value: "open" }, { type: "Change", field_name: "custom_status_id", previous_value: "501", value: "502" }, { type: "Change", field_name: "group_id", previous_value: "22", value: "21" }, { type: "Change", field_name: "assignee_id", previous_value: null, value: "1" }, { type: "Change", field_name: "tags", previous_value: [], value: ["radicados"] }] },
    ] }, [
      [12, "El radicado de salida 2026-0457 aparece dos veces en la bandeja.", 26, true, ["pegada-bandeja.png", "radicado-2026-0457.pdf"]],
      [1, "Hola, Luis. Ya lo reviso. ¿Las dos copias tienen la misma fecha?", 20],
      [12, "Sí, la misma fecha y el mismo destinatario. La segunda no tiene adjunto.", 2],
    ]);
    add({ id: 90102, subject: "Solicitud de acceso al tablero de indicadores", status: "pending", priority: "low", type: "question", requester_id: 13, created_at: ago(120), updated_at: ago(50), tags: ["accesos"] }, [
      [13, "Necesito acceso de consulta al tablero de indicadores del área.", 120],
      [1, "Con gusto. ¿Me compartes la aprobación de tu líder?", 50],
    ]);
    add({ id: 90095, subject: "Diferencia entre el total del informe y la base", created_at: ago(24 * 9), updated_at: ago(24 * 5), tags: ["reportes", "datos"] }, [
      [11, "El total del informe de noviembre no coincide con la base: faltan 14 registros.", 24 * 9],
      [2, "Parece un filtro por fecha de cierre. Revisar la vista de cierre mensual.", 24 * 5, false],
    ]);
    add({ id: 90088, subject: "Carga masiva rechazada por formato de fecha", status: "hold", requester_id: 12, created_at: ago(24 * 14), updated_at: ago(24 * 2), tags: ["cargas"] }, [
      [12, "La carga masiva rechaza todas las filas por la fecha.", 24 * 14],
      [1, "Escalado al proveedor: esperamos su ajuste del validador.", 24 * 2, false],
    ]);
    add({ id: 90081, subject: "Actualizar plantilla de oficio de respuesta", status: "open", priority: null, requester_id: 13, created_at: ago(24 * 40), updated_at: ago(8), tags: ["plantillas"] }, [[13, "Adjunto la nueva plantilla aprobada.", 8, true, ["plantilla.docx"]]]);
    add({ id: 90070, subject: "Error 504 al generar el reporte semanal", status: "solved", requester_id: 13, created_at: ago(24 * 6), updated_at: ago(24 * 3), tags: ["reportes"] }, [
      [13, "El reporte semanal muestra Error 504.", 24 * 6],
      [1, "Se amplió el tiempo de espera y se dividió la consulta por semanas. Ya descarga.", 24 * 3],
    ]);
    add({ id: 90060, subject: "Reporte de radicados con tildes dañadas", status: "solved", assignee_id: 2, created_at: ago(24 * 60), updated_at: ago(24 * 55), tags: ["reportes"] }, [[2, "Se corrigió la codificación del archivo.", 24 * 55]]);
  }

  if (options.history) {
    // Lo que tienen otras personas del grupo, o nadie todavía.
    add({ id: 90111, subject: "Solicitud de usuario para nueva funcionaria", status: "new", assignee_id: null as unknown as number, requester_id: 13, created_at: ago(5), updated_at: ago(5), tags: ["accesos"] }, [[13, "Necesitamos un usuario nuevo de consulta.", 5]]);
    add({ id: 90109, subject: "Consulta por radicado sin respuesta", status: "open", priority: "high", assignee_id: 2, requester_id: 12, created_at: ago(30), updated_at: ago(6), tags: ["radicados"] }, [[12, "¿En qué va el radicado de la semana pasada?", 30], [2, "Lo estoy revisando.", 6]]);
    add({ id: 90104, subject: "El tablero muestra cifras del mes anterior", status: "pending", assignee_id: 2, requester_id: 11, created_at: ago(70), updated_at: ago(28), tags: ["reportes"] }, [[11, "Las cifras siguen en noviembre.", 70], [2, "¿Nos compartes una captura?", 28]]);
    // Se devolvió a otro grupo y volvió, dos veces: sus días en gestión empiezan de nuevo.
    add({ id: 90112, subject: "Oficio devuelto por falta de anexos", requester_id: 12, created_at: ago(24 * 20), updated_at: ago(24 * 2), tags: ["radicados"], changes: [
      { id: 6011, author_id: 1, created_at: ago(24 * 15), events: [{ type: "Change", field_name: "group_id", previous_value: "21", value: "22" }] },
      { id: 6013, author_id: 2, created_at: ago(24 * 12), events: [{ type: "Change", field_name: "group_id", previous_value: "22", value: "21" }] },
      { id: 6014, author_id: 1, created_at: ago(24 * 10), events: [{ type: "Change", field_name: "group_id", previous_value: "21", value: "22" }] },
      { id: 6012, author_id: 2, created_at: ago(24 * 2), events: [{ type: "Change", field_name: "group_id", previous_value: "22", value: "21" }] },
    ] }, [[12, "El oficio llegó sin anexos. Lo devolvemos para completarlo.", 24 * 20]]);
    // Se resolvió y Zendesk lo cerró solo días después: cuenta hasta que se resolvió.
    add({ id: 90050, subject: "Certificado con fecha equivocada", status: "closed", requester_id: 11, created_at: ago(24 * 14), updated_at: ago(24 * 3), tags: ["reportes"], changes: [
      { id: 6021, author_id: 1, created_at: ago(24 * 9), events: [{ type: "Change", field_name: "status", previous_value: "open", value: "solved" }] },
      { id: 6022, author_id: -1, created_at: ago(24 * 3), events: [{ type: "Change", field_name: "status", previous_value: "solved", value: "closed" }] },
    ] }, [[11, "El certificado sale con la fecha del año pasado.", 24 * 14]]);
    // Estuvo en el grupo y se devolvió: hoy lo tiene Soporte.
    add({ id: 90048, subject: "Permiso para otra dependencia", assignee_id: 2, group_id: 22, requester_id: 13, created_at: ago(24 * 8), updated_at: ago(24 * 6), tags: ["accesos"], changes: [
      { id: 6031, author_id: 1, created_at: ago(24 * 6), events: [{ type: "Change", field_name: "group_id", previous_value: "21", value: "22" }] },
    ] }, [[13, "Necesitamos el permiso para la otra dependencia.", 24 * 8]]);
    // Hoy: uno que se devolvió sin escribir nada, uno que se devolvió con nota y uno resuelto.
    const away = { type: "Change", field_name: "group_id", previous_value: "21", value: "22" };
    const loose = { type: "Change", field_name: "assignee_id", previous_value: "1", value: null };
    add({ id: 90116, subject: "Cambio de clave de un usuario externo", assignee_id: null, group_id: 22, requester_id: 12, created_at: ago(24 * 2), updated_at: ago(0.3), tags: ["accesos"], changes: [{ id: 6041, author_id: 1, created_at: ago(0.3), events: [away, loose] }] }, [[12, "Necesito cambiar la clave de un usuario externo.", 24 * 2]]);
    add({ id: 90117, subject: "Permiso de consulta para la mesa de entrada", assignee_id: null, group_id: 22, requester_id: 13, created_at: ago(24 * 3), updated_at: ago(0.2), tags: ["accesos"], changes: [{ id: 6042, author_id: 1, created_at: ago(0.2), events: [away, loose] }] }, [
      [13, "La mesa de entrada no puede consultar los expedientes.", 24 * 3],
      [1, "Los permisos los asigna Soporte. Lo paso a ese grupo.", 0.2, false],
    ]);
    add({ id: 90118, subject: "Anexo que no abre en el visor", status: "solved", requester_id: 11, created_at: ago(24 * 2), updated_at: ago(0.4), tags: ["expedientes"] }, [
      [11, "El anexo del expediente no abre en el visor.", 24 * 2],
      [1, "Se convirtió el anexo a PDF y ya abre.", 0.4],
    ]);
    // Imágenes: una normal, una que llega como archivo genérico y una que no se puede traer.
    add({ id: 90114, subject: "Pantalla en blanco al consultar un expediente", requester_id: 11, created_at: ago(4), updated_at: ago(2), tags: ["expedientes"] }, [
      [11, "Al abrir el expediente la pantalla queda en blanco. Adjunto lo que veo.", 4, true, ["pegada-image.png"]],
      [11, "También me pasa en otro equipo.", 3, true, ["generica-image.png"]],
      [11, "Y esta es de la semana pasada.", 2, true, ["ajena-image.png"]],
    ]);
    // Historial para que el tablero de la demostración tenga qué mostrar. Siempre el mismo.
    const pick = <T>(list: T[], i: number) => list[i % list.length];
    const subjects = ["Reporte sin datos del último corte", "Usuario bloqueado en la plataforma", "Radicado sin adjunto", "Ajuste de permisos de consulta", "Error al firmar un oficio", "Consulta sobre tiempos de respuesta"];
    for (let i = 0; i < 84; i++) {
      const created = 24 * (1 + ((i * 17) % 57)) + ((i * 5) % 11);
      const took = 3 + ((i * 29) % 90);
      const solved = created - took > 2;
      const open = pick([{ status: "open", custom_status_id: 503 }, { status: "hold", custom_status_id: 506 }, { status: "pending", custom_status_id: 504 }], i);
      add({
        id: 89000 + i,
        subject: pick(subjects, i),
        requester_id: pick([11, 12, 13, 13, 12, 12], i),
        priority: pick(["normal", "high", "normal", "low", "normal"], i),
        group_id: pick([21, 21, 22], i),
        created_at: ago(created),
        updated_at: ago(solved ? created - took : Math.min(created, 1 + ((i * 7) % 60))),
        first_reply_min: 8 + ((i * 37) % 300),
        tags: [pick(["reportes", "accesos", "radicados"], i)],
        ...(solved ? { status: "solved", custom_status_id: i % 4 ? 507 : 508 } : open),
      }, [[pick([11, 12, 13], i), "Buen día. Les escribo por este caso, quedo atento.", created]]);
    }
  }

  /** El estado propio siempre corresponde a la categoría; si no se indicó, es el predeterminado. */
  const statusId = (t: FakeTicket) => (STATUSES.find((s) => s.id === t.custom_status_id && s.status_category === t.status) ?? STATUSES.find((s) => s.default && s.status_category === (t.status === "closed" ? "solved" : t.status)))?.id;
  const publicTicket = ({ comments: _c, changes: _h, chat: _m, first_reply_min, ...t }: FakeTicket) => ({
    ...t,
    custom_status_id: state.customStatuses ? statusId(t as FakeTicket) : null,
    metric_set: { ticket_id: t.id, solved_at: ["solved", "closed"].includes(t.status) ? t.updated_at : null, reply_time_in_minutes: { calendar: first_reply_min ?? null, business: null } },
  });
  const cookies = (req: IncomingMessage) => new Map((req.headers.cookie ?? "").split(";").map((p) => p.trim().split("=") as [string, string]));
  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const side = { users: USERS, groups: GROUPS, organizations: ORGS };

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => handle(req, res, Buffer.concat(chunks).toString("utf8")));
  });
  const radar = startFakeRadar(server, (req) => cookies(req).get("_zendesk_session") === state.session);

  function handle(req: IncomingMessage, res: ServerResponse, raw: string) {
    const url = new URL(req.url ?? "/", "http://x");
    const p = url.pathname.replace(/\.json$/, "");
    state.requests.push(req.method + " " + req.url);
    const inside = p === "/listo" || (p === "/agent" && cookies(req).get("_zendesk_session") === state.session);
    if (!inside && (p === "/agent" || p === "/entrar")) {
      if (p === "/entrar") {
        res.writeHead(302, { "set-cookie": ["_zendesk_session=" + state.session + "; Path=/; HttpOnly", "_analitica=123; Path=/"], location: "/listo" });
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      const auto = options.autoLogin ? "<script>setTimeout(()=>document.querySelector('a').click(),800)</script>" : "";
      return res.end("<!doctype html><title>Zendesk de demostración</title><body style='font:18px system-ui;padding:3rem'><h1>Zendesk de demostración</h1><p>Datos ficticios. Entra para seguir.</p><a href='/entrar'>Iniciar sesión</a>" + auto);
    }
    if (inside) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end("<!doctype html><title>Listo</title><h1>Sesión iniciada</h1>" + radar.pageScript());
    }
    const byCookie = cookies(req).get("_zendesk_session") === state.session;
    const byToken = req.headers.authorization === "Bearer token-oauth-demo";
    const authed = byCookie || byToken;
    const extra: Record<string, string[]> = authed && state.rotate ? { "set-cookie": ["_zendesk_session=" + (state.session = "sesion-demo-" + Date.now()) + "; Path=/; HttpOnly"] } : {};
    state.rotate = false;
    if (p === "/api/v2/users/me") {
      const user = authed ? { ...USERS[0], role: state.role } : { id: null, name: "Usuario anónimo", email: "invalid@example.com", role: "end-user" };
      return send(res, 200, { user: { ...user, authenticity_token: state.csrf } }, extra);
    }
    // Como en Zendesk: la dirección de la cuenta redirige al sitio donde está el archivo.
    const download = /^\/(attachments\/token|archivos)\/(\d+)\/?$/.exec(p);
    if (download) {
      if (!authed) return send(res, 403, { error: "Forbidden" });
      const f = files.get(Number(download[2]));
      if (!f) return send(res, 404, { error: "RecordNotFound" });
      if (download[1] !== "archivos") {
        res.writeHead(302, { location: "/archivos/" + f.id });
        return res.end();
      }
      res.writeHead(200, { "content-type": f.content_type });
      return res.end(f.file_name.endsWith(".png") ? drawing() : "%PDF-1.4 demo");
    }
    if (!authed) return send(res, 401, { error: "Couldn't authenticate you" });
    const attachment = /^\/api\/v2\/attachments\/(\d+)$/.exec(p);
    if (attachment) {
      const f = files.get(Number(attachment[1]));
      return f ? send(res, 200, { attachment: publicFile(f) }, extra) : send(res, 404, { error: "RecordNotFound" });
    }
    if (req.method === "PUT" && byCookie && req.headers["x-csrf-token"] !== state.csrf) return send(res, 403, { error: "Forbidden" });

    const asked = /^\/api\/v2\/(?:tickets|requests)\/(\d+)/.exec(p);
    if (asked && state.hidden.includes(Number(asked[1]))) return send(res, 403, { error: "Forbidden" });

    const audits = /^\/api\/v2\/tickets\/(\d+)\/audits$/.exec(p);
    if (audits) {
      const t = tickets.get(Number(audits[1]));
      if (!t) return send(res, 404, { error: "RecordNotFound" });
      if (state.lockedAudits.includes(t.id)) return send(res, 403, { error: "Forbidden" });
      // El estado actual se atribuye al último comentario de la persona; antes de eso el ticket estaba abierto.
      const sorted = [...t.comments].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
      const mine = sorted.findLast((c) => c.author_id === 1);
      const finished = ["solved", "closed"].includes(t.status);
      const statusEvents = (type: string, id: number | undefined, status: string) => [
        { type, field_name: "status", value: status },
        ...(state.customStatuses && id ? [{ type, field_name: "custom_status_id", value: String(id) }] : []),
      ];
      const list = [
        { id: 1, author_id: t.requester_id, created_at: t.created_at, events: mine || finished ? statusEvents("Create", 502, "open") : statusEvents("Create", statusId(t), t.status) },
        ...(finished && !mine && !t.changes.some((a) => a.events.some((e) => e.field_name === "status")) ? [{ id: 2, author_id: 2, created_at: t.updated_at, events: statusEvents("Change", statusId(t), t.status) }] : []),
        ...sorted.map((c) => ({ id: c.id, author_id: c.author_id, created_at: c.created_at, events: [{ type: "Comment", body: c.body, plain_body: c.body, public: c.public }, ...(c === mine ? statusEvents("Change", statusId(t), t.status) : [])] })),
        ...t.changes,
        ...(t.chat.length
          ? [{ id: 7, author_id: -1, created_at: t.created_at, events: [{ id: 8, type: "ChatStartedEvent", value: { visitor_id: "v-1", chat_id: "c-1", history: [{ chat_index: 0, type: "ChatJoin", actor_type: "end-user", actor_name: "Visitante", timestamp: Date.parse(t.created_at) }, ...t.chat.map((m, i) => ({ chat_index: i + 1, message_id: m.id, timestamp: Date.parse(m.at), actor_id: m.by.id, actor_name: m.by.name, actor_type: m.by.type, ...(m.content.media_url ? { type: "ChatFileAttachment", filename: m.content.alt_text, mime_type: m.content.media_type, size: m.content.media_size, url: origin() + String(m.content.media_url) } : { type: "ChatMessage", message: m.content.text ?? m.content.body ?? "" }) }))] } }] }]
          : []),
      ];
      return send(res, 200, { audits: list, ...(url.searchParams.has("include") && state.sideUsers ? side : {}), next_page: null }, extra);
    }

    // Registro de conversación: comentarios y mensajes juntos, con el formato de la guía de Zendesk.
    const talk = /^\/api\/v2\/tickets\/(\d+)\/conversation_log$/.exec(p);
    if (talk) {
      const t = tickets.get(Number(talk[1]));
      if (!t || state.conversationLog !== 200) return send(res, state.conversationLog === 403 ? 403 : 404, { error: "RecordNotFound" });
      const kind = (id: number) => (USERS.find((u) => u.id === id)?.role === "end-user" ? "end-user" : "agent");
      const list = [
        ...t.comments.map((c) => ({ id: "01C" + c.id, type: "Comment", reference: "zen:ticket_event:" + c.id, created_at: c.created_at, attachments: c.attachments.filter((f) => !f.inline).map(publicFile), author: { type: kind(c.author_id), "zen:support:user_id": c.author_id, display_name: USERS.find((u) => u.id === c.author_id)?.name }, content: { type: "html", body: '<div class="zd-comment" dir="auto"><p>' + c.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>") + "</p></div>" }, metadata: { public: c.public, system: {}, custom: {} } })),
        ...t.chat.map((m) => ({ id: m.id, type: "Messaging::ConversationMessage", reference: "zen:sunco:conversation_message:" + m.id, created_at: m.at, received_at: m.at, attachments: [], author: { type: m.by.type, ...(m.by.subtypes ? { subtypes: m.by.subtypes } : {}), "zen:support:user_id": m.by.id, "zen:sunco:user_id": "s" + m.by.id, display_name: m.by.name }, content: { ...m.content, ...(m.content.media_url ? { media_url: origin() + String(m.content.media_url) } : {}) }, metadata: { system: {}, custom: {} }, source: { type: "web" } })),
      ].sort((a, b) => a.created_at.localeCompare(b.created_at));
      if (url.searchParams.get("sort") === "-created_at") list.reverse();
      const size = Number(url.searchParams.get("page[size]") ?? 100);
      const from = Number(url.searchParams.get("page[after]") ?? 0);
      const more = list.length > from + size;
      return send(res, 200, { events: list.slice(from, from + size), meta: { has_more: more, after_cursor: more ? String(from + size) : null }, links: { next: null, prev: null } }, extra);
    }

    const one = /^\/api\/v2\/(tickets|requests)\/(\d+)(\/comments)?$/.exec(p);
    if (one) {
      const t = tickets.get(Number(one[2]));
      if (!t) return send(res, 404, { error: "RecordNotFound" });
      const wrap = one[1] === "tickets" ? "ticket" : "request";
      if (one[3]) {
        const per = Number(url.searchParams.get("per_page") ?? 100);
        const from = (Number(url.searchParams.get("page") ?? 1) - 1) * per;
        const list = [...t.comments].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
        if (url.searchParams.get("sort_order") === "desc") list.reverse();
        return send(res, 200, { comments: list.slice(from, from + per).map((c) => ({ ...c, plain_body: c.body, attachments: c.attachments.filter((f) => !f.inline || url.searchParams.get("include_inline_images") === "true").map(publicFile) })), users: USERS, next_page: list.length > from + per ? "mas" : null }, extra);
      }
      if (req.method === "PUT") {
        const fail = state.nextWrite;
        state.nextWrite = null;
        if (fail === "cortar-antes") return void req.socket.destroy();
        if (fail === "422") return send(res, 422, { error: "RecordInvalid", description: "Record validation errors", details: { base: [{ description: "Módulo: es obligatorio al resolver" }] } });
        if (fail === "500") return send(res, 500, { error: "InternalError" });
        const b = (JSON.parse(raw) as Record<string, Record<string, unknown>>)[wrap];
        const own = STATUSES.find((s) => s.id === b.custom_status_id);
        const allowed = own?.active && (own.default || FORM_STATUSES.some((f) => f.custom_status_id === own.id && f.ticket_form_id === t.ticket_form_id));
        if (b.custom_status_id !== undefined && (!state.customStatuses || !allowed)) return send(res, 422, { error: "RecordInvalid", details: { custom_status_id: [{ description: "Custom status is invalid" }] } });
        if (b.safe_update && b.updated_stamp !== t.updated_at) return send(res, 409, { error: "UpdateConflict" });
        const group = Number(b.group_id ?? t.group_id);
        if (b.assignee_id && !MEMBERS[group]?.includes(Number(b.assignee_id))) return send(res, 422, { error: "RecordInvalid", details: { assignee: [{ description: "Agente asignado: no pertenece al grupo" }] } });
        state.writes.push({ id: t.id, body: b });
        if (own) Object.assign(t, { status: own.status_category, custom_status_id: own.id });
        else if (b.status !== undefined) delete t.custom_status_id;
        const moved = (["group_id", "assignee_id"] as const).filter((k) => b[k] !== undefined && b[k] !== t[k]).map((k) => ({ type: "Change", field_name: k, previous_value: t[k], value: b[k] }));
        if (moved.length) t.changes.push({ id: 6100 + state.writes.length, author_id: 1, created_at: tick(), events: moved });
        for (const k of ["status", "priority", "assignee_id", "group_id", "tags"] as const) if (b[k] !== undefined) Object.assign(t, { [k]: b[k] });
        const c = b.comment as { body: string; public?: boolean } | undefined;
        t.updated_at = tick();
        if (c) t.comments.push({ id: ++commentId, author_id: 1, body: c.body, public: c.public !== false, created_at: t.updated_at, attachments: [] });
        if (fail === "cortar-despues") return void req.socket.destroy();
        return send(res, 200, { [wrap]: publicTicket(t) }, extra);
      }
      return send(res, 200, { [wrap]: publicTicket(t), ...side }, extra);
    }
    const all = [...tickets.values()].filter((t) => !state.hidden.includes(t.id)).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    if (p === "/api/v2/search") {
      const q = url.searchParams.get("query") ?? "";
      const words = q.split(/\s+/).filter((w) => w && !/[:<>]/.test(w));
      const who = /assignee:(\d+)/.exec(q)?.[1];
      const commenter = /commenter:(\d+)/.exec(q)?.[1];
      const updated = /updated>=([\d-]+)/.exec(q)?.[1];
      const groups = [...q.matchAll(/group:(\d+)/g)].map((m) => Number(m[1]));
      const list = all.filter(
        (t) =>
          (!q.includes("status<solved") || !["solved", "closed"].includes(t.status)) &&
          (!q.includes("status:solved") || t.status === "solved") &&
          (!q.includes("solved>=") || ["solved", "closed"].includes(t.status)) &&
          (!who || t.assignee_id === Number(who)) &&
          (!commenter || t.comments.some((c) => c.author_id === Number(commenter))) &&
          (!updated || t.updated_at.slice(0, 10) >= updated) &&
          (!groups.length || groups.includes(t.group_id)) &&
          words.every((w) => (t.subject + " " + t.comments.map((c) => c.body).join(" ")).toLowerCase().includes(w.toLowerCase())),
      );
      return send(res, 200, { results: list.map((t) => ({ ...publicTicket(t), result_type: "ticket" })), ...side, count: list.length, next_page: null }, extra);
    }
    if (/^\/api\/v2\/users\/1\/tickets\/assigned$/.test(p)) return send(res, 200, { tickets: all.filter((t) => t.assignee_id === 1).map(publicTicket), ...side, next_page: null }, extra);
    if (p === "/api/v2/users/1/group_memberships") return send(res, 200, { group_memberships: state.groups.map((group_id) => ({ group_id })) });
    if (p === "/api/v2/groups/assignable") return send(res, 200, { groups: GROUPS, next_page: null });
    const members = /^\/api\/v2\/groups\/(\d+)\/memberships\/assignable$/.exec(p);
    if (members) {
      const ids = MEMBERS[Number(members[1])] ?? [];
      return send(res, 200, { group_memberships: ids.map((user_id) => ({ user_id, group_id: Number(members[1]) })), users: state.sideUsers ? USERS.filter((u) => ids.includes(u.id)) : undefined, next_page: null });
    }
    if (p === "/api/v2/tickets/show_many") {
      const ids = url.searchParams.get("ids")?.split(",") ?? [];
      return send(res, 200, { tickets: all.filter((t) => ids.includes(String(t.id))).map(publicTicket), ...side, next_page: null }, extra);
    }
    if (p === "/api/v2/users/show_many") return send(res, 200, { users: USERS.filter((u) => url.searchParams.get("ids")?.split(",").includes(String(u.id))) });
    if (p === "/api/v2/custom_statuses" && state.customStatuses) return send(res, 200, { custom_statuses: STATUSES.filter((s) => !url.searchParams.has("active") || s.active) });
    if (p === "/api/v2/ticket_form_statuses" && state.customStatuses) return state.role === "end-user" ? send(res, 403, { error: "Forbidden" }) : send(res, 200, { ticket_form_statuses: FORM_STATUSES });
    if (p === "/api/v2/requests") return send(res, 200, { requests: all.map(publicTicket), ...side });
    if (p === "/api/v2/views/active") return send(res, 200, { views: [{ id: 41, title: "Sin resolver de Datos" }, { id: 42, title: "Pendientes" }] });
    if (p === "/api/v2/views/42/tickets") return send(res, 200, { tickets: all.filter((t) => t.status === "pending").map(publicTicket), ...side, next_page: null });
    return send(res, 404, { error: "InvalidEndpoint" });
  }

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
    state,
    radar: radar.state,
    tickets,
    files,
    add,
    /** Un ticket que llegó por chat: sus comentarios solo traen una nota interna, como en una cuenta con mensajería. */
    addChat(id = 90115) {
      const shot = file("captura-chat.png");
      const ana = { type: "end-user", id: 11, name: "Ana Prueba" };
      const me = { type: "agent", id: 1, name: "Persona Demo" };
      const say = (n: number, hours: number, by: FakeMessage["by"], content: Record<string, unknown>): FakeMessage => ({ id: "01CHAT" + id + n, at: ago(hours), by, content });
      return add(
        {
          id,
          subject: "Conversación con Ana Prueba",
          created_at: ago(5),
          updated_at: ago(1),
          tags: ["chat"],
          chat: [
            say(1, 4.9, { type: "bot", id: -1, name: "Asistente virtual" }, { type: "text", text: "Hola. ¿En qué te ayudamos?", actions: [{ text: "Hablar con una persona" }] }),
            say(2, 4.8, ana, { type: "text", body: "Buenas tardes, no puedo firmar un oficio. Sale <Error de firma>." }),
            say(3, 4.7, ana, { type: "image", media_url: "/archivos/" + shot.id, media_type: "image/png", media_size: 20331, alt_text: "captura-chat.png" }),
            say(4, 4, me, { type: "text", body: "Hola, Ana. Ya lo reviso. ¿Te pasa con todos los oficios?" }),
            say(5, 1, ana, { type: "text", body: "Solo con los de esta semana." }),
          ],
        },
        [
          [11, "Conversación con Ana Prueba\n\nURL: https://ejemplo.com/soporte", 5, false],
          [2, "Revisar el certificado de firma de la entidad.", 3, false],
        ],
      );
    },
    /** Alguien más comenta en el ticket. */
    comment(id: number, author: number, body: string, isPublic = true) {
      const t = tickets.get(id)!;
      t.updated_at = tick();
      t.comments.push({ id: ++commentId, author_id: author, body, public: isPublic, created_at: t.updated_at, attachments: [] });
    },
    change(id: number, patch: Partial<FakeTicket>) {
      Object.assign(tickets.get(id)!, patch, { updated_at: tick() });
    },
    close: () => new Promise<void>((r) => (radar.close(), server.closeAllConnections(), server.close(() => r()))),
  };
}
