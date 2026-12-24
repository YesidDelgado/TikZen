/** Lectura de la bitácora: filtros, resumen e historial por ticket. Lo usan la Bitácora y el Tablero. */
import { median } from "./metrics.ts";
import type { LogEntry } from "./types.ts";

export type LogFilter = { text: string; sprint: string; estado: string; responsable: string; area: string; from: string; to: string };
export const NO_FILTER: LogFilter = { text: "", sprint: "", estado: "", responsable: "", area: "", from: "", to: "" };

/** Sin tildes, mayúsculas, espacios de más ni tipos de guion: "EN CURSO" y "En curso" son lo mismo. */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/\p{Pd}/gu, "-").replace(/\s+/g, " ").trim().toLowerCase();

export type LogField = "sprint" | "estado" | "responsable" | "area";
const FIELDS: LogField[] = ["sprint", "estado", "responsable", "area"];
/** Cuántos registros hay por valor, uniendo los que solo cambian en la forma de escribirse. El nombre es el más usado en `all`. */
export function countBy(list: LogEntry[], all: LogEntry[], field: LogField): [string, number][] {
  const names = new Map<string, string>();
  for (const [name] of tally(all.filter((e) => e[field].trim()), (e) => e[field]).sort((a, b) => b[1] - a[1])) if (!names.has(plain(name))) names.set(plain(name), name);
  return tally(list.filter((e) => names.has(plain(e[field]))), (e) => names.get(plain(e[field]))!);
}

/** Estados para empezar, mientras la bitácora no tenga los suyos. */
export const LOG_STATES = ["EN CURSO", "RESUELTO – POR NOTIFICAR", "DEVUELTO – EN CURSO", "EN CURSO – DEVUELTO", "EN ESPERA POR TERCERO", "NO SE RESOLVIÓ ESE DÍA"];
export type LogTone = "resuelto" | "devuelto" | "espera" | "pendiente" | "curso";
/** Los estados de la bitácora son texto libre: aquí solo se agrupan para el color y los totales. */
export function logTone(estado: string): LogTone {
  const s = plain(estado);
  if (/\bno (se )?(ha )?res(uel|olv)|sin resolver|pendiente/.test(s)) return "pendiente";
  if (/devuelt/.test(s)) return "devuelto";
  if (/resuelt|cerrad|solucionad|finalizad/.test(s)) return "resuelto";
  return /espera/.test(s) ? "espera" : "curso";
}

export function filterLog(list: LogEntry[], f: LogFilter): LogEntry[] {
  const words = plain(f.text).split(/\s+/).filter(Boolean);
  return list.filter((e) => {
    if (FIELDS.some((k) => f[k] && plain(e[k]) !== plain(f[k]))) return false;
    if ((f.from && e.fechaGestion < f.from) || (f.to && e.fechaGestion > f.to)) return false;
    if (!words.length) return true;
    const all = plain(["#" + e.ticketId, e.requerimiento, e.observacion, e.estado, e.responsable, e.area, "sprint " + e.sprint, e.fechaGestion.split("-").reverse().join("/")].join(" "));
    return words.every((w) => all.includes(w));
  });
}

/** Más reciente primero; en el mismo día, el último registrado. */
export const byRecent = (a: LogEntry, b: LogEntry) => b.fechaGestion.localeCompare(a.fechaGestion) || b.id - a.id;

export function lastByTicket(all: LogEntry[]): Map<number, LogEntry> {
  const last = new Map<number, LogEntry>();
  for (const e of all) {
    const old = last.get(e.ticketId);
    if (!old || byRecent(e, old) < 0) last.set(e.ticketId, e);
  }
  return last;
}

export function tally<T>(list: T[], of: (x: T) => string): [string, number][] {
  const c = new Map<string, number>();
  for (const x of list) c.set(of(x), (c.get(of(x)) ?? 0) + 1);
  return [...c];
}

const DAY = 86_400_000;
const utc = (day: string) => Date.parse(day + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const LONG_DAYS = 62;

export type LogStats = {
  entries: number;
  tickets: number;
  /** Según el último registro de cada ticket en toda la bitácora. */
  solved: number;
  open: number;
  returned: number;
  /** Mediana de días entre inicio y fin de los tickets resueltos. */
  days: number | null;
  series: { day: string; created: number; solved: number }[];
  weekly: boolean;
};

export function logStats(list: LogEntry[], all: LogEntry[]): LogStats {
  const last = lastByTicket(all);
  const ids = [...new Set(list.map((e) => e.ticketId))];
  const solved = ids.filter((id) => logTone(last.get(id)!.estado) === "resuelto");
  const days = solved.map((id) => last.get(id)!).filter((e) => e.fechaInicio && e.fechaFin && e.fechaFin >= e.fechaInicio).map((e) => (utc(e.fechaFin) - utc(e.fechaInicio)) / DAY);

  const dates = list.map((e) => e.fechaGestion).sort();
  const series: LogStats["series"] = [];
  let weekly = false;
  if (dates.length) {
    const from = utc(dates[0]);
    const to = utc(dates.at(-1)!);
    weekly = (to - from) / DAY > LONG_DAYS;
    // La semana empieza el lunes.
    const slot = (ms: number) => (weekly ? ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY : ms);
    const count = new Map<string, { created: number; solved: number }>();
    for (const e of list) {
      const key = iso(slot(utc(e.fechaGestion)));
      const n = count.get(key) ?? { created: 0, solved: 0 };
      n.created++;
      if (logTone(e.estado) === "resuelto") n.solved++;
      count.set(key, n);
    }
    for (let t = slot(from); t <= to; t += weekly ? 7 * DAY : DAY) {
      const weekend = !weekly && [0, 6].includes(new Date(t).getUTCDay());
      const n = count.get(iso(t));
      if (n || !weekend) series.push({ day: iso(t), ...(n ?? { created: 0, solved: 0 }) });
    }
  }
  return { entries: list.length, tickets: ids.length, solved: solved.length, open: ids.length - solved.length, returned: new Set(list.filter((e) => /devuelt/i.test(e.estado)).map((e) => e.ticketId)).size, days: median(days), series, weekly };
}
