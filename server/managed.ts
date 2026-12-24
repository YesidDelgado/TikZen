/**
 * Cuándo entró y salió cada ticket de los grupos de la persona, para contar sus días en gestión. En Zendesk solo lee, un
 * ticket a la vez y solo si cambió desde la última lectura. Si algo falla, lo demás sigue igual y se intenta después.
 */
import type { Managed, Stay, Ticket } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Connection } from "./connection.ts";
import type { Db } from "./db.ts";
import { isActive } from "./sync.ts";
import { ZendeskError } from "./zendesk/client.ts";

type Saved = Record<number, { stays: Stay[] | null; updatedAt: string }>;
/** Lecturas por tanda: con muchos tickets, el resto queda para la siguiente revisión. */
const MAX_READS = 150;
const MAX_SAVED = 3000;
const SAVE_EVERY = 20;
const GROUPS_EVERY_MS = 15 * 60_000;

export function createManaged(deps: { db: Db; bus: Bus; connection: Connection }) {
  const { db, bus, connection } = deps;
  let pending = new Map<number, { ticket: Ticket; any: boolean }>();
  let running: Promise<void> | null = null;
  let stopped = false;
  let groups: { key: string; at: number; ids: Set<number> } | null = null;

  /** Aparte para cada cuenta. Nulo si no hay una de agente conectada. */
  const key = () => {
    const { user, baseUrl } = connection.status();
    return user && user.role !== "end-user" ? "tickets.gestion:" + baseUrl + ":" + user.id : null;
  };
  const read = (k: string): Saved => db.getSetting<Saved>(k) ?? {};

  async function work(k: string) {
    const same = () => !stopped && key() === k;
    const me = connection.user();
    if (groups?.key !== k || Date.now() - groups.at > GROUPS_EVERY_MS) groups = { key: k, at: Date.now(), ids: new Set(await connection.client.groupIds(me)) };
    const mine = groups.ids;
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
          stays = await connection.client.stays(t, mine);
        } catch (e) {
          if (!(e instanceof ZendeskError)) throw e;
          if (e.kind === "sesion" || e.kind === "limite" || e.kind === "red") break;
          if (e.kind !== "permiso" && e.kind !== "no-existe") continue;
        }
        fresh[t.id] = { stays, updatedAt: t.updatedAt };
        if (++count >= SAVE_EVERY) save();
      }
    } finally {
      pending.clear();
      save();
    }
  }

  return {
    list(): Managed {
      const k = key();
      return k ? Object.fromEntries(Object.entries(read(k)).filter(([, e]) => e.stays !== undefined).map(([id, e]) => [id, e.stays])) : {};
    },
    /**
     * Lee en segundo plano lo que falte de estos tickets, primero los activos. `any`: también los que hoy tiene otro
     * grupo. `first`: la persona los está mirando, van antes que lo demás.
     */
    fill(tickets: Ticket[], { any = false, first = false } = {}) {
      const k = key();
      if (!k || stopped) return;
      const known = read(k);
      const missing = tickets.filter((t) => known[t.id]?.updatedAt !== t.updatedAt || known[t.id].stays === undefined);
      const next = new Map([...missing.filter(isActive), ...missing.filter((x) => !isActive(x))].map((ticket) => [ticket.id, { ticket, any: any || (pending.get(ticket.id)?.any ?? false) }]));
      pending = first ? new Map([...next, ...[...pending].filter(([id]) => !next.has(id))]) : new Map([...pending, ...next]);
      if (!pending.size || running) return;
      running = work(k)
        .catch(() => pending.clear())
        .finally(() => (running = null));
    },
    /** Termina cuando no queda nada por leer. */
    idle: async () => {
      while (running) await running;
    },
    async stop() {
      stopped = true;
      await running;
    },
  };
}
