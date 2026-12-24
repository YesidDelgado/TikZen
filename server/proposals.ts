/**
 * La única puerta de escritura. Todo cambio (lo pida la persona, la IA o un cliente MCP) nace como propuesta y solo
 * se aplica cuando la persona aprueba exactamente lo que vio: la aprobación lleva la huella de la vista previa.
 */
import { createHash } from "node:crypto";
import { STATUS_LABEL, statusesFor, type LogEntry, type LogInput, type PreviewLine, type Proposal, type ProposalSource, type ProposalStatus, type StatusOption, type Ticket, type TicketChanges } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Connection } from "./connection.ts";
import type { Db } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import { checkLogInput, type Logbook } from "./logbook.ts";
import type { Notices } from "./notices.ts";
import { ZendeskError } from "./zendesk/client.ts";

/** `log`: registro de la bitácora que se actualizaría. */
type Before = { ticket: Ticket | null; lastCommentId: number; log?: LogEntry };
type Snapshot = Before & { ticket: Ticket };
type Row = { proposal: Proposal; before: Before };

const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const cleanTags = (tags?: string[]) => [...new Set((tags ?? []).map((t) => t.trim().toLowerCase().replace(/\s+/g, "_")).filter(Boolean))];
const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
/** Traduce el nombre de un estado ("En aprobación", "pending") al cambio que lo aplica. */
export function statusByName(name: string, ticket: Ticket, all: StatusOption[]): Pick<TicketChanges, "status" | "customStatusId"> {
  const options = statusesFor(ticket, all);
  const wanted = plain(name);
  const own = options.find((s) => plain(s.label) === wanted);
  if (own) return { customStatusId: own.id };
  const status = (["open", "pending", "hold", "solved"] as const).find((s) => s === wanted || plain(STATUS_LABEL[s]) === wanted);
  if (status) return { status };
  const names = options.length ? options.map((s) => s.label) : ["Abierto", "Pendiente", "En espera", "Resuelto"];
  throw new AppError("No existe el estado “" + name + "” para este ticket. Los disponibles son: " + names.join(", ") + ".");
}

/** Quita lo vacío y lo que ya está como se pide; falla si no queda ningún cambio. */
export function normalizeChanges(raw: TicketChanges, ticket: Ticket, meId: number, endUser: boolean, statuses: StatusOption[] = []): TicketChanges {
  if (ticket.status === "closed") throw new AppError("El ticket #" + ticket.id + " está cerrado y Zendesk no permite cambiarlo.");
  const out: TicketChanges = {};
  const body = raw.comment?.body.trim();
  if (raw.comment && body) out.comment = { body, public: raw.comment.public };
  const options = statusesFor(ticket, statuses);
  if (raw.customStatusId) {
    if (!options.some((s) => s.id === raw.customStatusId)) throw new AppError("Ese estado no está disponible para el ticket #" + ticket.id + ".");
    if (raw.customStatusId !== ticket.customStatusId) out.customStatusId = raw.customStatusId;
  } else if (raw.status && raw.status !== ticket.status) {
    // La categoría sola deja el ticket en su estado predeterminado: se propone ese, para mostrar el nombre real.
    const own = options.find((s) => s.category === raw.status && s.isDefault);
    if (own) out.customStatusId = own.id;
    else out.status = raw.status;
  }
  const add = cleanTags(raw.addTags).filter((t) => !ticket.tags.includes(t));
  const remove = cleanTags(raw.removeTags).filter((t) => ticket.tags.includes(t));
  if (add.length) out.addTags = add;
  if (remove.length) out.removeTags = remove;
  if (raw.assign) {
    if (raw.assign.groupId !== ticket.groupId || raw.assign.userId !== ticket.assigneeId) out.assign = raw.assign;
  } else if (raw.assignToMe && ticket.assigneeId !== meId) out.assignToMe = true;
  if (endUser && (Object.keys(out).some((k) => k !== "comment") || out.comment?.public === false)) {
    throw new AppError("Tu usuario de Zendesk es de solicitante: solo puede responder públicamente en sus tickets.");
  }
  if (!Object.keys(out).length) throw new AppError("No hay nada que cambiar en el ticket #" + ticket.id + ".");
  return out;
}

export function previewTicket(changes: TicketChanges, ticket: Ticket, meName: string, statuses: StatusOption[] = []): PreviewLine[] {
  const lines: PreviewLine[] = [];
  if (changes.comment) {
    lines.push(
      changes.comment.public
        ? { label: "Respuesta pública", before: null, after: changes.comment.body, tone: "aviso" }
        : { label: "Nota interna", before: null, after: changes.comment.body },
    );
  }
  const own = statuses.find((s) => s.id === changes.customStatusId);
  if (own || changes.status) lines.push({ label: "Estado", before: ticket.statusLabel, after: own?.label ?? STATUS_LABEL[changes.status!] });
  if (changes.assign) {
    const { groupId, group, userId, user } = changes.assign;
    if (groupId !== ticket.groupId) lines.push({ label: "Grupo", before: ticket.group ?? "Sin grupo", after: group ?? "Grupo " + groupId });
    if (userId !== ticket.assigneeId) lines.push({ label: "Asignado", before: ticket.assignee ?? "Nadie", after: userId === null ? "Nadie: queda para que lo tome el grupo" : (user ?? "Agente " + userId) });
  }
  if (changes.assignToMe) lines.push({ label: "Asignado", before: ticket.assignee ?? "Nadie", after: meName });
  if (changes.addTags) lines.push({ label: "Agregar etiquetas", before: null, after: changes.addTags.join(", ") });
  if (changes.removeTags) lines.push({ label: "Quitar etiquetas", before: null, after: changes.removeTags.join(", ") });
  return lines;
}

function titleOf(c: TicketChanges): string {
  if (c.comment) return (c.comment.public ? "Responder al solicitante" : "Agregar nota interna") + (c.assign ? " y asignar a " + (c.assign.group ?? "otro grupo") : "");
  if (c.assign) return "Asignar a " + (c.assign.group ?? "otro grupo");
  if (c.status || c.customStatusId) return "Cambiar estado";
  if (c.assignToMe) return "Asignar a mí";
  return "Cambiar etiquetas";
}

function previewLog(e: LogInput, old?: LogInput): PreviewLine[] {
  const rows = (e: LogInput): [string, string][] => [
    ["Fecha de gestión", e.fechaGestion],
    ["Sprint", e.sprint],
    ["Inicio y fin", [e.fechaInicio, e.fechaFin].filter(Boolean).join(" a ")],
    ["Requerimiento", e.requerimiento],
    ["Observación", e.observacion],
    ["Estado", e.estado],
  ];
  const before = old && new Map(rows(old));
  return rows(e).filter(([label, v]) => v && (!before || label === "Fecha de gestión" || before.get(label) !== v)).map(([label, after]) => ({ label, before: before?.get(label) === after ? null : before?.get(label) || null, after }));
}

const DECISION: Partial<Record<ProposalStatus, string>> = { aplicada: "Aprobó y se aplicó", rechazada: "Rechazó", fallida: "Aprobó, pero falló", incierta: "Aprobó, por verificar" };

export function createProposals(deps: { db: Db; bus: Bus; notices: Notices; connection: Connection; logbook: Logbook }) {
  const { db, bus, notices, connection, logbook } = deps;
  const { sql } = db;

  // Si la aplicación se cerró a mitad de una escritura, no se sabe si llegó: queda por verificar.
  sql.prepare("UPDATE proposals SET status='incierta', result=? WHERE status='aplicando'").run("TikZen se cerró mientras se aplicaba. Verifica antes de repetir.");

  const toRow = (r: Record<string, unknown>): Row => ({
    proposal: {
      id: Number(r.id),
      kind: r.kind as Proposal["kind"],
      ticketId: Number(r.ticket_id),
      subject: String(r.subject),
      title: String(r.title),
      reason: String(r.reason),
      source: r.source as ProposalSource,
      conversationId: r.conversation_id === null ? null : Number(r.conversation_id),
      status: r.status as ProposalStatus,
      changes: JSON.parse(String(r.changes)) as Proposal["changes"],
      preview: JSON.parse(String(r.preview)) as PreviewLine[],
      hash: String(r.hash),
      result: r.result === null ? null : String(r.result),
      createdAt: String(r.created_at),
      decidedAt: r.decided_at === null ? null : String(r.decided_at),
    },
    before: JSON.parse(String(r.before)) as Before,
  });
  const load = (id: number): Row => {
    const r = sql.prepare("SELECT * FROM proposals WHERE id=?").get(id) as Record<string, unknown> | undefined;
    if (!r) throw new AppError("Esa propuesta no existe.", 404);
    return toRow(r);
  };
  const changed = () => bus.emit({ type: "cambio", what: "propuestas" });
  const hashOf = (p: Pick<Proposal, "kind" | "ticketId" | "changes" | "preview">, before: Before) => digest([p.kind, p.ticketId, p.changes, p.preview, before.ticket?.updatedAt ?? null, before.lastCommentId]);

  function insert(p: Pick<Proposal, "kind" | "ticketId" | "subject" | "title" | "reason" | "source" | "conversationId" | "changes" | "preview">, before: Before): Proposal {
    const r = sql
      .prepare("INSERT INTO proposals(kind,ticket_id,subject,title,reason,source,conversation_id,status,changes,before,preview,hash,created_at) VALUES(?,?,?,?,?,?,?,'pendiente',?,?,?,?,?) RETURNING *")
      .get(p.kind, p.ticketId, p.subject, p.title, p.reason.slice(0, 500), p.source, p.conversationId, JSON.stringify(p.changes), JSON.stringify(before), JSON.stringify(p.preview), hashOf(p, before), new Date().toISOString()) as Record<string, unknown>;
    const { proposal } = toRow(r);
    db.audit(p.source, "Propuso: " + p.title, p.subject, p.ticketId);
    if (p.source !== "yo") notices.add({ kind: "aprobacion", level: "aviso", title: "Por aprobar: " + p.title.toLowerCase() + " en #" + p.ticketId, body: p.subject, ticketId: p.ticketId, dedupe: "aprobar:" + proposal.id });
    changed();
    return proposal;
  }

  /** Lee el ticket tal como está ahora en Zendesk, con el último comentario como referencia para verificar después. */
  async function snapshot(ticketId: number): Promise<Snapshot> {
    const me = connection.user();
    try {
      const ticket = await connection.client.getTicket(me, ticketId);
      const last = (await connection.client.comments(me, ticket, 1)).list.at(-1);
      return { ticket, lastCommentId: last?.id ?? 0 };
    } catch (e) {
      connection.noteError(e);
      throw new AppError(errorText(e), 502);
    }
  }

  /** Comprueba en Zendesk que el grupo y la persona existan, y pone sus nombres para mostrarlos al aprobar. */
  async function checkAssign(changes: TicketChanges): Promise<TicketChanges> {
    if (!changes.assign) return changes;
    if (connection.user().role === "end-user") throw new AppError("Tu usuario de Zendesk es de solicitante: no puede asignar tickets.");
    const { groupId, userId } = changes.assign;
    try {
      const group = (await connection.groups()).find((g) => g.id === groupId);
      if (!group) throw new AppError("Ese grupo no existe o no puedes asignarle tickets.");
      const user = userId === null ? null : (await connection.agents(groupId)).find((a) => a.id === userId);
      if (user === undefined) throw new AppError("Esa persona no está en el grupo " + group.name + ".");
      return { ...changes, assign: { groupId, userId, group: group.name, user: user?.name ?? null } };
    } catch (e) {
      if (e instanceof AppError) throw e;
      connection.noteError(e);
      throw new AppError(errorText(e), 502);
    }
  }

  /** Rehace la vista previa contra el ticket actual y la deja esperando aprobación. */
  function rebuild(id: number, changes: TicketChanges, before: Snapshot, note: string | null): Proposal {
    const me = connection.user();
    const clean = normalizeChanges(changes, before.ticket, me.id, me.role === "end-user", connection.statuses());
    const preview = previewTicket(clean, before.ticket, me.name, connection.statuses());
    sql
      .prepare("UPDATE proposals SET status='pendiente', changes=?, before=?, preview=?, title=?, hash=?, result=?, decided_at=NULL WHERE id=?")
      .run(JSON.stringify(clean), JSON.stringify(before), JSON.stringify(preview), titleOf(clean), hashOf({ kind: "ticket", ticketId: before.ticket.id, changes: clean, preview }, before), note, id);
    changed();
    return load(id).proposal;
  }

  function finish(id: number, status: ProposalStatus, result: string): Proposal {
    sql.prepare("UPDATE proposals SET status=?, result=?, decided_at=? WHERE id=?").run(status, result, new Date().toISOString(), id);
    notices.settle("aprobar:" + id);
    notices.settle("verificar:" + id);
    const { proposal } = load(id);
    db.audit("yo", (DECISION[status] ?? status) + ": " + proposal.title, result, proposal.ticketId);
    changed();
    return proposal;
  }

  function applied(id: number, ticket: Ticket): Proposal {
    if (db.ticket(ticket.id)) db.saveTicket(ticket);
    bus.emit({ type: "cambio", what: "tickets" });
    return finish(id, "aplicada", "Aplicado en Zendesk.");
  }

  return {
    list(filter: "pendientes" | "todas" = "todas"): Proposal[] {
      const where = filter === "pendientes" ? "WHERE status IN ('pendiente','incierta','aplicando')" : "";
      return (sql.prepare("SELECT * FROM proposals " + where + " ORDER BY id DESC LIMIT 200").all() as Record<string, unknown>[]).map((r) => toRow(r).proposal);
    },
    get: (id: number) => load(id).proposal,
    forConversation: (id: number): Proposal[] => (sql.prepare("SELECT * FROM proposals WHERE conversation_id=? ORDER BY id").all(id) as Record<string, unknown>[]).map((r) => toRow(r).proposal),
    pendingCount: () => (sql.prepare("SELECT count(*) n FROM proposals WHERE status IN ('pendiente','incierta')").get() as { n: number }).n,

    /** Igual que `proposeTicket`, con el estado por su nombre (así lo dicen la IA y MCP). */
    async proposeNamed({ estado, ...p }: { ticketId: number; changes: TicketChanges; estado?: string; reason?: string; source: ProposalSource; conversationId?: number | null }): Promise<Proposal> {
      const status = estado ? statusByName(estado, (await snapshot(p.ticketId)).ticket, connection.statuses()) : {};
      return this.proposeTicket({ ...p, changes: { ...p.changes, ...status } });
    },

    async proposeTicket(p: { ticketId: number; changes: TicketChanges; reason?: string; source: ProposalSource; conversationId?: number | null }): Promise<Proposal> {
      const me = connection.user();
      const before = await snapshot(p.ticketId);
      const changes = normalizeChanges(await checkAssign(p.changes), before.ticket, me.id, me.role === "end-user", connection.statuses());
      return insert(
        { kind: "ticket", ticketId: p.ticketId, subject: before.ticket.subject, title: titleOf(changes), reason: p.reason ?? "", source: p.source, conversationId: p.conversationId ?? null, changes, preview: previewTicket(changes, before.ticket, me.name, connection.statuses()) },
        before,
      );
    },

    proposeLog(p: { entry: LogInput; reason?: string; source: ProposalSource; conversationId?: number | null }): Proposal {
      const wanted = checkLogInput(p.entry);
      // Si ya hay registro de ese día se actualiza: conserva lo que la propuesta no trae.
      const log = logbook.sameDay(wanted);
      const { id: _id, ...old } = log ?? { id: 0, ...wanted };
      const pick = (k: "requerimiento" | "observacion" | "estado" | "fechaInicio" | "fechaFin") => wanted[k] || old[k];
      const entry = log ? checkLogInput({ ...old, requerimiento: pick("requerimiento"), observacion: pick("observacion"), estado: pick("estado"), fechaInicio: pick("fechaInicio"), fechaFin: pick("fechaFin") }) : wanted;
      if (log && JSON.stringify(previewLog(entry)) === JSON.stringify(previewLog(old))) throw new AppError("La bitácora ya tiene ese registro, igual.");
      const subject = entry.requerimiento || db.ticket(entry.ticketId)?.subject || "Ticket #" + entry.ticketId;
      return insert(
        { kind: "bitacora", ticketId: entry.ticketId, subject, title: log ? "Actualizar el registro de la bitácora" : "Registrar en la bitácora", reason: p.reason ?? "", source: p.source, conversationId: p.conversationId ?? null, changes: entry, preview: previewLog(entry, log && old) },
        { ticket: null, lastCommentId: 0, ...(log ? { log } : {}) },
      );
    },

    /** La persona ajusta el texto antes de aprobar; la vista previa y la huella se rehacen. */
    async editComment(id: number, comment: { body: string; public: boolean }): Promise<Proposal> {
      const { proposal } = load(id);
      if (proposal.status !== "pendiente" || proposal.kind !== "ticket") throw new AppError("Esa propuesta ya no se puede editar.", 409);
      const before = await snapshot(proposal.ticketId);
      if (load(id).proposal.status !== "pendiente") throw new AppError("Esa propuesta ya se decidió.", 409);
      return rebuild(id, { ...(proposal.changes as TicketChanges), comment }, before, null);
    },

    reject(id: number): Proposal {
      const r = sql.prepare("UPDATE proposals SET status='rechazada' WHERE id=? AND status='pendiente'").run(id);
      if (!r.changes) throw new AppError("Esa propuesta ya se decidió.", 409);
      return finish(id, "rechazada", "No se aplicó nada.");
    },

    async approve(id: number, hash: string): Promise<Proposal> {
      const { proposal, before } = load(id);
      if (proposal.status !== "pendiente") throw new AppError("Esa propuesta ya se decidió.", 409);
      if (proposal.hash !== hash) throw new AppError("La propuesta cambió desde que la viste. Revísala de nuevo.", 409);
      if (proposal.kind === "ticket") connection.user();
      const claimed = sql.prepare("UPDATE proposals SET status='aplicando' WHERE id=? AND status='pendiente' AND hash=?").run(id, hash);
      if (!claimed.changes) throw new AppError("Esa propuesta ya se decidió.", 409);
      changed();
      if (proposal.kind === "bitacora") {
        const entry = proposal.changes as LogInput;
        const now = before.log ? logbook.list().find((e) => e.id === before.log!.id) : logbook.sameDay(entry);
        if (JSON.stringify(now) !== JSON.stringify(before.log)) return finish(id, "fallida", "La bitácora cambió desde que se preparó esto. Pídelo otra vez para no pisar ni repetir un registro.");
        try {
          if (before.log) logbook.update(before.log.id, entry);
          else logbook.add(entry);
        } catch (e) {
          return finish(id, "fallida", errorText(e));
        }
        bus.emit({ type: "cambio", what: "bitacora" });
        return finish(id, "aplicada", before.log ? "Registro actualizado en la bitácora." : "Registrado en la bitácora.");
      }
      const changes = proposal.changes as TicketChanges;
      const conflict = async () => {
        try {
          return rebuild(id, changes, await snapshot(proposal.ticketId), "El ticket cambió desde que se preparó esto. Revísalo otra vez antes de aprobar.");
        } catch (e) {
          return finish(id, "fallida", "El ticket cambió y esto ya no aplica: " + errorText(e));
        }
      };
      let fresh: Snapshot;
      try {
        fresh = await snapshot(proposal.ticketId);
      } catch (e) {
        sql.prepare("UPDATE proposals SET status='pendiente' WHERE id=?").run(id); // todavía no se envió nada
        changed();
        throw e;
      }
      if (fresh.ticket.updatedAt !== before.ticket?.updatedAt || fresh.lastCommentId !== before.lastCommentId) return conflict();
      try {
        return applied(id, await connection.client.updateTicket(fresh.ticket, changes));
      } catch (e) {
        connection.noteError(e);
        if (e instanceof ZendeskError && e.kind === "conflicto") return conflict();
        if (e instanceof ZendeskError && !e.uncertain) return finish(id, "fallida", e.message);
        const p = finish(id, "incierta", errorText(e) + " No se sabe si alcanzó a aplicarse: verifica antes de repetir.");
        notices.forget("verificar:" + id);
        notices.add({ kind: "aprobacion", level: "critico", title: "Verifica el cambio en #" + p.ticketId, body: "Zendesk no confirmó si lo aplicó.", ticketId: p.ticketId, dedupe: "verificar:" + id });
        return p;
      }
    },

    /** Resuelve una propuesta incierta leyendo Zendesk; nunca reenvía el cambio. */
    async verify(id: number): Promise<Proposal> {
      const { proposal, before } = load(id);
      if (proposal.status !== "incierta") throw new AppError("Esa propuesta no necesita verificación.", 409);
      const me = connection.user();
      const c = proposal.changes as TicketChanges;
      const now = await snapshot(proposal.ticketId);
      let landed: boolean;
      if (c.comment) {
        const wanted = c.comment;
        const { list } = await connection.client.comments(me, now.ticket).catch((e: unknown) => {
          throw new AppError(errorText(e), 502);
        });
        landed = list.some((x) => x.id > before.lastCommentId && x.role === "yo" && x.public === wanted.public && sameText(x.body, wanted.body));
      } else {
        landed =
          (!c.status || now.ticket.status === c.status) &&
          (!c.customStatusId || now.ticket.customStatusId === c.customStatusId) &&
          (!c.assignToMe || now.ticket.assigneeId === me.id) &&
          (!c.assign || (now.ticket.groupId === c.assign.groupId && now.ticket.assigneeId === c.assign.userId)) &&
          (c.addTags ?? []).every((t) => now.ticket.tags.includes(t)) &&
          !(c.removeTags ?? []).some((t) => now.ticket.tags.includes(t));
      }
      if (landed) return applied(id, now.ticket);
      return rebuild(id, c, now, "Verificado: Zendesk no tiene este cambio. Puedes aprobarlo de nuevo.");
    },
  };
}
export type Proposals = ReturnType<typeof createProposals>;
