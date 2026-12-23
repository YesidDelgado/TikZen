/** Cálculos del tablero, sobre la copia local de tickets. */
import type { Ticket } from "./types.ts";

const DAY = 86_400_000;
export type BoardMetrics = {
  /** Un punto por día del período, del más antiguo a hoy. */
  series: { day: string; created: number; solved: number }[];
  created: number;
  createdBefore: number;
  solved: number;
  solvedBefore: number;
  /** Medianas en minutos; nulas si no hay datos. */
  firstReply: number | null;
  firstReplyBefore: number | null;
  resolution: number | null;
  resolutionBefore: number | null;
};

const localDay = (ms: number) => new Date(ms).toLocaleDateString("sv-SE");
export const isOpen = (t: Ticket) => t.status !== "solved" && t.status !== "closed";
export const solvedOn = (t: Ticket): number | null => (isOpen(t) ? null : Date.parse(t.solvedAt ?? t.updatedAt));

/** Vencimiento más cercano (SLA o fecha límite), en milisegundos. Infinito si no tiene. */
export const deadlineOf = (t: Ticket): number => Math.min(...[t.slaAt, t.dueAt].filter((x) => x !== null).map((x) => Date.parse(x)), Infinity);

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function boardMetrics(tickets: Ticket[], days: number, now = Date.now()): BoardMetrics {
  // Días de calendario completos: hoy es el último del período.
  const today = new Date(now);
  const startOf = (back: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime();
  const from = startOf(days - 1);
  const before = startOf(days * 2 - 1);
  const current = (ms: number | null) => ms !== null && ms >= from && ms <= now;
  const previous = (ms: number | null) => ms !== null && ms >= before && ms < from;
  const created = (t: Ticket) => Date.parse(t.createdAt);

  const count = new Map(Array.from({ length: days }, (_, i) => [localDay(startOf(days - 1 - i)), { created: 0, solved: 0 }]));
  for (const t of tickets) {
    if (current(created(t))) count.get(localDay(created(t)))!.created++;
    if (current(solvedOn(t))) count.get(localDay(solvedOn(t)!))!.solved++;
  }
  const reply = (inside: (ms: number | null) => boolean) => median(tickets.filter((t) => inside(created(t)) && t.firstReplyMin !== null && t.firstReplyMin !== undefined).map((t) => t.firstReplyMin!));
  const resolution = (inside: (ms: number | null) => boolean) => median(tickets.filter((t) => inside(solvedOn(t))).map((t) => (solvedOn(t)! - created(t)) / 60_000));
  return {
    series: [...count].map(([day, n]) => ({ day, ...n })),
    created: tickets.filter((t) => current(created(t))).length,
    createdBefore: tickets.filter((t) => previous(created(t))).length,
    solved: tickets.filter((t) => current(solvedOn(t))).length,
    solvedBefore: tickets.filter((t) => previous(solvedOn(t))).length,
    firstReply: reply(current),
    firstReplyBefore: reply(previous),
    resolution: resolution(current),
    resolutionBefore: resolution(previous),
  };
}

/** Antigüedad de los tickets activos. */
export const AGES: [label: string, from: number, to: number][] = [
  ["Hoy", -Infinity, 1],
  ["1 a 3 días", 1, 3],
  ["3 a 7 días", 3, 7],
  ["7 a 30 días", 7, 30],
  ["Más de 30 días", 30, Infinity],
];
export const ageLabel = (t: Ticket, now = Date.now()) => {
  const days = (now - Date.parse(t.createdAt)) / DAY;
  return AGES.find(([, from, to]) => days >= from && days < to)?.[0] ?? AGES[0][0];
};
