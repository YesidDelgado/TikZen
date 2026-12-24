/** Casos parecidos en la bitácora. Compara palabras en este equipo: no usa IA ni envía nada. */
import { byRecent, logTone } from "./logstats.ts";
import type { LogEntry } from "./types.ts";

const COMMON = new Set(
  "a al algo alguna alguno ante antes aun buen buena buenas buenos cada como con contra cual cuando de debe del desde dia dias donde el ella ellos en entre era es esa ese eso esta estaba estan estas este esto estos favor fue ha hace hacer han hasta hay hola la las le les lo los mas me mi mis muy ni no nos o para pero poder por porque puede pueden puedo que quien se sea ser si sin sobre solo son su sus tambien tarde tardes tiene tienen tras un una unas uno unos y ya caso casos ticket tickets solicitud solicita solicitan solicito requiere requerimiento apoyo ayuda gracias cordial saludo".split(" "),
);
/** Raíz aproximada, para que "reportes" y "reporte" o "descarga" y "descargar" cuenten como la misma palabra. */
function words(text: string): Set<string> {
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  // Un código corto como 504 dice mucho; un número largo es de un caso concreto.
  return new Set((plain.match(/[a-z0-9]+/g) ?? []).filter((w) => !COMMON.has(w) && (/\d/.test(w) ? /^[a-z]*\d{2,3}$/.test(w) : w.length > 2)).map((w) => w.slice(0, 6)));
}

const ENOUGH = 0.45;
const MAX = 3;

/** Los registros que más se parecen a un asunto, uno por ticket. De cada uno, el que dice cómo se resolvió. */
export function similarCases(subject: string, ticketId: number, log: LogEntry[]): LogEntry[] {
  const wanted = words(subject);
  if (wanted.size < 2) return [];
  const byTicket = new Map<number, LogEntry[]>();
  for (const e of log) if (e.ticketId !== ticketId) byTicket.set(e.ticketId, [...(byTicket.get(e.ticketId) ?? []), e]);
  const cases = [...byTicket.values()].map((list) => ({ list: list.sort(byRecent), about: words(list.map((e) => e.requerimiento).join(" ")), all: words(list.map((e) => e.requerimiento + " " + e.observacion).join(" ")) }));
  // Una palabra que sale en casi todos los casos dice poco. La que no sale en ninguno pesa como el promedio.
  const seen = new Map([...wanted].map((w) => [w, cases.filter((c) => c.all.has(w)).length] as const).filter(([, n]) => n));
  if (seen.size < 2) return [];
  const weight = new Map([...seen].map(([w, n]) => [w, Math.log(1 + cases.length / n)]));
  const mean = [...weight.values()].reduce((a, b) => a + b, 0) / weight.size;
  for (const w of wanted) if (!weight.has(w)) weight.set(w, mean);
  const total = [...weight.values()].reduce((a, b) => a + b, 0);
  return cases
    .flatMap(({ list, about, all }) => {
      const shared = [...wanted].filter((w) => all.has(w));
      const score = shared.reduce((n, w) => n + weight.get(w)! * (about.has(w) ? 1 : 0.6), 0) / total;
      const told = list.filter((e) => e.observacion.trim());
      const entry = told.find((e) => logTone(e.estado) === "resuelto") ?? told[0];
      return entry && shared.length > 1 && score >= ENOUGH ? [{ entry, score: score + (logTone(entry.estado) === "resuelto" ? 0.1 : 0) }] : [];
    })
    .sort((a, b) => b.score - a.score || byRecent(a.entry, b.entry))
    .slice(0, MAX)
    .map((x) => x.entry);
}
