/** Días hábiles en Colombia y días en gestión de un ticket. */
import { isOpen, solvedOn } from "./metrics.ts";
import { logTone } from "./logstats.ts";
import type { LogEntry, Managed, Stay, Ticket } from "./types.ts";

const DAY = 86_400_000;
/** Un día del calendario como número, sin horas ni zona horaria. */
const dayOf = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day) / DAY;
const localDay = (ms: number) => {
  const d = new Date(ms);
  return dayOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
};
/** 0 es domingo. El día 0 (1 de enero de 1970) fue jueves. */
const weekday = (day: number) => (((day + 4) % 7) + 7) % 7;
/** Ley 51 de 1983: si no cae en lunes, el festivo pasa al lunes siguiente. */
const toMonday = (day: number) => day + ((8 - weekday(day)) % 7);

/** Domingo de Pascua (calendario gregoriano). */
function easter(year: number): number {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return dayOf(year, Math.floor(n / 31), (n % 31) + 1);
}

const FIXED = [[1, 1], [5, 1], [7, 20], [8, 7], [12, 8], [12, 25]];
const MOVED = [[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]];
/** Virgen de Chiquinquirá, 9 de julio: festivo desde 2026. */
const CHIQUINQUIRA_FROM = 2026;
const years = new Map<number, Set<number>>();
function holidaysOf(year: number): Set<number> {
  let set = years.get(year);
  if (!set) {
    const e = easter(year);
    const moved = year >= CHIQUINQUIRA_FROM ? [...MOVED, [7, 9]] : MOVED;
    // Jueves y Viernes Santo; Ascensión, Corpus Christi y Sagrado Corazón, ya en lunes.
    set = new Set([...FIXED.map(([m, d]) => dayOf(year, m, d)), ...moved.map(([m, d]) => toMonday(dayOf(year, m, d))), e - 3, e - 2, e + 43, e + 64, e + 71]);
    years.set(year, set);
  }
  return set;
}

/** Festivos de un año, como "2026-12-25". */
export const holidays = (year: number): string[] => [...holidaysOf(year)].sort((a, b) => a - b).map((d) => new Date(d * DAY).toISOString().slice(0, 10));

/** Días hábiles entre dos momentos, contando el primero y el último. */
export function workdays(from: number, to: number): number {
  let count = 0;
  for (let d = localDay(from), end = localDay(to); d <= end; d++) {
    if (weekday(d) !== 0 && weekday(d) !== 6 && !holidaysOf(new Date(d * DAY).getUTCFullYear()).has(d)) count++;
  }
  return count;
}

/**
 * Días en gestión de un ticket hoy: hábiles desde la última vez que llegó al grupo. En uno resuelto, hasta que se
 * resolvió. Nulo si hoy no está en un grupo de la persona o si todavía no se sabe.
 */
export function managedDays(t: Ticket, all: Managed | undefined, now = Date.now()): number | null {
  const last = all?.[t.id]?.at(-1);
  if (!last || last.groupId !== t.groupId || (isOpen(t) && last.to)) return null;
  return workdays(Date.parse(last.from), isOpen(t) ? now : last.to ? Date.parse(last.to) : solvedOn(t)!);
}

const textDay = (at: string) => new Date(at).toLocaleDateString("sv-SE");
/** Los días van como "2026-12-24". */
export const arrivedOn = (stays: Stay[], day: string) => stays.some((s) => textDay(s.from) === day);
/** Si el ticket estuvo en gestión ese día, aunque fuera un rato. */
export const managedOn = (stays: Stay[], day: string) => stays.some((s) => textDay(s.from) <= day && (!s.to || textDay(s.to) >= day));

/** Si ese día se devolvió: pasó a un grupo que no es de la persona, aunque después haya vuelto. */
export const returnedOn = (stays: Stay[], day: string) => stays.some((s) => s.end === "devuelto" && textDay(s.to!) === day);
/** Si ese día se resolvió y no volvió a abrirse. */
export const solvedThatDay = (stays: Stay[], day: string) => {
  const last = stays.at(-1);
  return Boolean(last?.to) && last!.end !== "devuelto" && textDay(last!.to!) === day;
};

/** Si es día hábil en Colombia. */
export const isWorkday = (ms: number) => workdays(ms, ms) === 1;

/** Cuántas veces volvió el ticket: tras devolverlo a otro grupo o tras resolverlo. */
export const comebacks = (stays: Stay[] | null | undefined) => (stays ?? []).filter((_, i, all) => i > 0 && all[i - 1].end !== "movido").length;
/** Desde cuántas vueltas se dice que un ticket rebota. */
export const BOUNCES = 2;

/**
 * En qué día de gestión iba el ticket un día dado: 1 el día que llegó. Si ya había salido, cuántos alcanzó. Con
 * `closing`, si ese día salió y volvió a entrar, vale el período que terminó.
 */
export function daysOn(stays: Stay[] | null | undefined, day: string, closing = false): number | null {
  const before = (stays ?? []).filter((s) => textDay(s.from) <= day);
  const stay = (closing && before.findLast((s) => s.to && textDay(s.to) === day)) || before.at(-1);
  if (!stay) return null;
  const end = new Date(day + "T12:00:00").getTime();
  return workdays(Date.parse(stay.from), stay.to && textDay(stay.to) < day ? Date.parse(stay.to) : end);
}

/** Días en gestión de un registro de la bitácora: los que llevaba el ticket ese día, no los de hoy. */
export const loggedDays = (e: LogEntry, all: Managed | undefined): number | null => daysOn(all?.[e.ticketId], e.fechaGestion, ["resuelto", "devuelto"].includes(logTone(e.estado)));
