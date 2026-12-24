const RELATIVE = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
const FULL = new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" });

export function ago(iso: string, now = Date.now()): string {
  const s = (Date.parse(iso) - now) / 1000;
  if (!Number.isFinite(s)) return "";
  const a = Math.abs(s);
  if (a < 60) return s <= 0 ? "ahora" : "en un momento";
  if (a < 3600) return RELATIVE.format(Math.round(s / 60), "minute");
  if (a < 86_400) return RELATIVE.format(Math.round(s / 3600), "hour");
  if (a < 86_400 * 30) return RELATIVE.format(Math.round(s / 86_400), "day");
  return RELATIVE.format(Math.round(s / (86_400 * 30)), "month");
}
export const full = (iso: string) => (Number.isFinite(Date.parse(iso)) ? FULL.format(new Date(iso)) : "");
const DECIMAL = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 });
/** Minutos en la unidad que mejor se lee. */
export function duration(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 60) return Math.round(minutes) + " min";
  if (minutes < 1440) return DECIMAL.format(minutes / 60) + " h";
  const days = DECIMAL.format(minutes / 1440);
  return days + (days === "1" ? " día" : " días");
}
const SOON = new Intl.DateTimeFormat("es-CO", { weekday: "short", hour: "numeric", minute: "2-digit" });
const LATER = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
/** Cuándo es, en pocas letras: "lun, 9:00 a. m.". */
export const shortTime = (iso: string) => (Math.abs(Date.parse(iso) - Date.now()) < 6 * 86_400_000 ? SOON : LATER).format(new Date(iso));
/** Fecha local de hoy como AAAA-MM-DD. */
export const today = () => new Date().toLocaleDateString("sv-SE");
export const size = (bytes: number) => (bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + " KB" : (bytes / 1024 / 1024).toFixed(1) + " MB");
const DATE = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", year: "numeric" });
/** Una fecha AAAA-MM-DD de la bitácora, para leer. */
export const logDate = (day: string) => (day ? DATE.format(new Date(day + "T12:00:00")).replaceAll(" de ", " ") : "—");
