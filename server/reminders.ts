/**
 * Recordatorios de tickets. Son de este equipo: no cambian el ticket ni avisan a nadie en Zendesk. Guardan el número,
 * la hora y la nota de la persona, aparte para cada cuenta, y por eso se conservan al desconectar.
 */
import type { Reminder } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Connection } from "./connection.ts";
import type { Db } from "./db.ts";
import { AppError } from "./errors.ts";
import type { Notices } from "./notices.ts";

/** El asunto no se guarda: se busca en la copia local. */
type Saved = Omit<Reminder, "subject">;
const MAX = 200;
const YEAR = 366 * 86_400_000;

export function createReminders(deps: { db: Db; bus: Bus; connection: Connection; notices: Notices }) {
  const { db, bus, connection, notices } = deps;
  const key = () => "tickets.recordatorios:" + connection.status().baseUrl + ":" + connection.user().id;
  const read = (): Saved[] => (connection.status().user ? (db.getSetting<Saved[]>(key()) ?? []) : []);
  const list = (): Reminder[] => read().map((r) => ({ ...r, subject: db.ticket(r.ticketId)?.subject ?? null }));
  const noticeKey = (r: Saved) => "recordatorio:" + r.ticketId + ":" + r.at;
  /** Al cambiarlo o quitarlo, su aviso deja de contar como sin leer. */
  const settle = (r: Saved | undefined) => r?.due && notices.settle(noticeKey(r));
  const save = (list: Saved[]) => {
    db.setSetting(key(), list.sort((a, b) => a.at.localeCompare(b.at)));
    bus.emit({ type: "cambio", what: "recordatorios" });
  };
  return {
    list,
    /** Uno por ticket: poner otro reemplaza el anterior. */
    set(ticketId: number, at: string, note: string): Reminder[] {
      connection.user();
      const time = Date.parse(at);
      if (!Number.isFinite(time) || time <= Date.now()) throw new AppError("Elige una hora que no haya pasado.");
      if (time > Date.now() + YEAR) throw new AppError("Elige una fecha dentro del próximo año.");
      const others = read().filter((r) => r.ticketId !== ticketId);
      if (others.length >= MAX) throw new AppError("Ya tienes " + MAX + " recordatorios. Quita alguno primero.");
      settle(read().find((r) => r.ticketId === ticketId));
      save([...others, { ticketId, at: new Date(time).toISOString(), note: note.trim(), due: false }]);
      return list();
    },
    remove(ticketId: number): Reminder[] {
      connection.user();
      settle(read().find((r) => r.ticketId === ticketId));
      save(read().filter((r) => r.ticketId !== ticketId));
      return list();
    },
    /** Avisa los que ya llegaron, también los que se pasaron con TikZen cerrado. Quedan en la lista hasta atenderlos. */
    check(now = Date.now()) {
      const all = read();
      const due = all.filter((r) => !r.due && Date.parse(r.at) <= now);
      if (!due.length) return;
      for (const r of due) notices.add({ kind: "recordatorio", level: "aviso", title: "Recordatorio: ticket #" + r.ticketId, body: r.note || (db.ticket(r.ticketId)?.subject ?? ""), ticketId: r.ticketId, dedupe: noticeKey(r) });
      save(all.map((r) => (due.includes(r) ? { ...r, due: true } : r)));
    },
  };
}
