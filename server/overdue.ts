/** Avisa cuando un ticket de la persona completa los días hábiles en gestión que eligió en Ajustes. */
import { managedDays } from "../shared/workdays.ts";
import type { Connection } from "./connection.ts";
import type { Db } from "./db.ts";
import type { ManagedTickets } from "./managed.ts";
import type { Notices } from "./notices.ts";
import { isActive } from "./sync.ts";

const SEEN = "gestion.avisados";
const MAX_SEEN = 3000;
/** Más que estos a la vez van en un solo aviso. */
const ONE_BY_ONE = 3;

export function createOverdue(deps: { db: Db; notices: Notices; connection: Connection; managed: ManagedTickets }) {
  const { db, notices, connection, managed } = deps;
  return {
    /** Una vez por cada llegada del ticket: si se devuelve y vuelve, puede avisar de nuevo. */
    check(now = Date.now()) {
      const limit = db.settings().managedDays;
      const me = connection.status().user;
      if (!limit || !me) return;
      const all = managed.list();
      const seen = db.getSetting<string[]>(SEEN) ?? [];
      const known = new Set(seen);
      const fresh = db.tickets().flatMap((t) => {
        if (!isActive(t) || t.assigneeId !== me.id) return [];
        const days = managedDays(t, all, now);
        const key = t.id + ":" + all[t.id]?.at(-1)?.from + ":" + limit;
        return days !== null && days >= limit && !known.has(key) ? [{ t, days, key }] : [];
      });
      if (!fresh.length) return;
      db.setSetting(SEEN, [...seen, ...fresh.map((x) => x.key)].slice(-MAX_SEEN));
      if (fresh.length > ONE_BY_ONE) {
        const ids = fresh.map((x) => "#" + x.t.id);
        notices.add({ kind: "gestion", level: "aviso", title: fresh.length + " tickets llevan " + limit + (limit === 1 ? " día hábil" : " días hábiles") + " o más en gestión", body: ids.slice(0, 8).join(", ") + (ids.length > 8 ? " y otros " + (ids.length - 8) : "") });
      } else for (const { t, days, key } of fresh) notices.add({ kind: "gestion", level: "aviso", title: "#" + t.id + " lleva " + days + (days === 1 ? " día hábil" : " días hábiles") + " en gestión", body: t.subject, ticketId: t.id, dedupe: "gestion:" + key });
    },
  };
}
