/**
 * Lo que la IA puede hacer. Las lecturas piden permiso (según los ajustes) y las propuestas nunca escriben: dejan una
 * tarjeta que solo la persona puede aprobar. No existe ninguna herramienta que apruebe. La usan el chat y el servidor MCP.
 */
import { z } from "zod";
import { PRIORITY_LABEL, STATUS_LABEL, statusesFor, type LogInput, type ProposalSource, type Ticket, type TicketComment } from "../../shared/types.ts";
import type { Connection } from "../connection.ts";
import { buildDashboard } from "../dashboard.ts";
import type { Db } from "../db.ts";
import { AppError, errorText } from "../errors.ts";
import type { Drive } from "../google/drive.ts";
import type { Logbook } from "../logbook.ts";
import type { Notices } from "../notices.ts";
import type { Proposals } from "../proposals.ts";
import { isActive } from "../sync.ts";
import { redactDeep } from "./redact.ts";

export type ToolDeps = { db: Db; connection: Connection; proposals: Proposals; notices: Notices; logbook: Logbook; drive: Drive };
export type ToolContext = { source: ProposalSource; conversationId: number | null };
export type ToolOutcome = { data: unknown; note: string; proposalId?: number };
export type DocumTool = {
  kind: "lectura" | "propuesta";
  title: string;
  description: string;
  schema: z.ZodObject;
  detail(input: Record<string, unknown>): string;
  run(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome>;
};

const MAX_BODY = 6000;
const MAX_COMMENTS = 30;
/** Los mensajes de chat son cortos y muchos. */
const MAX_CHAT = 100;

const shortTicket = (t: Ticket) => ({
  id: t.id,
  asunto: t.subject,
  estado: t.statusLabel,
  prioridad: t.priority ? PRIORITY_LABEL[t.priority] : null,
  solicitante: t.requester,
  asignado: t.assignee,
  grupo: t.group,
  creado: t.createdAt,
  actualizado: t.updatedAt,
  vence: t.slaAt ?? t.dueAt,
});
const shortComment = (c: TicketComment) => ({
  de: c.author,
  rol: c.role,
  tipo: c.public ? "público" : "nota interna",
  fecha: c.createdAt,
  texto: c.body.length > MAX_BODY ? c.body.slice(0, MAX_BODY) + " […texto recortado]" : c.body,
  adjuntos: c.attachments.map((a) => a.name),
});

const id = z.number().int().positive().describe("Número del ticket");
const estado = z.string().max(80).describe("Nombre del estado tal como aparece en estadosDisponibles de ver_ticket, por ejemplo: En curso");
const motivo = z.string().max(500).describe("Por qué lo propones, en una frase para la persona");

export function createTools(deps: ToolDeps): Record<string, DocumTool> {
  const { db, connection, proposals, notices, logbook, drive } = deps;
  const define = <S extends z.ZodObject>(t: Omit<DocumTool, "schema" | "detail" | "run"> & { schema: S; detail(i: z.infer<S>): string; run(i: z.infer<S>, ctx: ToolContext): Promise<ToolOutcome> }): DocumTool => t as unknown as DocumTool;
  /** Filtra lo que sale hacia la IA según el ajuste de privacidad. */
  const out = (data: unknown) => (db.settings().redact ? redactDeep(data) : data);
  const remote = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (e) {
      connection.noteError(e);
      throw new AppError(errorText(e), 502);
    }
  };

  return {
    resumen_tablero: define({
      kind: "lectura",
      title: "Ver el resumen del tablero",
      description: "Cuántos tickets activos hay por estado y antigüedad, y cuáles atender primero.",
      schema: z.object({}),
      detail: () => "",
      async run() {
        const d = buildDashboard(db.tickets(), db.settings());
        return { data: out({ ...d, attention: d.attention.map((a) => ({ ...shortTicket(a.ticket), razones: a.reasons })) }), note: d.active + " tickets activos" };
      },
    }),
    listar_tickets: define({
      kind: "lectura",
      title: "Listar tus tickets",
      description: "Tickets que sigue la persona (copia local, reciente). Úsala para encontrar números de ticket.",
      schema: z.object({
        estado: z.enum(["activos", "new", "open", "pending", "hold", "solved"]).default("activos"),
        texto: z.string().max(100).optional().describe("Palabras del asunto, solicitante, estado o etiqueta"),
        limite: z.number().int().min(1).max(50).default(25),
      }),
      detail: (i) => [i.estado === "activos" ? "activos" : STATUS_LABEL[i.estado].toLowerCase(), i.texto && "“" + i.texto + "”"].filter(Boolean).join(" · "),
      async run(i) {
        const words = (i.texto ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        const all = db.tickets().filter((t) => {
          if (i.estado === "activos" ? !isActive(t) : t.status !== i.estado) return false;
          const hay = (t.subject + " " + t.requester + " " + t.statusLabel + " " + t.tags.join(" ")).toLowerCase();
          return words.every((w) => hay.includes(w));
        });
        return { data: out({ total: all.length, tickets: all.slice(0, i.limite).map(shortTicket) }), note: all.length === 1 ? "1 ticket" : all.length + " tickets" };
      },
    }),
    ver_ticket: define({
      kind: "lectura",
      title: "Leer un ticket con su conversación",
      description: "Datos y últimos comentarios de un ticket, directo de Zendesk. Léelo siempre antes de proponer una respuesta.",
      schema: z.object({ ticket: id }),
      detail: (i) => "#" + i.ticket,
      async run(i) {
        const me = connection.user();
        const d = await remote(() => connection.client.detail(me, i.ticket));
        const recent = d.comments.slice(d.comments.some((c) => c.chat) ? -MAX_CHAT : -MAX_COMMENTS);
        return {
          data: out({ ...shortTicket(d.ticket), etiquetas: d.ticket.tags, estadosDisponibles: statusesFor(d.ticket, connection.statuses()).map((s) => s.label), organizacion: d.ticket.organization, mensajesDeChat: d.comments.filter((c) => c.chat).length, ...(d.chatError ? { avisoChat: "No se pudo leer el chat: puede faltar parte de la conversación." } : {}), faltanComentariosAnteriores: d.truncated || d.comments.length > recent.length, comentarios: recent.map(shortComment) }),
          note: d.comments.length === 1 ? "1 comentario" : d.comments.length + " comentarios",
        };
      },
    }),
    buscar_en_zendesk: define({
      kind: "lectura",
      title: "Buscar en Zendesk",
      description: "Busca en todos los tickets a los que la persona tiene acceso, con la sintaxis de búsqueda de Zendesk (por ejemplo: status:solved radicado). Sirve para encontrar casos parecidos ya resueltos.",
      schema: z.object({ consulta: z.string().min(2).max(200) }),
      detail: (i) => "“" + i.consulta + "”",
      async run(i) {
        const me = connection.user();
        const list = await remote(() => connection.client.search(me, i.consulta));
        return { data: out({ resultados: list.slice(0, 25).map(shortTicket) }), note: list.length === 1 ? "1 resultado" : list.length + " resultados" };
      },
    }),
    ver_avisos: define({
      kind: "lectura",
      title: "Ver tus avisos",
      description: "Últimos avisos: tickets nuevos, respuestas, vencimientos.",
      schema: z.object({}),
      detail: () => "",
      async run() {
        const list = notices.list(30);
        return { data: out(list.map((n) => ({ titulo: n.title, detalle: n.body, ticket: n.ticketId, fecha: n.createdAt, leido: n.read }))), note: list.length + " avisos" };
      },
    }),
    ver_bitacora: define({
      kind: "lectura",
      title: "Ver tu bitácora",
      description: "Registros de gestión que lleva la persona, por ticket o sprint.",
      schema: z.object({ ticket: id.optional(), sprint: z.string().max(40).optional() }),
      detail: (i) => [i.ticket && "#" + i.ticket, i.sprint && "sprint " + i.sprint].filter(Boolean).join(" · "),
      async run(i) {
        const list = logbook.list().filter((e) => (!i.ticket || e.ticketId === i.ticket) && (!i.sprint || e.sprint === i.sprint));
        return { data: out({ total: list.length, registros: list.slice(0, 50) }), note: list.length + " registros" };
      },
    }),
    buscar_en_drive: define({
      kind: "lectura",
      title: "Buscar en Google Drive",
      description: "Busca archivos en el Drive de la persona por nombre o contenido. Sin texto, muestra los más recientes.",
      schema: z.object({ texto: z.string().max(200).default("") }),
      detail: (i) => (i.texto ? "“" + i.texto + "”" : "recientes"),
      async run(i) {
        const list = await drive.search(i.texto);
        return { data: out(list.map((f) => ({ id: f.id, nombre: f.name, tipo: f.mimeType, modificado: f.modifiedAt, sePuedeLeer: f.readable }))), note: list.length === 1 ? "1 archivo" : list.length + " archivos" };
      },
    }),
    leer_archivo_drive: define({
      kind: "lectura",
      title: "Leer un archivo de Google Drive",
      description: "Texto de un documento, hoja de cálculo (primera pestaña), presentación o archivo de texto. Usa el id que da buscar_en_drive.",
      schema: z.object({ id: z.string().min(5).max(200) }),
      detail: (i) => drive.nameOf(i.id) ?? i.id,
      async run(i) {
        const r = await drive.readText(i.id);
        return { data: out({ nombre: r.file.name, texto: r.text, recortado: r.truncated }), note: r.file.name };
      },
    }),
    proponer_respuesta: define({
      kind: "propuesta",
      title: "Proponer una respuesta",
      description: "Prepara una respuesta pública o una nota interna. No se envía: la persona la revisa, la puede editar y decide.",
      schema: z.object({
        ticket: id,
        texto: z.string().min(1).max(20_000).describe("Texto completo, listo para enviar, sin marcadores por llenar"),
        publica: z.boolean().describe("true: la ve el solicitante. false: nota interna"),
        nuevo_estado: estado.optional(),
        motivo,
      }),
      detail: (i) => "#" + i.ticket,
      async run(i, ctx) {
        const p = await proposals.proposeNamed({ ticketId: i.ticket, estado: i.nuevo_estado, changes: { comment: { body: i.texto, public: i.publica } }, reason: i.motivo, ...ctx });
        return pending(p.id);
      },
    }),
    proponer_cambios: define({
      kind: "propuesta",
      title: "Proponer cambios al ticket",
      description: "Prepara cambios de estado, etiquetas o asignación. No se aplican hasta que la persona apruebe.",
      schema: z.object({
        ticket: id,
        estado: estado.optional(),
        agregar_etiquetas: z.array(z.string().max(80)).max(20).optional(),
        quitar_etiquetas: z.array(z.string().max(80)).max(20).optional(),
        asignar_a_la_persona: z.boolean().optional(),
        motivo,
      }),
      detail: (i) => "#" + i.ticket,
      async run(i, ctx) {
        const p = await proposals.proposeNamed({
          ticketId: i.ticket,
          estado: i.estado,
          changes: { addTags: i.agregar_etiquetas, removeTags: i.quitar_etiquetas, assignToMe: i.asignar_a_la_persona },
          reason: i.motivo,
          ...ctx,
        });
        return pending(p.id);
      },
    }),
    proponer_bitacora: define({
      kind: "propuesta",
      title: "Proponer un registro en la bitácora",
      description: "Prepara el registro de gestión del ticket en la bitácora local. Si ya hay uno de ese ticket en esa fecha, propone actualizarlo. No se guarda hasta que la persona apruebe.",
      schema: z.object({
        ticket: id,
        requerimiento: z.string().max(500),
        observacion: z.string().max(2000).describe("Qué se hizo"),
        estado: z.string().max(80).describe("Por ejemplo: EN CURSO, RESUELTO – POR NOTIFICAR, DEVUELTO – EN CURSO, EN ESPERA POR TERCERO"),
        fecha_gestion: z.string().describe("AAAA-MM-DD"),
        fecha_inicio: z.string().default("").describe("AAAA-MM-DD, o vacío"),
        fecha_fin: z.string().default("").describe("AAAA-MM-DD, o vacío"),
        motivo,
      }),
      detail: (i) => "#" + i.ticket,
      async run(i, ctx) {
        const s = db.settings();
        const entry: LogInput = {
          ticketId: i.ticket,
          sprint: s.sprint,
          area: s.area,
          responsable: connection.status().user?.name ?? "",
          requerimiento: i.requerimiento,
          observacion: i.observacion,
          estado: i.estado,
          fechaGestion: i.fecha_gestion,
          fechaInicio: i.fecha_inicio,
          fechaFin: i.fecha_fin,
        };
        return pending(proposals.proposeLog({ entry, reason: i.motivo, ...ctx }).id);
      },
    }),
  };
}

/** Ficha de cada herramienta para un cliente MCP. No usa datos, así que sirve aunque TikZen esté cerrado. */
export const describeTools = () =>
  Object.entries(createTools({} as ToolDeps)).map(([name, t]) => ({ name, kind: t.kind, title: t.title, description: t.description, inputSchema: z.toJSONSchema(t.schema, { io: "input" }) as { type: "object" } }));

const pending = (proposalId: number): ToolOutcome => ({
  data: { propuesta: proposalId, estado: "Pendiente. NO se ha aplicado nada: la persona debe revisarla y aprobarla en TikZen." },
  note: "Esperando tu decisión",
  proposalId,
});
