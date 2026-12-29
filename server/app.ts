/** Arma la aplicación: módulos, seguridad local y rutas HTTP. */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppState, ChatEvent, LogInput, Settings, TicketChanges, TicketScope } from "../shared/types.ts";
import { createAssistant } from "./ai/assistant.ts";
import { createAi } from "./ai/providers.ts";
import { createTools } from "./ai/tools.ts";
import { createBackup } from "./backup.ts";
import { createBus } from "./bus.ts";
import { VERSION, type Config } from "./config.ts";
import { createConnection } from "./connection.ts";
import { buildDashboard } from "./dashboard.ts";
import { createSecrets, DEFAULT_SETTINGS, openDb } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import { createDrive } from "./google/drive.ts";
import { createFeed } from "./feed.ts";
import { createFollowing } from "./following.ts";
import { createImporter, MAX_FILE } from "./import.ts";
import { createLogbook, LOG_LIMITS } from "./logbook.ts";
import { createManaged } from "./managed.ts";
import { createNotices } from "./notices.ts";
import { createOverdue } from "./overdue.ts";
import { createProposals } from "./proposals.ts";
import { createReminders } from "./reminders.ts";
import { createSync } from "./sync.ts";
import { createSealer, masterKeyFromKeyring } from "./vault.ts";
import { createViewers } from "./viewers.ts";
import { ALL_COMMENT_PAGES } from "./zendesk/client.ts";

/** Tickets de la bitácora, desde el más reciente, a los que se les cuentan los días en gestión. */
const MAX_LOG_TICKETS = 1000;
/** Cada cuánto se miran los recordatorios y si toca la copia del día. */
const TICK_MS = 20_000;
const COOKIE = "docum_llave";
const DIST = path.join(import.meta.dirname, "..", "dist");

const zId = z.coerce.number().int().positive();
const zChanges = z.object({
  comment: z.object({ body: z.string().max(60_000), public: z.boolean() }).optional(),
  status: z.enum(["open", "pending", "hold", "solved"]).optional(),
  customStatusId: z.number().int().positive().optional(),
  addTags: z.array(z.string().max(80)).max(30).optional(),
  removeTags: z.array(z.string().max(80)).max(30).optional(),
  assignToMe: z.boolean().optional(),
  assign: z.object({ groupId: z.number().int().positive(), userId: z.number().int().positive().nullable() }).optional(),
}) satisfies z.ZodType<TicketChanges>;
const text = (max: number) => z.string().max(max);
const zLog = z.object({
  ticketId: z.number().int().positive(),
  sprint: text(LOG_LIMITS.sprint),
  fechaGestion: text(LOG_LIMITS.fechaGestion),
  fechaInicio: text(LOG_LIMITS.fechaInicio),
  fechaFin: text(LOG_LIMITS.fechaFin),
  responsable: text(LOG_LIMITS.responsable),
  requerimiento: text(LOG_LIMITS.requerimiento),
  area: text(LOG_LIMITS.area),
  observacion: text(LOG_LIMITS.observacion),
  estado: text(LOG_LIMITS.estado),
}) satisfies z.ZodType<LogInput>;
const zSettings = z.object({
  permission: z.enum(["siempre", "lecturas"]),
  redact: z.boolean(),
  scope: z.enum(["mios", "grupos", "vista"]),
  viewId: z.number().int().positive().nullable(),
  everyMinutes: z.number().int().min(1).max(120),
  slaMinutes: z.number().int().min(5).max(2880),
  staleDays: z.number().int().min(1).max(90),
  managedDays: z.number().int().min(0).max(90).default(DEFAULT_SETTINGS.managedDays),
  sprint: text(40),
  area: text(100),
}) satisfies z.ZodType<Settings>;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new AppError("Datos no válidos: " + r.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; "));
  return r.data;
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type AppOptions = { masterKey?: Buffer; loginArgs?: string[]; openUrl?(url: string): void; onOpen?(): void; onShutdown?(): void };

export async function createApp(config: Config, options: AppOptions = {}) {
  const db = openDb(config.dataDir);
  const sealer = createSealer(options.masterKey ?? masterKeyFromKeyring(db.hasSealedData()));
  const secrets = createSecrets(db, sealer);
  const bus = createBus();
  const notices = createNotices(db, bus);
  const connection = createConnection({ config, db, secrets, bus, notices, onConnected: () => void sync.run(), loginArgs: options.loginArgs });
  const sync = createSync({ db, bus, notices, connection, onPulled: () => managed.refresh(), onGone: (old, now) => (now ? managed.fill([now], { any: true, first: true }) : managed.lost(old)) });
  const logbook = createLogbook(db);
  const managed = createManaged({ db, bus, connection, logged: (since) => logbook.list().filter((e) => e.fechaGestion >= since).map((e) => e.ticketId) });
  const proposals = createProposals({ db, bus, notices, connection, logbook });
  const drive = createDrive({ config, db, secrets, bus, notices, logbook, openUrl: options.openUrl });
  const importer = createImporter({ config, db, secrets, bus, logbook, drive, loginArgs: options.loginArgs });
  const ai = createAi(db, secrets);
  const feed = createFeed({ db, connection, logbook, ai, managed });
  const following = createFollowing({ db, bus, connection });
  const viewers = createViewers({ config, db, secrets, connection, loginArgs: options.loginArgs });
  const reminders = createReminders({ db, bus, connection, notices });
  const overdue = createOverdue({ db, notices, connection, managed });
  const backup = createBackup({ dataDir: config.dataDir, db, logbook });
  backup.daily();
  const ticker = setInterval(() => {
    reminders.check();
    backup.daily();
  }, TICK_MS);
  ticker.unref();
  // Tras cada revisión, cuando ya no queda historial por leer: así los que se cumplen a la vez van en un solo aviso.
  let counting = false;
  let closed = false;
  bus.on((e) => {
    if (e.type !== "cambio" || (e.what !== "gestion" && e.what !== "tickets") || counting || closed) return;
    counting = true;
    void managed.idle().then(() => {
      counting = false;
      if (!closed) overdue.check();
    });
  });
  const tools = createTools({ db, connection, proposals, notices, logbook, drive });
  const assistant = createAssistant({ db, sealer, ai, tools, proposals, connection, bus });

  // Llave de la interfaz: llega una vez en el enlace que abre la aplicación y queda en una cookie solo de este sitio.
  let accessKey = secrets.get("interfaz");
  if (!accessKey) secrets.set("interfaz", (accessKey = randomBytes(32).toString("base64url")));
  const key = accessKey;
  // Llaves de esta ejecución: la de MCP solo consulta y propone; la de control solo abre o apaga.
  const mcpToken = randomBytes(32).toString("base64url");
  const controlToken = randomBytes(32).toString("base64url");

  const app = Fastify({ logger: false, bodyLimit: 2_000_000, forceCloseConnections: true });
  const live = new Set<FastifyReply>();

  const bearer = (req: FastifyRequest) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
  const cookieOk = (req: FastifyRequest) => {
    const m = new RegExp("(?:^|;\\s*)" + COOKIE + "=([^;]+)").exec(req.headers.cookie ?? "");
    return m !== null && same(m[1], key);
  };

  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-frame-options", "DENY");
    reply.header("cross-origin-opener-policy", "same-origin");
    reply.header("cross-origin-resource-policy", "same-origin");
    reply.header(
      "content-security-policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    // Un sitio externo no puede hacerse pasar por este equipo con un dominio propio (DNS rebinding).
    const host = req.headers.host ?? "";
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return reply.code(403).send({ error: "Origen no permitido." });
    const pathname = req.url.split("?")[0];
    if (!pathname.startsWith("/api/")) return;
    reply.header("cache-control", "no-store");
    if (pathname === "/api/salud") return;
    if (pathname.startsWith("/api/mcp/")) {
      if (!same(bearer(req), mcpToken)) return reply.code(401).send({ error: "Llave de MCP no válida." });
      return;
    }
    if (pathname.startsWith("/api/control/")) {
      if (!same(bearer(req), controlToken)) return reply.code(401).send({ error: "Llave de control no válida." });
      return;
    }
    if (!cookieOk(req)) return reply.code(401).send({ error: "Abre TikZen con Iniciar-TikZen o npm start.", code: "llave" });
    if (req.method !== "GET") {
      const origin = req.headers.origin;
      if (req.headers["x-docum"] !== "1" || (origin && origin !== "http://" + host)) return reply.code(403).send({ error: "Origen no permitido." });
    }
  });

  app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => {
    if (e instanceof AppError) return reply.code(e.status).send({ error: e.message });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: "Solicitud no válida." });
    console.error("[error]", e);
    return reply.code(500).send({ error: "Algo falló en TikZen: " + errorText(e) });
  });

  // ---------- estado y tablero ----------
  app.get("/api/salud", async () => ({ ok: true, product: "TikZen", version: VERSION }));
  app.get(
    "/api/estado",
    async (): Promise<AppState> => ({
      version: VERSION,
      demo: config.demo,
      zendesk: connection.status(),
      drive: drive.status(),
      sync: sync.status(),
      settings: db.settings(),
      ai: ai.active(),
      counts: { pendingProposals: proposals.pendingCount(), unreadNotices: notices.unread() },
    }),
  );
  app.get("/api/tablero", async () => buildDashboard(db.tickets(), db.settings()));
  app.get("/api/actividad", async () => db.auditList());
  app.get("/api/eventos", (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    reply.raw.write("retry: 2000\n\n");
    const off = bus.on((e) => void reply.raw.write("data: " + JSON.stringify(e) + "\n\n"));
    const beat = setInterval(() => void reply.raw.write(": vivo\n\n"), 25_000);
    live.add(reply);
    req.raw.on("close", () => {
      off();
      clearInterval(beat);
      live.delete(reply);
    });
  });
  app.put("/api/ajustes", async (req) => {
    const next = parse(zSettings, req.body);
    if (next.scope === "vista" && !next.viewId) throw new AppError("Elige la vista de Zendesk que quieres seguir.");
    const prev = db.settings();
    db.saveSettings(next);
    if (prev.permission !== next.permission) db.audit("yo", "Cambió el permiso de la IA", next.permission === "siempre" ? "Pregunta siempre" : "Lee sin preguntar");
    if (prev.redact !== next.redact) db.audit("yo", next.redact ? "Activó ocultar datos personales" : "Desactivó ocultar datos personales");
    sync.schedule();
    if (prev.scope !== next.scope || prev.viewId !== next.viewId) void sync.run();
    else sync.checkDeadlines();
    if (prev.managedDays !== next.managedDays) overdue.check();
    bus.emit({ type: "cambio", what: "estado" });
    return next;
  });

  // ---------- Zendesk ----------
  const zUrl = z.string().max(200).optional();
  app.post("/api/zendesk/ventana", async (req) => {
    await viewers.cancel(); // las dos ventanas usan el mismo perfil
    connection.startWindowLogin(parse(z.object({ url: zUrl }), req.body).url);
    return { ok: true };
  });
  app.post("/api/zendesk/ventana/cancelar", async () => {
    await connection.cancelWindowLogin();
    return { ok: true };
  });
  app.post("/api/zendesk/pegar", async (req) => {
    const b = parse(z.object({ text: text(200_000), url: zUrl }), req.body);
    await connection.connectPasted(b.text, b.url);
    return connection.status();
  });
  app.post("/api/zendesk/token", async (req) => {
    const b = parse(z.object({ token: text(500), url: zUrl }), req.body);
    await connection.connectToken(b.token, b.url);
    return connection.status();
  });
  app.post("/api/zendesk/desconectar", async () => {
    await viewers.forget();
    await connection.disconnect();
    return { ok: true };
  });
  app.get("/api/zendesk/vistas", async () => zendesk(() => connection.client.views()));
  app.post("/api/sincronizar", async () => {
    connection.user();
    await sync.run();
    managed.refresh(true);
    return sync.status();
  });

  /** Lectura de Zendesk pedida por la persona: registra el resultado y traduce el error. */
  async function zendesk<T>(work: () => Promise<T>): Promise<T> {
    connection.user();
    try {
      const r = await work();
      connection.noteOk();
      return r;
    } catch (e) {
      connection.noteError(e);
      throw new AppError(errorText(e), 502);
    }
  }

  // ---------- tickets ----------
  app.get("/api/tickets", async () => db.tickets());
  // Cuándo entró y salió cada ticket del grupo. Lo que falte se lee aparte, sin demorar las listas.
  app.get("/api/gestion", async () => managed.list());
  // Devueltos hace poco: ya no están entre los que se siguen, pero son parte de la gestión de esos días.
  app.get("/api/tickets/devueltos", async () => managed.returned());
  // A quién se le puede pasar un ticket.
  app.get("/api/zendesk/grupos", async () => {
    connection.user();
    return zendesk(() => connection.groups());
  });
  app.get<{ Params: { id: string } }>("/api/zendesk/grupos/:id/agentes", async (req) => {
    connection.user();
    const id = parse(zId, req.params.id);
    return zendesk(() => connection.agents(id));
  });
  // Para mirar otra lista sin cambiar los tickets que se siguen ni sus avisos. Solo lee.
  app.get("/api/tickets/alcance", async (req): Promise<TicketScope> => {
    const { ver } = parse(z.object({ ver: z.enum(["mios", "grupos"]) }), req.query);
    const user = connection.user();
    const r = await zendesk(async () => (ver === "grupos" ? connection.client.groupTickets(user, 14) : { list: await connection.client.listTickets(user, { kind: "mios" }), truncated: false, noGroups: false }));
    // La búsqueda de Zendesk tarda en indexar: si aquí hay una versión más nueva, vale esa.
    const list = r.list.map((t) => {
      const local = db.ticket(t.id);
      return local && local.updatedAt > t.updatedAt ? local : t;
    });
    managed.fill(list, { first: true });
    return { ...r, list: list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
  });
  // “Seguir” es una marca de este equipo: no escribe en Zendesk.
  app.get("/api/tickets/siguiendo", async () => following.list());
  app.get("/api/tickets/siguiendo/lista", async (): Promise<TicketScope> => {
    const user = connection.user();
    const ids = following.list();
    const found = ids.length ? await zendesk(() => connection.client.ticketsById(user, ids)) : [];
    const byId = new Map(found.map((t) => [t.id, t]));
    // La copia local trae además el SLA, que Zendesk no entrega al pedir varios.
    const list = found.map((t) => {
      const local = db.ticket(t.id);
      return local && local.updatedAt >= t.updatedAt ? local : t;
    });
    managed.fill(list, { first: true });
    return { list: list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), truncated: false, noGroups: false, missing: ids.filter((id) => !byId.has(id)) };
  });
  app.put<{ Params: { id: string } }>("/api/tickets/:id/seguir", async (req) => following.set(parse(zId, req.params.id), parse(z.object({ seguir: z.boolean() }), req.body).seguir));
  // Los recordatorios también son de este equipo.
  app.get("/api/recordatorios", async () => reminders.list());
  app.put<{ Params: { id: string } }>("/api/tickets/:id/recordatorio", async (req) => {
    const b = parse(z.object({ at: text(40), note: text(300).default("") }), req.body);
    return reminders.set(parse(zId, req.params.id), b.at, b.note);
  });
  app.delete<{ Params: { id: string } }>("/api/tickets/:id/recordatorio", async (req) => reminders.remove(parse(zId, req.params.id)));
  app.get("/api/tickets/buscar", async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(200) }), req.query);
    const list = await zendesk(() => connection.client.search(connection.user(), q));
    managed.fill(list, { first: true });
    return list;
  });
  app.get<{ Params: { id: string } }>("/api/tickets/:id", async (req) => {
    const id = parse(zId, req.params.id);
    const d = await zendesk(() => connection.client.detail(connection.user(), id, ALL_COMMENT_PAGES));
    managed.fill([d.ticket], { any: true, first: true });
    return d;
  });
  // Aparte del ticket: si el historial o una imagen fallan, la conversación se ve igual y la conexión no se da por caída.
  const extra = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (e) {
      throw e instanceof AppError ? e : new AppError(errorText(e), 502);
    }
  };
  app.get<{ Params: { id: string } }>("/api/tickets/:id/eventos", async (req) => {
    const id = parse(zId, req.params.id);
    const user = connection.user();
    return extra(async () => connection.client.events(user, id, user.role === "end-user" ? [] : await connection.groups().catch(() => [])));
  });
  // Quién más tiene abierto el ticket en Zendesk. Solo lee, y la persona lo activa la primera vez.
  app.get<{ Params: { id: string } }>("/api/tickets/:id/viendo", async (req) => viewers.read(parse(zId, req.params.id)));
  app.post<{ Params: { id: string } }>("/api/tickets/:id/viendo", async (req) => {
    viewers.activate(parse(zId, req.params.id));
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/api/adjuntos/chat/:id", async (req, reply) => {
    connection.user();
    const { type, data } = await extra(() => connection.client.chatImage(req.params.id));
    return reply.type(type).send(data);
  });
  app.get<{ Params: { id: string } }>("/api/adjuntos/:id", async (req, reply) => {
    const id = parse(zId, req.params.id);
    connection.user();
    const { type, data } = await extra(() => connection.client.image(id));
    return reply.type(type).send(data);
  });

  // ---------- propuestas y aprobaciones ----------
  app.get("/api/propuestas", async (req) => proposals.list(parse(z.object({ ver: z.enum(["pendientes", "todas"]).default("todas") }), req.query).ver));
  app.get<{ Params: { id: string } }>("/api/propuestas/:id", async (req) => proposals.get(parse(zId, req.params.id)));
  app.post("/api/propuestas", async (req) => {
    const b = parse(z.object({ ticketId: z.number().int().positive(), changes: zChanges }), req.body);
    return proposals.proposeTicket({ ...b, source: "yo" });
  });
  app.put<{ Params: { id: string } }>("/api/propuestas/:id", async (req) =>
    proposals.editComment(parse(zId, req.params.id), parse(z.object({ body: z.string().trim().min(1).max(60_000), public: z.boolean() }), req.body)),
  );
  app.post<{ Params: { id: string } }>("/api/propuestas/:id/aprobar", async (req) => {
    const p = await proposals.approve(parse(zId, req.params.id), parse(z.object({ hash: z.string().length(64) }), req.body).hash);
    // Si se acaba de devolver o resolver, el tablero del día lo muestra sin esperar la próxima revisión.
    const t = p.kind === "ticket" && p.status === "aplicada" && db.ticket(p.ticketId);
    if (t) managed.fill([t], { any: true, first: true });
    return p;
  });
  app.post<{ Params: { id: string } }>("/api/propuestas/:id/rechazar", async (req) => proposals.reject(parse(zId, req.params.id)));
  app.post<{ Params: { id: string } }>("/api/propuestas/:id/verificar", async (req) => proposals.verify(parse(zId, req.params.id)));

  // ---------- avisos ----------
  app.get("/api/avisos", async () => notices.list());
  app.post("/api/avisos/leidos", async (req) => {
    notices.markRead(parse(z.object({ id: z.number().int().positive().optional() }), req.body).id);
    return { ok: true };
  });

  // ---------- bitácora ----------
  const logChanged = () => bus.emit({ type: "cambio", what: "bitacora" });
  app.get("/api/bitacora", async () => logbook.list());
  // Pide leer el historial de los tickets de la bitácora; lo leído sale en /api/gestion. No cambia los registros. Falso: sin cuenta de agente.
  app.get("/api/bitacora/gestion", async (): Promise<boolean> => {
    const user = connection.status().user && connection.user();
    if (!user || user.role === "end-user") return false;
    const ids = [...new Set(logbook.list().map((e) => e.ticketId))].slice(0, MAX_LOG_TICKETS);
    if (ids.length) managed.fill(await extra(() => connection.client.ticketsById(user, ids)), { any: true, first: true });
    return true;
  });
  // Lo que se registraría de un ticket. Lee Zendesk y la bitácora; no guarda nada.
  app.get<{ Params: { id: string } }>("/api/bitacora/ticket/:id", async (req) => {
    const id = parse(zId, req.params.id);
    return zendesk(() => feed.forTicket(id));
  });
  app.post("/api/bitacora", async (req) => {
    const e = logbook.add(parse(zLog, req.body));
    db.audit("yo", "Registró en la bitácora", e.requerimiento, e.ticketId);
    logChanged();
    return e;
  });
  app.put<{ Params: { id: string } }>("/api/bitacora/:id", async (req) => {
    const e = logbook.update(parse(zId, req.params.id), parse(zLog, req.body));
    db.audit("yo", "Editó la bitácora", e.requerimiento, e.ticketId);
    logChanged();
    return e;
  });
  app.delete<{ Params: { id: string } }>("/api/bitacora/:id", async (req) => {
    logbook.remove(parse(zId, req.params.id));
    db.audit("yo", "Borró un registro de la bitácora");
    logChanged();
    return { ok: true };
  });
  app.get("/api/bitacora/exportar.csv", async (req, reply) => {
    const one = text(200).default("");
    const filter = parse(z.object({ text: one, sprint: one, estado: one, responsable: one, area: one, from: one, to: one }), req.query);
    const { sprint, ...others } = filter;
    const name = "bitacora" + (sprint ? "-sprint-" + sprint.replace(/[^\w-]+/g, "_") : "") + (Object.values(others).some(Boolean) ? "-filtrada" : "") + ".csv";
    return reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", 'attachment; filename="' + name + '"').send(logbook.csv(filter));
  });

  app.get("/api/bitacora/copias", async () => backup.state());
  app.post("/api/bitacora/copias/restaurar", async (req) => {
    const done = backup.restore(parse(z.object({ name: text(80) }), req.body).name);
    logChanged();
    return done;
  });

  const zSheet = text(200).nullable().default(null);
  app.post("/api/bitacora/importar/archivo", { bodyLimit: Math.ceil(MAX_FILE * 1.4) }, async (req) => {
    const b = parse(z.object({ name: text(260), data: z.base64(), sheet: zSheet }), req.body);
    return importer.readFile(b.name, Buffer.from(b.data, "base64"), b.sheet);
  });
  app.post("/api/bitacora/importar/hoja", async (req) => {
    const b = parse(z.object({ url: text(500).nullable().default(null), sheet: zSheet, window: z.boolean().default(false) }), req.body);
    return importer.readSheet(b.url, b.sheet, b.window);
  });
  app.post("/api/bitacora/importar/hoja/cancelar", async () => {
    await importer.cancelWindow();
    return { ok: true };
  });
  app.post("/api/bitacora/importar", async (req) => {
    const b = parse(z.object({ id: text(40), changes: z.boolean() }), req.body);
    backup.before();
    return importer.apply(b.id, b.changes);
  });
  // Alimentar la base: buscar, redactar, guardar lo aprobado y preparar las filas para la hoja.
  app.post("/api/bitacora/alimentar/buscar", async (req) => feed.find(parse(z.object({ since: text(10) }), req.body).since));
  app.post("/api/bitacora/cierre", async () => feed.closeDay());
  app.post("/api/bitacora/alimentar/redactar", async (req) => {
    const b = parse(z.object({ ticketId: zId, day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), req.body);
    return feed.write(b.ticketId, b.day);
  });
  app.post("/api/bitacora/alimentar/guardar", async (req) => {
    const zUpdate = z.object({ id: zId, entry: zLog });
    const b = parse(z.object({ entries: z.array(zLog).max(300), updates: z.array(zUpdate).max(300).default([]) }).refine((x) => x.entries.length + x.updates.length > 0, "No hay nada que guardar."), req.body);
    const done = feed.save(b.entries, b.updates);
    logChanged();
    return done;
  });
  app.post("/api/bitacora/alimentar/hoja", async (req) => importer.compare(parse(z.object({ verify: z.boolean().default(false) }), req.body).verify));
  app.post("/api/bitacora/alimentar/filas", async (req) => {
    const b = parse(z.object({ ids: z.array(zId).min(1).max(500), tab: text(500).nullable().default(null) }), req.body);
    return importer.rowsFor(b.ids, b.tab);
  });
  app.post("/api/bitacora/alimentar/abrir", async () => {
    await importer.openForPaste();
    return { ok: true };
  });
  app.get("/api/bitacora/hoja", async () => ({ sheet: importer.linked() }));
  app.delete("/api/bitacora/hoja", async () => {
    await importer.unlink();
    return { ok: true };
  });

  // ---------- Google Drive ----------
  app.put("/api/drive/cliente", async (req) => {
    await drive.saveClient(parse(z.object({ json: text(20_000).optional(), id: text(300).optional(), secret: text(300).optional() }), req.body));
    return drive.status();
  });
  app.post("/api/drive/conectar", async () => drive.startLogin());
  app.post("/api/drive/cancelar", async () => {
    drive.cancelLogin();
    return { ok: true };
  });
  app.post("/api/drive/desconectar", async () => {
    await drive.disconnect();
    return { ok: true };
  });
  app.get("/api/drive/archivos", async (req) => drive.search(parse(z.object({ q: text(200).default("") }), req.query).q));
  app.post("/api/drive/bitacora", async (req) => drive.saveLogbook(parse(z.object({ sprint: text(40).optional() }), req.body).sprint || undefined));

  // ---------- IA ----------
  const aiChanged = () => bus.emit({ type: "cambio", what: "estado" });
  app.get("/api/ia", async () => ai.state());
  app.put<{ Params: { id: string } }>("/api/ia/:id", async (req) => {
    ai.save(req.params.id, parse(z.object({ key: text(500).optional(), model: text(200).nullable().optional(), url: text(300).nullable().optional() }), req.body));
    aiChanged();
    return ai.state();
  });
  app.delete<{ Params: { id: string } }>("/api/ia/:id", async (req) => {
    ai.forget(req.params.id);
    aiChanged();
    return ai.state();
  });
  app.post<{ Params: { id: string } }>("/api/ia/:id/usar", async (req) => {
    ai.activate(req.params.id);
    aiChanged();
    return ai.state();
  });
  app.get<{ Params: { id: string } }>("/api/ia/:id/modelos", async (req) => ai.models(req.params.id));
  app.post<{ Params: { id: string } }>("/api/ia/:id/probar", async (req) => ai.test(req.params.id));

  // ---------- asistente ----------
  const stream = async (reply: FastifyReply, work: (emit: (e: ChatEvent) => void) => Promise<void>) => {
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
    const emit = (e: ChatEvent) => {
      if (!reply.raw.destroyed) reply.raw.write(JSON.stringify(e) + "\n");
    };
    try {
      await work(emit);
    } catch (e) {
      emit({ t: "error", d: errorText(e) });
    } finally {
      reply.raw.end();
    }
  };
  app.get("/api/chat", async () => assistant.list());
  app.post("/api/chat", async (req) => ({ id: assistant.create(parse(z.object({ text: text(60_000) }), req.body).text) }));
  app.get<{ Params: { id: string } }>("/api/chat/:id", async (req) => assistant.view(parse(zId, req.params.id)));
  app.delete<{ Params: { id: string } }>("/api/chat/:id", async (req) => {
    assistant.remove(parse(zId, req.params.id));
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/chat/:id/mensaje", async (req, reply) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ text: z.string().trim().min(1).max(60_000) }), req.body);
    await stream(reply, (emit) => assistant.send(id, b.text, emit));
  });
  app.post<{ Params: { id: string } }>("/api/chat/:id/permiso", async (req, reply) => {
    const id = parse(zId, req.params.id);
    const b = parse(z.object({ decision: z.enum(["si", "no", "siempre"]) }), req.body);
    await stream(reply, (emit) => assistant.decide(id, b.decision, emit));
  });
  app.post<{ Params: { id: string } }>("/api/chat/:id/detener", async (req) => {
    assistant.stop(parse(zId, req.params.id));
    return { ok: true };
  });

  // ---------- MCP: las mismas herramientas para un cliente externo; sin ninguna que apruebe ----------
  app.post<{ Params: { name: string } }>("/api/mcp/herramientas/:name", async (req) => {
    const t = Object.hasOwn(tools, req.params.name) ? tools[req.params.name] : undefined;
    if (!t) throw new AppError("Esa herramienta no existe.", 404);
    const input = parse(t.schema, req.body ?? {}) as Record<string, unknown>;
    const r = await t.run(input, { source: "mcp", conversationId: null });
    if (t.kind === "lectura") db.audit("mcp", t.title, t.detail(input));
    return { data: r.data, note: r.note };
  });

  // ---------- control local ----------
  app.post("/api/control/abrir", async () => {
    options.onOpen?.();
    return { ok: true };
  });
  app.post("/api/control/apagar", async () => {
    setTimeout(() => options.onShutdown?.(), 100);
    return { ok: true };
  });

  // ---------- interfaz ----------
  if (existsSync(path.join(DIST, "index.html"))) {
    const index = readFileSync(path.join(DIST, "index.html"), "utf8");
    await app.register(fastifyStatic, { root: DIST, index: false, wildcard: false });
    const page = (req: FastifyRequest<{ Querystring: { llave?: string } }>, reply: FastifyReply) => {
      const given = req.query.llave;
      if (typeof given === "string") {
        if (same(given, key)) reply.header("set-cookie", COOKIE + "=" + key + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000");
        return reply.code(303).header("location", "/").send(); // la llave no queda en la barra de direcciones
      }
      return reply.header("cache-control", "no-store").type("text/html; charset=utf-8").send(index);
    };
    app.get("/", page);
    app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api/") || req.method !== "GET" ? reply.code(404).send({ error: "Ruta no encontrada." }) : page(req as never, reply)));
  }

  return {
    app,
    db,
    connection,
    sync,
    managed,
    proposals,
    notices,
    assistant,
    ai,
    logbook,
    reminders,
    viewers,
    overdue,
    backup,
    drive,
    key,
    mcpToken,
    controlToken,
    async close() {
      closed = true;
      clearInterval(ticker);
      drive.close();
      await importer.close();
      await viewers.close();
      await Promise.all([sync.stop(), managed.stop(), assistant.close(), connection.close()]);
      for (const r of live) r.raw.end();
      await app.close();
      db.close();
    },
  };
}
export type Docum = Awaited<ReturnType<typeof createApp>>;
