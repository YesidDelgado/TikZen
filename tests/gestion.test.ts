import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { LogEntry, LogInput, Managed, Stay, Ticket } from "../shared/types.ts";
import { arrivedOn, daysOn, holidays, loggedDays, managedDays, managedOn, workdays } from "../shared/workdays.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const at = (day: string, hour = 9) => new Date(day + "T" + String(hour).padStart(2, "0") + ":00:00").getTime();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const change = (id: number, days: number, field_name: string, previous_value: unknown, value: unknown) => ({ id, author_id: 2, created_at: ago(days), events: [{ type: "Change", field_name, previous_value, value }] });
const group = (id: number, days: number, from: number, to: number) => change(id, days, "group_id", String(from), String(to));
const list = async (w: World) => (await w.api("GET", "/api/gestion")).body as Managed;
const refresh = async (w: World) => {
  await w.docum.sync.run();
  await w.docum.managed.idle();
  return list(w);
};

test("festivos de Colombia, con los que pasan al lunes y el nuevo de julio", () => {
  // Listas publicadas para 2026 y 2027.
  assert.deepEqual(holidays(2026), ["2026-01-01", "2026-01-12", "2026-03-23", "2026-04-02", "2026-04-03", "2026-05-01", "2026-05-18", "2026-06-08", "2026-06-15", "2026-06-29", "2026-07-13", "2026-07-20", "2026-08-07", "2026-08-17", "2026-10-12", "2026-11-02", "2026-11-16", "2026-12-08", "2026-12-25"]);
  assert.deepEqual(holidays(2027), ["2027-01-01", "2027-01-11", "2027-03-22", "2027-03-25", "2027-03-26", "2027-05-01", "2027-05-10", "2027-05-31", "2027-06-07", "2027-07-05", "2027-07-12", "2027-07-20", "2027-08-07", "2027-08-16", "2027-10-18", "2027-11-01", "2027-11-15", "2027-12-08", "2027-12-25"]);
  assert.equal(holidays(2025).some((d) => d === "2025-07-14"), false, "antes de 2026 no existía");
});

test("cuenta solo días hábiles, incluidos el de llegada y el de hoy", () => {
  assert.equal(workdays(at("2026-12-14"), at("2026-12-14", 17)), 1, "llegó hoy");
  assert.equal(workdays(at("2026-12-14", 23), at("2026-12-15", 0)), 2, "cuentan los días, no las horas");
  assert.equal(workdays(at("2026-12-18"), at("2026-12-21")), 2, "viernes y lunes");
  assert.equal(workdays(at("2026-12-19"), at("2026-12-20")), 0, "sábado y domingo");
  assert.equal(workdays(at("2026-12-24"), at("2026-12-28")), 2, "Navidad no cuenta");
  assert.equal(workdays(at("2026-12-30"), at("2027-01-04")), 3, "cambio de año");
  assert.equal(workdays(at("2026-12-15"), at("2026-12-14")), 0);
});

const iso = (day: string, hour = 9) => new Date(at(day, hour)).toISOString();
const stay = (from: string, to: string | null = null): Stay => ({ groupId: 21, from: iso(from), to: to && iso(to, 15) });

test("un ticket resuelto deja de contar y uno de otro grupo no muestra días", () => {
  const t = { id: 1, groupId: 21, status: "open", solvedAt: null, updatedAt: "" } as unknown as Ticket;
  const now = at("2026-12-18");
  assert.equal(managedDays(t, { 1: [stay("2026-12-14")] }, now), 5);
  assert.equal(managedDays(t, { 1: [stay("2026-12-01", "2026-12-03"), stay("2026-12-17")] }, now), 2, "solo cuenta desde la última llegada");
  assert.equal(managedDays({ ...t, status: "closed", solvedAt: iso("2026-12-18") }, { 1: [stay("2026-12-14", "2026-12-15")] }, now), 2, "cuenta hasta que se resolvió, no hasta que Zendesk lo cerró");
  assert.equal(managedDays({ ...t, groupId: 22 }, { 1: [stay("2026-12-14", "2026-12-15")] }, now), null);
  for (const all of [undefined, {}, { 1: null }, { 1: [] }] as (Managed | undefined)[]) assert.equal(managedDays(t, all, now), null);
});

test("cada registro de la bitácora dice en qué día de gestión iba el ticket ese día", () => {
  // Llegó el lunes 14, se devolvió el miércoles 16, volvió el viernes 18 y se resolvió el martes 22.
  const all: Managed = { 1: [stay("2026-12-14", "2026-12-16"), stay("2026-12-18", "2026-12-22")] };
  const on = (fechaGestion: string, estado: string) => loggedDays({ ticketId: 1, fechaGestion, estado } as LogEntry, all);
  assert.equal(on("2026-12-11", "EN CURSO"), null, "todavía no había llegado");
  assert.equal(on("2026-12-14", "NO SE RESOLVIÓ ESE DÍA"), 1);
  assert.equal(on("2026-12-15", "NO SE RESOLVIÓ ESE DÍA"), 2);
  assert.equal(on("2026-12-16", "DEVUELTO"), 3);
  assert.equal(on("2026-12-18", "NO SE RESOLVIÓ ESE DÍA"), 1, "volvió: empieza de cero");
  assert.equal(on("2026-12-21", "EN CURSO"), 2, "el fin de semana no cuenta");
  assert.equal(on("2026-12-22", "RESUELTO"), 3);
  assert.equal(on("2026-12-24", "RESUELTO – POR NOTIFICAR"), 3, "ya no sigue contando");
  // Se devuelve y vuelve el mismo día.
  const same: Stay[] = [{ groupId: 21, from: iso("2026-12-14"), to: iso("2026-12-16", 10) }, { groupId: 21, from: iso("2026-12-16", 14), to: null }];
  assert.equal(loggedDays({ ticketId: 1, fechaGestion: "2026-12-16", estado: "DEVUELTO" } as LogEntry, { 1: same }), 3);
  assert.equal(loggedDays({ ticketId: 1, fechaGestion: "2026-12-16", estado: "EN CURSO" } as LogEntry, { 1: same }), 1);
  assert.equal(daysOn(null, "2026-12-16"), null);
});

test("por día: qué tickets estaban en gestión y cuáles llegaron", () => {
  const stays = [stay("2026-12-14", "2026-12-16"), stay("2026-12-18")];
  assert.deepEqual(["2026-12-13", "2026-12-14", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-24"].map((d) => managedOn(stays, d)), [false, true, true, false, true, true]);
  assert.deepEqual(["2026-12-14", "2026-12-15", "2026-12-18"].map((d) => arrivedOn(stays, d)), [true, false, true]);
});

test("el conteo empieza de cero si el ticket sale del grupo y vuelve, o si se reabre", async () => {
  const w = await world();
  const z = w.zendesk;
  z.add({ id: 96001, subject: "Nunca salió", created_at: ago(12), updated_at: ago(1), changes: [change(1, 5, "assignee_id", "2", "1"), change(2, 4, "status", "open", "pending")] });
  z.add({ id: 96002, subject: "Salió y volvió", created_at: ago(20), updated_at: ago(1), changes: [group(3, 18, 22, 21), group(4, 10, 21, 22), group(5, 3, 22, 21), change(6, 1, "priority", "low", "high")] });
  z.add({ id: 96003, subject: "Resuelto y reabierto", created_at: ago(20), updated_at: ago(1), changes: [change(7, 9, "status", "open", "solved"), change(8, 2, "status", "solved", "open")] });
  z.add({ id: 96004, subject: "Pasó por otro grupo en un instante", created_at: ago(20), updated_at: ago(1), changes: [{ id: 9, author_id: -1, created_at: ago(6), events: [{ type: "Change", field_name: "group_id", previous_value: "21", value: "22" }, { type: "Change", field_name: "group_id", previous_value: "22", value: "21" }] }] });
  const since = await refresh(w);
  const near = (id: number, ...periods: [from: number, to: number | null][]) => {
    const stays = since[id]!;
    assert.equal(stays.length, periods.length, id + ": " + JSON.stringify(stays));
    periods.forEach(([from, to], i) => {
      assert.ok(Math.abs(Date.parse(stays[i].from) - Date.parse(ago(from))) < 60_000, id + ": " + JSON.stringify(stays));
      assert.ok(to === null ? stays[i].to === null : Math.abs(Date.parse(stays[i].to!) - Date.parse(ago(to))) < 60_000, id + ": " + JSON.stringify(stays));
    });
  };
  near(96001, [12, null]);
  near(96002, [18, 10], [3, null]);
  near(96003, [20, 9], [2, null]);
  near(96004, [20, null]); // una regla lo movió y lo devolvió en el mismo instante: no salió
  // Se devuelve hoy: ya no muestra días. Mañana regresa: empieza otra vez.
  const t = z.tickets.get(96001)!;
  t.changes.push(group(10, 0.5, 21, 22));
  z.change(96001, { group_id: 22 });
  const away = (await w.api("GET", "/api/tickets/96001")).body.ticket as Ticket;
  await w.docum.managed.idle();
  assert.equal(managedDays(away, await list(w)), null);
  t.changes.push(group(11, 0.01, 22, 21));
  z.change(96001, { group_id: 21 });
  const back = await refresh(w);
  assert.ok(Date.now() - Date.parse(back[96001]!.at(-1)!.from) < 3_600_000);
});

test("solo lee, no repite lecturas y un historial bloqueado no daña lo demás", async () => {
  const w = await world();
  const audits = () => w.zendesk.state.requests.filter((r) => r.includes("/audits")).length;
  const first = audits();
  assert.ok(first > 0);
  const before = [w.docum.db.tickets(), (await w.api("GET", "/api/avisos")).body];
  await refresh(w);
  assert.equal(audits(), first, "sin cambios no vuelve a leer");
  assert.deepEqual([w.docum.db.tickets(), (await w.api("GET", "/api/avisos")).body], before);
  w.zendesk.state.lockedAudits.push(96010);
  w.zendesk.add({ id: 96010, subject: "Historial bloqueado", updated_at: ago(0) });
  w.zendesk.add({ id: 96011, subject: "Normal", updated_at: ago(1) });
  const all = await refresh(w);
  assert.equal(all[96010], null);
  assert.equal(all[96011]!.length, 1);
  assert.equal((await w.api("GET", "/api/estado")).body.zendesk.state, "conectado");
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.ok(w.zendesk.state.requests.every((r) => r.startsWith("GET ")));
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.deepEqual(await list(w), {}, "sin cuenta no hay nada que mostrar");
});

test("la bitácora lee el historial aunque hoy el ticket esté en otro grupo, sin cambiar sus registros ni lo que se exporta", async () => {
  const w = await world();
  const z = w.zendesk;
  const local = (days: number) => new Date(ago(days)).toLocaleDateString("sv-SE");
  const entry = (ticketId: number, days: number, estado: string): LogInput => ({ ticketId, sprint: "1", fechaGestion: local(days), fechaInicio: local(days), fechaFin: local(days), responsable: "Persona Demo", requerimiento: "Prueba", area: "DATOS", observacion: "", estado });
  z.add({ id: 97001, subject: "Salió y volvió", created_at: ago(30), updated_at: ago(1), changes: [group(1, 20, 21, 22), group(2, 6, 22, 21)] });
  z.add({ id: 97002, subject: "Resuelto y cerrado solo", status: "closed", assignee_id: 2, created_at: ago(40), updated_at: ago(10), changes: [change(3, 30, "status", "open", "solved"), change(4, 10, "status", "solved", "closed")] });
  z.add({ id: 97003, subject: "Devuelto", group_id: 22, assignee_id: 2, created_at: ago(30), updated_at: ago(5), changes: [group(5, 25, 21, 22)] });
  z.add({ id: 97004, subject: "Nunca estuvo", group_id: 22, assignee_id: 2, created_at: ago(30), updated_at: ago(5) });
  const span = (from: number, to: number) => workdays(Date.parse(ago(from)), Date.parse(ago(to)));
  const cases: [id: number, days: number, estado: string, expected: number | null][] = [
    [97001, 30, "NO SE RESOLVIÓ ESE DÍA", span(30, 30)],
    [97001, 27, "NO SE RESOLVIÓ ESE DÍA", span(30, 27)],
    [97001, 20, "DEVUELTO", span(30, 20)],
    [97001, 6, "NO SE RESOLVIÓ ESE DÍA", span(6, 6)],
    [97001, 0, "EN CURSO", span(6, 0)],
    [97002, 30, "RESUELTO", span(40, 30)],
    [97002, 5, "RESUELTO", span(40, 30)],
    [97003, 25, "DEVUELTO", span(30, 25)],
    [97004, 10, "DEVUELTO", null],
    [99999, 10, "RESUELTO", null],
  ];
  for (const [id, days, estado] of cases) assert.equal((await w.api("POST", "/api/bitacora", entry(id, days, estado))).status, 200);
  const look = async () => [(await w.api("GET", "/api/bitacora")).body, (await w.api("GET", "/api/bitacora/exportar.csv")).body, w.docum.db.tickets(), (await w.api("GET", "/api/avisos")).body];
  const before = await look();
  assert.equal((await w.api("GET", "/api/bitacora/gestion")).body, true);
  await w.docum.managed.idle();
  const all = await list(w);
  const saved = before[0] as LogEntry[];
  for (const [id, days, estado, expected] of cases) assert.equal(loggedDays(saved.find((e) => e.ticketId === id && e.fechaGestion === local(days))!, all), expected, id + " " + estado + " hace " + days);
  assert.deepEqual(await look(), before);
  assert.ok(z.state.requests.every((r) => r.startsWith("GET ")));
  // Sin Zendesk, la bitácora sigue funcionando.
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.equal((await w.api("GET", "/api/bitacora/gestion")).body, false);
  assert.equal((await w.api("GET", "/api/bitacora")).body.length, cases.length);
});
