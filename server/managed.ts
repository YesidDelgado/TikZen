/**
 * Cuándo entró y salió cada ticket de los grupos de la persona, para contar sus días en gestión. En Zendesk solo lee, un
 * ticket a la vez y solo si cambió desde la última lectura. Si algo falla, lo demás sigue igual y se intenta después.
 * También recuerda los que se devolvieron: ya no están entre los tickets que se siguen, pero son parte de la gestión del día.
 */
import type { Managed, Stay, Ticket } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Connection } from "./connection.ts";
import type { Db } from "./db.ts";
import { isActive } from "./sync.ts";
import { ZendeskError } from "./zendesk/client.ts";

/** `ticket`: copia de los devueltos hace poco. */
type Saved = Record<number, { stays: Stay[] | null; updatedAt: string; ticket?: Ticket }>;
/** Lecturas por tanda: con muchos tickets, el resto queda para la siguiente revisión. */
const MAX_READS = 150;
const MAX_SAVED = 3000;
const SAVE_EVERY = 20;
const GROUPS_EVERY_MS = 15 * 60_000;
const DAY = 86_400_000;
/** Hasta dónde llega el tablero por día. */
const RETURNED_DAYS = 60;
const SEARCH_EVERY_MS = 15 * 60_000;
const MAX_RETURNED = 500;
const recentlyReturned = (stays: Stay[] | null | undefined, mine = false) => {
  const since = new Date(Date.now() - RETURNED_DAYS * DAY).toISOString();
  return Boolean(stays?.some((s) => s.end === "devuelto" && s.to! >= since && (!mine || s.mine)));
};
const newer = (a: Ticket | undefined, b: Ticket) => (a && a.updatedAt > b.updatedAt ? a : b);
/** Lo guardado por una versión anterior no decía cómo terminó cada período: se lee otra vez. */
const complete = (stays: Stay[] | null | undefined) => stays !== undefined && !stays?.some((s) => s.to && !s.end);

/** Al desconectar, las copias de los devueltos se borran como los demás tickets. */
export function forgetReturned(db: Db) {
  for (const { key } of db.sql.prepare("SELECT key FROM settings WHERE key LIKE 'tickets.gestion:%'").all() as { key: string }[]) {
    db.setSetting(key, Object.fromEntries(Object.entries(db.getSetting<Saved>(key) ?? {}).filter(([, e]) => !e.ticket)));
  }
}

export function createManaged(deps: { db: Db; bus: Bus; connection: Connection; /** Tickets de la bitácora desde un día. */ logged(since: string): number[] }) {
  const { db, bus, connection } = deps;
  let pending = new Map<number, { ticket: Ticket; any: boolean }>();
  let running: Promise<void> | null = null;
  let stopped = false;
  let groups: { key: string; at: number; ids: Set<number> } | null = null;
  /** Tickets que pudieron devolverse y ya no se siguen. */
  let search: { key: string; at: number; found: Map<number, Ticket> } | null = null;
  let searching: Promise<void> | null = null;

  /** Aparte para cada cuenta. Nulo si no hay una de agente conectada. */
  const key = () => {
    const { user, baseUrl } = connection.status();
    return user && user.role !== "end-user" ? "tickets.gestion:" + baseUrl + ":" + user.id : null;
  };
  const read = (k: string): Saved => db.getSetting<Saved>(k) ?? {};

  async function myGroups(k: string): Promise<Set<number>> {
    if (groups?.key !== k || Date.now() - groups.at > GROUPS_EVERY_MS) groups = { key: k, at: Date.now(), ids: new Set(await connection.client.groupIds(connection.user())) };
    return groups.ids;
  }

  async function work(k: string) {
    const same = () => !stopped && key() === k;
    const me = connection.user();
    const mine = await myGroups(k);
    const fresh: Saved = {};
    let count = 0;
    let reads = 0;
    const save = () => {
      if (!count || !same()) return;
      // Lo recién leído queda al final; si sobra, sale lo más viejo.
      const all = new Map(Object.entries(read(k)));
      for (const [id, entry] of Object.entries(fresh)) {
        all.delete(id);
        all.set(id, entry);
      }
      const byAge = [...all].sort(([, a], [, b]) => a.updatedAt.localeCompare(b.updatedAt));
      db.setSetting(k, Object.fromEntries(byAge.slice(-MAX_SAVED)));
      count = 0;
      bus.emit({ type: "cambio", what: "gestion" });
    };
    try {
      while (pending.size && reads < MAX_READS && same()) {
        const { ticket: t, any } = pending.values().next().value!;
        pending.delete(t.id);
        if (!any && (t.groupId === null || !mine.has(t.groupId))) continue;
        let stays: Stay[] | null = null;
        reads++;
        try {
          stays = await connection.client.stays(me, t, mine);
        } catch (e) {
          if (!(e instanceof ZendeskError)) throw e;
          if (e.kind === "sesion" || e.kind === "limite" || e.kind === "red") break;
          if (e.kind !== "permiso" && e.kind !== "no-existe") continue;
        }
        fresh[t.id] = { stays, updatedAt: t.updatedAt, ...(recentlyReturned(stays) ? { ticket: t } : {}) };
        if (++count >= SAVE_EVERY) save();
      }
    } finally {
      pending.clear();
      save();
    }
  }

  /**
   * Lee en segundo plano lo que falte de estos tickets, primero los activos. `any`: también los que hoy tiene otro
   * grupo. `first`: la persona los está mirando, van antes que lo demás.
   */
  function fill(tickets: Ticket[], { any = false, first = false } = {}) {
    const k = key();
    if (!k || stopped) return;
    const known = read(k);
    const missing = tickets.filter((t) => known[t.id]?.updatedAt !== t.updatedAt || !complete(known[t.id].stays));
    const next = new Map([...missing.filter(isActive), ...missing.filter((x) => !isActive(x))].map((ticket) => [ticket.id, { ticket, any: any || (pending.get(ticket.id)?.any ?? false) }]));
    pending = first ? new Map([...next, ...[...pending].filter(([id]) => !next.has(id))]) : new Map([...pending, ...next]);
    if (!pending.size || running) return;
    running = work(k)
      .catch(() => pending.clear())
      .finally(() => {
        running = null;
        fill([]); // por si algo llegó justo al terminar
      });
  }

  /** Busca los devueltos que no pasaron por aquí: los que la persona comentó o registró en su bitácora. */
  async function look(k: string) {
    const me = connection.user();
    const old = search?.key === k ? search : null;
    const since = new Date(Date.now() - (old ? 2 : RETURNED_DAYS) * DAY).toISOString().slice(0, 10);
    const saved = Object.entries(read(k)).filter(([, e]) => e.ticket && recentlyReturned(e.stays)).map(([id]) => Number(id));
    const here = new Set(db.tickets().map((t) => t.id));
    const ids = [...new Set([...saved, ...deps.logged(old ? since : new Date(Date.now() - RETURNED_DAYS * DAY).toISOString().slice(0, 10))])].filter((id) => !here.has(id)).slice(0, MAX_RETURNED);
    const list = [...(await connection.client.workedTickets(me, since, ["commenter:"])), ...(ids.length ? await connection.client.ticketsById(me, ids) : [])];
    if (stopped || key() !== k) return;
    const found = old?.found ?? new Map<number, Ticket>();
    for (const t of list) found.set(t.id, newer(found.get(t.id), t));
    search = { key: k, at: Date.now(), found };
  }

  return {
    list(): Managed {
      const k = key();
      return k ? Object.fromEntries(Object.entries(read(k)).filter(([, e]) => e.stays !== undefined).map(([id, e]) => [id, e.stays])) : {};
    },
    fill,
    /** Grupos de la persona. */
    groups: async (): Promise<Set<number>> => {
      const k = key();
      return k ? myGroups(k) : new Set();
    },
    /** Los devueltos hace poco que ya no se siguen: los que tenía o movió la persona o, si sigue sus grupos, todos. */
    returned(): Ticket[] {
      const k = key();
      if (!k) return [];
      const here = new Set(db.tickets().map((t) => t.id));
      const onlyMine = db.settings().scope !== "grupos";
      return Object.values(read(k)).filter((e) => e.ticket && !here.has(e.ticket.id) && recentlyReturned(e.stays, onlyMine)).map((e) => e.ticket!);
    },
    /** Zendesk ya no deja verlo: pasó a un grupo sin acceso. Su último período termina ahora. */
    lost(t: Ticket) {
      const k = key();
      if (!k) return;
      const all = read(k);
      const entry = all[t.id];
      const last = entry?.stays?.at(-1);
      if (!last || last.to) return;
      const end: Stay = { ...last, to: new Date().toISOString(), end: "devuelto", next: null, mine: t.assigneeId === connection.user().id };
      db.setSetting(k, { ...all, [t.id]: { ...entry, ticket: t, stays: [...entry.stays!.slice(0, -1), end] } });
      bus.emit({ type: "cambio", what: "gestion" });
    },
    /** Después de cada revisión: lee lo que falte y, cada tanto o si se pide, busca más devueltos. */
    refresh(now = false) {
      const k = key();
      if (!k || stopped) return;
      fill(db.tickets(), { any: true });
      const rest = () => search?.key === k && fill([...search.found.values()].filter((t) => !db.ticket(t.id)), { any: true });
      if (!now && search?.key === k && Date.now() - search.at < SEARCH_EVERY_MS) return void rest();
      searching ??= look(k)
        .then(() => void rest())
        .catch(() => undefined) // se intenta en la siguiente revisión
        .finally(() => (searching = null));
    },
    /** Termina cuando no queda nada por leer. */
    idle: async () => {
      while (searching || running) await (searching ?? running);
    },
    async stop() {
      stopped = true;
      await searching;
      await running;
    },
  };
}
export type ManagedTickets = ReturnType<typeof createManaged>;
