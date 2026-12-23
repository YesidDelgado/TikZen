import assert from "node:assert/strict";
import { test } from "node:test";
import { countBy, filterLog, logStats, logTone, NO_FILTER } from "../shared/logstats.ts";
import type { LogEntry } from "../shared/types.ts";

let id = 0;
const entry = (ticketId: number, fechaGestion: string, estado: string, more: Partial<LogEntry> = {}): LogEntry => ({ id: ++id, ticketId, fechaGestion, estado, sprint: "22", fechaInicio: "", fechaFin: "", responsable: "Ana", requerimiento: "", area: "DATOS", observacion: "", ...more });

test("agrupa los estados de texto libre sin confundir “no se resolvió” con resuelto", () => {
  const cases = { "RESUELTO – POR NOTIFICAR": "resuelto", "NO SE RESOLVIÓ ESE DÍA": "pendiente", "NO SE RESOLVIO ESE DIA": "pendiente", "No resuelto ese día": "pendiente", "Resuelto – Por notificar": "resuelto", "En espera por tercero": "espera", "DEVUELTO – EN CURSO": "devuelto", "EN CURSO – DEVUELTO": "devuelto", "EN CURSO": "curso", "EN ESPERA POR TERCERO": "espera" };
  for (const [estado, tone] of Object.entries(cases)) assert.equal(logTone(estado), tone, estado);
});

test("cuenta tickets por su último registro, aunque el filtro muestre otro", () => {
  const all = [
    entry(1, "2026-12-01", "EN CURSO"),
    entry(1, "2026-12-03", "RESUELTO", { fechaInicio: "2026-12-01", fechaFin: "2026-12-03" }),
    entry(2, "2026-12-03", "RESUELTO", { fechaInicio: "2026-12-03", fechaFin: "2026-12-03" }),
    entry(2, "2026-12-03", "DEVUELTO – EN CURSO"),
    entry(3, "2026-12-07", "RESUELTO", { fechaInicio: "2026-12-09", fechaFin: "2026-12-07" }),
  ];
  const s = logStats(all, all);
  assert.deepEqual([s.entries, s.tickets, s.solved, s.open, s.returned, s.days], [5, 3, 2, 1, 1, 2]);
  assert.deepEqual(s.series.map((d) => d.day), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"], "sin fines de semana vacíos");
  assert.deepEqual([s.series[2].created, s.series[2].solved], [3, 2]);
  assert.equal(logStats(filterLog(all, { ...NO_FILTER, estado: "EN CURSO" }), all).solved, 1);
  assert.deepEqual(logStats([], all).series, []);
});

test("un estado escrito de varias formas es una sola opción y encuentra todos sus registros", () => {
  const all = [entry(1, "2026-12-01", "En curso"), entry(2, "2026-12-02", "En curso"), entry(3, "2026-12-03", "EN CURSO "), entry(4, "2026-12-04", "Resuelto – Por notificar"), entry(5, "2026-12-04", "")];
  const ids = (f: object) => filterLog(all, { ...NO_FILTER, ...f }).map((e) => e.ticketId);
  assert.deepEqual(countBy(all, all, "estado"), [["En curso", 3], ["Resuelto – Por notificar", 1]]);
  assert.deepEqual(ids({ estado: "En curso" }), [1, 2, 3]);
  assert.deepEqual(ids({ text: "resuelto - por notificar" }), [4], "el guion corto del teclado también sirve");
  assert.deepEqual(ids({ text: "sprint 22 03/12/2026" }), [3]);
});

test("filtra por texto sin tildes, sprint y fechas; los períodos largos van por semana", () => {
  const all = [entry(10178994, "2026-09-01", "EN CURSO", { observacion: "Validación médica", sprint: "15" }), entry(2, "2026-12-23", "EN CURSO")];
  const ids = (f: object) => filterLog(all, { ...NO_FILTER, ...f }).map((e) => e.ticketId);
  assert.deepEqual(ids({ text: "validacion MEDICA" }), [10178994]);
  assert.deepEqual(ids({ text: "#10178994" }), [10178994]);
  assert.deepEqual(ids({ sprint: "22" }), [2]);
  assert.deepEqual(ids({ from: "2026-12-01", to: "2026-12-23" }), [2]);
  const s = logStats(all, all);
  assert.equal(s.weekly, true);
  assert.equal(s.series[0].day, "2026-08-31");
  assert.equal(s.series.reduce((n, d) => n + d.created, 0), 2);
});
