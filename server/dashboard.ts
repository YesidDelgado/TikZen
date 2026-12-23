import { STATUS_ORDER, type Dashboard, type Settings, type Ticket } from "../shared/types.ts";
import { AGES, ageLabel, deadlineOf as deadline } from "../shared/metrics.ts";
import { isActive } from "./sync.ts";

const DAY = 86_400_000;

/** Resumen del tablero. "Atiende primero" ordena por razones que la persona puede leer, no por un puntaje opaco. */
export function buildDashboard(tickets: Ticket[], settings: Settings, now = Date.now()): Dashboard {
  const active = tickets.filter(isActive);
  const isBreached = (t: Ticket) => deadline(t) <= now;
  const isAtRisk = (t: Ticket) => !isBreached(t) && deadline(t) - now <= settings.slaMinutes * 60_000;
  const isStale = (t: Ticket) => (t.status === "new" || t.status === "open") && now - Date.parse(t.updatedAt) > settings.staleDays * DAY;

  const rules: [number, string, (t: Ticket) => boolean][] = [
    [100, "Tiempo vencido", isBreached],
    [70, "Por vencer", isAtRisk],
    [50, "Urgente", (t) => t.priority === "urgent"],
    [25, "Prioridad alta", (t) => t.priority === "high"],
    [20, "Sin atender", (t) => t.status === "new"],
    [15, "Sin movimiento", isStale],
  ];
  const attention = active
    .map((ticket) => {
      const hits = rules.filter(([, , test]) => test(ticket));
      return { ticket, reasons: hits.map(([, reason]) => reason), weight: hits.reduce((n, [w]) => n + w, 0) };
    })
    .filter((x) => x.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.ticket.updatedAt.localeCompare(b.ticket.updatedAt))
    .slice(0, 8)
    .map(({ ticket, reasons }) => ({ ticket, reasons }));

  const labels = [...new Map(active.map((t) => [t.statusLabel, t.status]))].sort(([, a], [, b]) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
  return {
    active: active.length,
    byStatus: labels.map(([label, status]) => ({ status, label, count: active.filter((t) => t.statusLabel === label).length })),
    byAge: AGES.map(([label]) => ({ label, count: active.filter((t) => ageLabel(t, now) === label).length })),
    slaAtRisk: active.filter(isAtRisk).length,
    slaBreached: active.filter(isBreached).length,
    stale: active.filter(isStale).length,
    solved7d: tickets.filter((t) => !isActive(t) && now - Date.parse(t.solvedAt ?? t.updatedAt) <= 7 * DAY).length,
    attention,
  };
}
