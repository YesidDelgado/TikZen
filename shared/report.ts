/** Informe de gestión: cómo terminó cada ticket de la bitácora en un sprint o unas fechas. */
import { lastByTicket, byRecent, logTone } from "./logstats.ts";
import type { LogEntry, Managed } from "./types.ts";
import { loggedDays } from "./workdays.ts";

export type ReportRow = { ticketId: number; requerimiento: string; observacion: string; estado: string; fecha: string; /** Días hábiles en gestión a esa fecha, si se conocen. */ days: number | null };
export type Report = {
  title: string;
  entries: number;
  tickets: number;
  solved: ReportRow[];
  returned: ReportRow[];
  pending: ReportRow[];
  /** Promedio de días en gestión de los resueltos y de cuántos se conoce. */
  days: number | null;
  known: number;
};

/** Cada ticket cuenta una vez, según su último registro dentro de lo elegido. */
export function buildReport(title: string, list: LogEntry[], managed: Managed | undefined): Report {
  const last = [...lastByTicket(list).values()].sort(byRecent);
  const rows = (fits: (tone: string) => boolean) => last.filter((e) => fits(logTone(e.estado))).map((e): ReportRow => ({ ticketId: e.ticketId, requerimiento: e.requerimiento, observacion: e.observacion, estado: e.estado, fecha: e.fechaGestion, days: loggedDays(e, managed) }));
  const solved = rows((t) => t === "resuelto");
  const known = solved.flatMap((r) => (r.days === null ? [] : [r.days]));
  return {
    title,
    entries: list.length,
    tickets: last.length,
    solved,
    returned: rows((t) => t === "devuelto"),
    pending: rows((t) => t !== "resuelto" && t !== "devuelto"),
    days: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
    known: known.length,
  };
}

const date = (day: string) => day.split("-").reverse().join("/");
const one = (s: string) => s.replace(/\s+/g, " ").trim();
export const daysText = (n: number) => n.toLocaleString("es-CO", { maximumFractionDigits: 1 }) + (n === 1 ? " día" : " días");
/** Las cifras del informe, en el mismo orden en pantalla y al copiar. */
export const reportFigures = (r: Report): [string, string][] => [
  ["Tickets", String(r.tickets)],
  ["Resueltos", String(r.solved.length)],
  ["Devueltos", String(r.returned.length)],
  ["Pendientes", String(r.pending.length)],
  ["Promedio en gestión", r.days === null ? "Sin datos" : daysText(r.days)],
];
export const reportGroups = (r: Report): [string, ReportRow[]][] => ([["Resueltos", r.solved], ["Devueltos", r.returned], ["Pendientes", r.pending]] as [string, ReportRow[]][]).filter(([, rows]) => rows.length);
export const daysNote = (r: Report) => (r.days === null ? "" : "Promedio en días hábiles de los resueltos" + (r.known < r.solved.length ? " (se conoce en " + r.known + " de " + r.solved.length + ")" : "") + ".");

export function reportText(r: Report): string {
  const lines = [r.title, "", ...reportFigures(r).map(([k, v]) => k + ": " + v)];
  if (daysNote(r)) lines.push(daysNote(r));
  for (const [name, rows] of reportGroups(r)) lines.push("", name + " (" + rows.length + ")", ...rows.map((x) => "- #" + x.ticketId + " · " + date(x.fecha) + " · " + one(x.requerimiento) + (x.observacion ? " — " + one(x.observacion) : "") + " [" + x.estado + "]" + (x.days === null ? "" : " · " + daysText(x.days))));
  return lines.join("\n") + "\n";
}

const safe = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Con formato, para pegar en un correo o abrir en Word. */
export function reportHtml(r: Report): string {
  const cell = (tag: string, v: string) => "<" + tag + ' style="border:1px solid #c5cfcc;padding:5px 8px;text-align:left;vertical-align:top">' + safe(v) + "</" + tag + ">";
  const table = (rows: string[][]) => '<table style="border-collapse:collapse;font-size:13px">' + rows.map((c, i) => "<tr>" + c.map((v) => cell(i ? "td" : "th", v)).join("") + "</tr>").join("") + "</table>";
  const figures = reportFigures(r);
  return (
    '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px"><h2>' + safe(r.title) + "</h2>" +
    table([figures.map(([k]) => k), figures.map(([, v]) => v)]) +
    (daysNote(r) ? "<p>" + safe(daysNote(r)) + "</p>" : "") +
    reportGroups(r).map(([name, rows]) => "<h3>" + name + " (" + rows.length + ")</h3>" + table([["Ticket", "Fecha", "Requerimiento", "Observación", "Estado", "Días"], ...rows.map((x) => ["#" + x.ticketId, date(x.fecha), one(x.requerimiento), one(x.observacion), x.estado, x.days === null ? "—" : String(x.days)])])).join("") +
    "</div>"
  );
}
