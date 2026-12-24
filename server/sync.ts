/** Revisión periódica de Zendesk: actualiza la copia local y convierte los cambios en avisos. */
import { ACTIVE_STATUSES, type SyncStatus, type Ticket } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Connection } from "./connection.ts";
import type { Db } from "./db.ts";
import { errorText } from "./errors.ts";
import type { Notices } from "./notices.ts";
import { ZendeskError, type Scope } from "./zendesk/client.ts";

export const isActive = (t: Ticket) => ACTIVE_STATUSES.includes(t.status);
const DAY = 86_400_000;
const MAX_COMMENT_CHECKS = 20;
/** Lo que puede tardar la búsqueda de Zendesk en mostrar un cambio. */
const INDEX_LAG_MS = 15 * 60_000;

export function createSync(deps: { db: Db; bus: Bus; notices: Notices; connection: Connection; onPulled(): void; /** Dejó de seguirse. `now` nulo: Zendesk ya no deja verlo. */ onGone(old: Ticket, now: Ticket | null): void }) {
  const { db, bus, notices, connection } = deps;
  let running: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let lastOkAt = db.getSetting<string>("sync.ultima");
  let error: string | null = null;

  const scope = (): Scope => {
    const s = db.settings();
    if (s.scope === "vista" && s.viewId) return { kind: "vista", id: s.viewId };
    return { kind: s.scope === "grupos" ? "grupos" : "mios" };
  };

  async function pull() {
    const z = connection.client;
    const me = await z.me();
    await connection.refreshStatuses(me);
    const wanted = scope();
    const scopeKey = JSON.stringify([me.id, wanted]);
    const before = new Map(db.tickets().map((t) => [t.id, t]));
    const list = await z.listTickets(me, wanted);
    // La persona pudo desconectarse mientras llegaba la respuesta: no se guarda nada.
    if (!connection.connected()) return;
    const first = db.getSetting<string>("sync.primera") !== scopeKey;
    const seen = new Set(list.map((t) => t.id));

    if (first) {
      // Primera carga (o cambio de alcance): un solo aviso, no uno por ticket.
      db.clearTickets();
      for (const t of list) db.saveTicket(t);
      db.setSetting("sync.primera", scopeKey);
      const active = list.filter(isActive).length;
      notices.add({ kind: "sistema", title: "Tickets cargados", body: active === 1 ? "Hay 1 ticket activo." : "Hay " + active + " tickets activos." });
      checkDeadlines();
      return;
    }

    let checks = 0;
    for (const t of list) {
      const old = before.get(t.id);
      // Un cambio aplicado desde aquí pudo dejar una versión más nueva que la de la búsqueda.
      const current = db.ticket(t.id);
      if (current && current.updatedAt > t.updatedAt) continue;
      if (!old) {
        db.saveTicket(t);
        if (isActive(t)) {
          notices.add({ kind: "nuevo", level: t.priority === "urgent" ? "critico" : "info", title: "Nuevo ticket #" + t.id, body: t.subject, ticketId: t.id, dedupe: "nuevo:" + t.id + ":" + t.updatedAt });
        }
        continue;
      }
      // Zendesk cierra solo los resueltos: eso no es una novedad.
      if (t.status !== "closed" && old.updatedAt !== t.updatedAt && current?.updatedAt !== t.updatedAt) {
        let commented = false;
        if (checks < MAX_COMMENT_CHECKS) {
          checks++;
          const last = (await z.comments(me, t, 1)).list.at(-1);
          if (last && last.createdAt > old.updatedAt) {
            commented = true;
            if (last.role !== "yo") {
              notices.add({
                kind: "comentario",
                level: last.role === "solicitante" ? "aviso" : "info",
                title: last.author + " respondió en #" + t.id,
                body: t.subject,
                ticketId: t.id,
                dedupe: "comentario:" + t.id + ":" + last.id,
              });
            }
          }
        }
        if (!commented && (old.status !== t.status || (old.statusLabel && old.statusLabel !== t.statusLabel))) {
          notices.add({ kind: "estado", title: "#" + t.id + " pasó a " + t.statusLabel, body: t.subject, ticketId: t.id, dedupe: "estado:" + t.id + ":" + t.updatedAt });
        }
      }
      db.saveTicket(t);
    }

    // Lo que ya no aparece: se consulta uno por uno para distinguir reasignado, resuelto o sin acceso.
    for (const old of before.values()) {
      if (seen.has(old.id)) continue;
      if (!isActive(old)) {
        db.removeTicket(old.id);
        continue;
      }
      let denied = false;
      const now = await z.getTicket(me, old.id).catch((e: unknown) => {
        if (!(e instanceof ZendeskError) || (e.kind !== "no-existe" && e.kind !== "permiso")) throw e;
        denied = e.kind === "permiso";
        return null;
      });
      const mine = wanted.kind !== "mios" || me.role === "end-user" || now?.assigneeId === me.id;
      if (now && isActive(now) && mine && now.assigneeId === old.assigneeId && wanted.kind !== "vista" && Date.now() - Date.parse(now.updatedAt) < INDEX_LAG_MS) {
        db.saveTicket(now); // la búsqueda todavía no lo indexa
        continue;
      }
      db.removeTicket(old.id);
      if (now || denied) deps.onGone(old, now);
      if (now && isActive(now) && old.assigneeId === me.id && now.assigneeId !== me.id) {
        notices.add({ kind: "reasignado", title: "#" + old.id + " ya no está asignado a ti", body: old.subject, ticketId: old.id, dedupe: "reasignado:" + old.id + ":" + now.updatedAt });
      }
    }
    checkDeadlines();
  }

  /** Vencimientos y tickets quietos, con lo último que se supo. */
  function checkDeadlines(now = Date.now()) {
    const { slaMinutes, staleDays } = db.settings();
    for (const t of db.tickets().filter(isActive)) {
      for (const [at, what] of [
        [t.slaAt, "el SLA"],
        [t.dueAt, "la fecha límite"],
      ] as const) {
        if (!at) continue;
        const left = Date.parse(at) - now;
        if (left <= 0) {
          notices.add({ kind: "sla", level: "critico", title: "#" + t.id + ": se venció " + what, body: t.subject, ticketId: t.id, dedupe: "vencido:" + what + ":" + t.id + ":" + at });
        } else if (left <= slaMinutes * 60_000) {
          notices.add({ kind: "sla", level: "aviso", title: "#" + t.id + ": " + what + " vence en " + Math.max(1, Math.round(left / 60_000)) + " min", body: t.subject, ticketId: t.id, dedupe: "porvencer:" + what + ":" + t.id + ":" + at });
        }
      }
      const quiet = now - Date.parse(t.updatedAt);
      if ((t.status === "new" || t.status === "open") && quiet > staleDays * DAY) {
        notices.add({ kind: "quieto", title: "#" + t.id + " lleva " + Math.floor(quiet / DAY) + " días sin movimiento", body: t.subject, ticketId: t.id, dedupe: "quieto:" + t.id + ":" + t.updatedAt });
      }
    }
  }

  function run(): Promise<void> {
    if (running) return running;
    if (!connection.connected()) return Promise.resolve();
    running = pull()
      .then(() => {
        lastOkAt = new Date().toISOString();
        db.setSetting("sync.ultima", lastOkAt);
        error = null;
        connection.noteOk();
        deps.onPulled();
      })
      .catch((e: unknown) => {
        error = errorText(e);
        connection.noteError(e);
      })
      .finally(() => {
        running = null;
        bus.emit({ type: "cambio", what: "tickets" });
        bus.emit({ type: "cambio", what: "estado" });
      });
    bus.emit({ type: "cambio", what: "estado" });
    return running;
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(() => void run().finally(schedule), Math.max(1, db.settings().everyMinutes) * 60_000);
    timer.unref();
  }

  return {
    run,
    schedule,
    checkDeadlines,
    status: (): SyncStatus => ({ running: running !== null, lastOkAt, error, everyMinutes: db.settings().everyMinutes }),
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await running;
    },
  };
}
export type Sync = ReturnType<typeof createSync>;
