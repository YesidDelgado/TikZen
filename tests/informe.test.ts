import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReport, reportHtml, reportText } from "../shared/report.ts";
import { similarCases } from "../shared/similar.ts";
import type { LogEntry, Stay } from "../shared/types.ts";
import { comebacks, isWorkday } from "../shared/workdays.ts";

let id = 0;
const e = (ticketId: number, fechaGestion: string, estado: string, requerimiento = "Algo", observacion = "Se revisa."): LogEntry => ({ id: ++id, ticketId, sprint: "12", fechaGestion, fechaInicio: "", fechaFin: "", responsable: "P", requerimiento, area: "D", observacion, estado });
const at = (d: string) => new Date(d + "T10:00:00").toISOString();

test("informe: cada ticket una vez, según su último registro, con sus días hábiles", () => {
  const list = [e(1, "2026-12-14", "EN CURSO"), e(1, "2026-12-16", "RESUELTO – POR NOTIFICAR", "Reporte <b>", "Listo & probado"), e(2, "2026-12-15", "DEVUELTO"), e(3, "2026-12-16", "NO SE RESOLVIÓ ESE DÍA"), e(4, "2026-12-16", "RESUELTO")];
  const r = buildReport("Sprint 12", list, { 1: [{ groupId: 21, from: at("2026-12-11"), to: at("2026-12-16"), end: "resuelto" }] });
  assert.deepEqual([r.entries, r.tickets, r.solved.length, r.returned.length, r.pending.length], [5, 4, 2, 1, 1]);
  assert.deepEqual([r.days, r.known], [4, 1], "viernes, lunes, martes y miércoles");
  const text = reportText(r);
  assert.match(text, /Resueltos: 2\nDevueltos: 1\nPendientes: 1\nPromedio en gestión: 4 días/);
  assert.match(text, /se conoce en 1 de 2/);
  assert.match(text, /- #1 · 16\/12\/2026 · Reporte <b> — Listo & probado \[RESUELTO – POR NOTIFICAR\] · 4 días/);
  const html = reportHtml(r);
  assert.ok(html.includes("Reporte &lt;b&gt;") && html.includes("Listo &amp; probado") && !html.includes("Reporte <b>"));
  assert.match(reportText(buildReport("Nada", [], undefined)), /Tickets: 0[\s\S]*Sin datos/);
});

test("casos parecidos: por el tema, con lo que se hizo, sin el mismo ticket ni coincidencias flojas", () => {
  const log = [
    e(10, "2026-11-02", "EN CURSO", "El reporte semanal no descarga: Error 504", "Se revisa la consulta."),
    e(10, "2026-11-03", "RESUELTO", "El reporte semanal no descarga: Error 504", "Se dividió la consulta por semanas."),
    e(10, "2026-11-04", "NO SE RESOLVIÓ ESE DÍA", "El reporte semanal no descarga: Error 504", "Se valida con la persona."),
    e(11, "2026-11-05", "RESUELTO", "Permiso de consulta para la mesa de entrada", "Se asignó el permiso."),
    e(12, "2026-11-06", "RESUELTO", "Reporte con tildes dañadas", ""),
    e(13, "2026-11-07", "RESUELTO", "Plantilla de oficio", "Se cambió la plantilla."),
  ];
  const found = similarCases("No puedo descargar el reporte mensual", 99, log);
  assert.deepEqual(found.map((x) => [x.ticketId, x.observacion]), [[10, "Se dividió la consulta por semanas."]]);
  assert.deepEqual(similarCases("No puedo descargar el reporte mensual", 10, log), [], "no se compara consigo mismo");
  assert.deepEqual(similarCases("Error 504 en reporte", 99, log).map((x) => x.ticketId), [10]);
  assert.deepEqual(similarCases("PERMISOS de consulta: mesa", 99, log).map((x) => x.ticketId), [11], "sin importar mayúsculas ni plurales");
  for (const nothing of ["Buenos días", "", "Radicado 2026-0457 duplicado", "Reporte"]) assert.deepEqual(similarCases(nothing, 99, log), [], nothing);
  assert.deepEqual(similarCases("Reporte mensual", 99, []), []);
  assert.ok(similarCases("Reporte semanal error 504", 99, Array.from({ length: 9 }, (_, i) => e(50 + i, "2026-11-0" + (i + 1), "RESUELTO", "Reporte semanal error 504", "Hecho"))).length === 3);
});

test("rebotes: cuenta los regresos, no los pasos entre grupos propios", () => {
  const s = (end?: Stay["end"]): Stay => ({ groupId: 21, from: at("2026-12-14"), to: end ? at("2026-12-15") : null, end });
  assert.equal(comebacks(undefined), 0);
  assert.equal(comebacks([s()]), 0);
  assert.equal(comebacks([s("devuelto"), s("movido"), s("resuelto"), s()]), 2);
  assert.deepEqual(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-28"].map((d) => isWorkday(Date.parse(at(d)))), [true, false, false, true]);
});
