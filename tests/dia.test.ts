import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { DayClose, LogInput, Notice, Reminder } from "../shared/types.ts";
import { workdays } from "../shared/workdays.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const HOUR = 3_600_000;
const back = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const today = () => new Date().toLocaleDateString("sv-SE");
/** Hace un momento, para que sea hoy. */
const NOW = 0.001;
const entry = (p: Partial<LogInput>): LogInput => ({ ticketId: 1, sprint: "22", fechaGestion: today(), fechaInicio: today(), fechaFin: today(), responsable: "PERSONA DEMO", requerimiento: "ALGO", area: "DATOS", observacion: "SE REVISA.", estado: "EN CURSO", ...p });
const close = async (w: World) => {
  const r = await w.api("POST", "/api/bitacora/cierre", {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as DayClose;
};
const ids = (list: { entry: LogInput }[]) => list.map((d) => d.entry.ticketId).sort();
const notices = async (w: World, kind: string) => ((await w.api("GET", "/api/avisos")).body as Notice[]).filter((n) => n.kind === kind);
const remind = (w: World, id: number, at: string, note = "") => w.api("PUT", "/api/tickets/" + id + "/recordatorio", { at, note });
const reminders = async (w: World) => (await w.api("GET", "/api/recordatorios")).body as Reminder[];

test("cierre del día: lo que falta, lo que quedó en curso y lo que no se tocó", async () => {
  const w = await world();
  w.zendesk.comment(90095, 1, "Se revisa el filtro.");
  await w.docum.sync.run();
  await w.api("POST", "/api/bitacora", entry({ ticketId: 90081 }));
  await w.api("POST", "/api/bitacora", entry({ ticketId: 90088, estado: "EN ESPERA POR TERCERO" }));
  const asked = w.zendesk.state.requests.length;
  const r = await close(w);
  assert.deepEqual(ids(r.drafts), [90095], "comentado hoy y sin anotar");
  assert.deepEqual(ids(r.open), [90081], "en espera no se propone");
  assert.equal(r.open[0].entry.estado, "NO SE RESOLVIÓ ESE DÍA");
  assert.equal(r.open[0].replaces!.estado, "EN CURSO");
  assert.deepEqual(ids(r.idle), [90102, 90107, 90110]);
  assert.ok(r.idle.every((d) => d.entry.fechaGestion === today() && !d.replaces && r.states.includes(d.entry.estado)));
  assert.equal(r.done.length, 2);
  assert.ok(w.zendesk.state.requests.slice(asked).every((x) => x.startsWith("GET ")));
  assert.equal((await w.api("GET", "/api/bitacora")).body.length, 2, "mirar no guarda");

  // Se aprueba junto: uno nuevo y uno que cambia de estado.
  const done = await w.api("POST", "/api/bitacora/alimentar/guardar", { entries: [{ ...r.drafts[0].entry, estado: "EN CURSO" }], updates: [{ id: r.open[0].replaces!.id, entry: r.open[0].entry }] });
  assert.deepEqual(done.body, { saved: 1, updated: 1 });
  const again = await close(w);
  assert.deepEqual([ids(again.drafts), ids(again.open)], [[], [90095]]);
  assert.equal(w.zendesk.state.writes.length, 0);
});

test("cierre del día: un ticket resuelto no se propone como pendiente, y sin conexión no falla en silencio", async () => {
  const w = await world();
  w.zendesk.add({ id: 95001, subject: "Listo hoy", status: "solved", created_at: back(50), updated_at: back(NOW), changes: [{ id: 901, author_id: 1, created_at: back(NOW), events: [{ type: "Change", field_name: "status", previous_value: "open", value: "solved" }] }] }, [[1, "Quedó corregido.", NOW]]);
  await w.docum.sync.run();
  await w.docum.managed.idle();
  await w.api("POST", "/api/bitacora", entry({ ticketId: 95001 }));
  const r = await close(w);
  assert.deepEqual([ids(r.drafts), ids(r.open)], [[95001], []]);
  assert.ok(r.drafts[0].replaces && /RESUELTO/.test(r.drafts[0].entry.estado), "se actualiza el de hoy");
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.notEqual((await w.api("POST", "/api/bitacora/cierre", {})).status, 200);
});

test("recordatorio: uno por ticket, avisa una vez y se queda hasta atenderlo", async () => {
  const w = await world();
  const asked = w.zendesk.state.requests.length;
  const soon = Date.now() + HOUR;
  assert.equal((await remind(w, 90110, new Date(soon).toISOString(), "  Llamar  ")).status, 200);
  await remind(w, 90110, new Date(soon + HOUR).toISOString(), "Llamar a Ana");
  await remind(w, 90107, new Date(soon).toISOString());
  assert.deepEqual((await reminders(w)).map((r) => [r.ticketId, r.note, r.due]), [[90107, "", false], [90110, "Llamar a Ana", false]]);
  w.docum.reminders.check(soon - 1000);
  assert.equal((await notices(w, "recordatorio")).length, 0);
  w.docum.reminders.check(soon + 2 * HOUR);
  w.docum.reminders.check(soon + 3 * HOUR);
  const said = await notices(w, "recordatorio");
  assert.deepEqual(said.map((n) => [n.ticketId, n.body]).sort(), [[90107, "Radicado de salida aparece duplicado"], [90110, "Llamar a Ana"]]);
  assert.ok((await reminders(w)).every((r) => r.due));
  // Atenderlo lo quita y su aviso ya no cuenta como sin leer; ponerlo para después vuelve a avisar.
  await w.api("DELETE", "/api/tickets/90107/recordatorio");
  assert.ok((await notices(w, "recordatorio")).find((n) => n.ticketId === 90107)!.read);
  await remind(w, 90110, new Date(soon + 5 * HOUR).toISOString());
  w.docum.reminders.check(soon + 6 * HOUR);
  assert.equal((await notices(w, "recordatorio")).length, 3);
  assert.equal(w.zendesk.state.requests.length, asked, "no consulta ni cambia Zendesk");
});

test("recordatorio: se conserva al reiniciar y reconectar, y rechaza horas que no sirven", async () => {
  const w = await world();
  for (const at of ["ayer", "", back(1), new Date(Date.now() + 500 * 24 * HOUR).toISOString()]) assert.equal((await remind(w, 90110, at)).status, 400, at);
  assert.equal((await remind(w, 90110, new Date(Date.now() + HOUR).toISOString(), "x".repeat(301))).status, 400);
  await remind(w, 90110, new Date(Date.now() + HOUR).toISOString());
  await w.restart();
  assert.equal((await reminders(w)).length, 1);
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.deepEqual(await reminders(w), []);
  w.docum.reminders.check(Date.now() + 2 * HOUR);
  await w.api("POST", "/api/zendesk/pegar", { text: "_zendesk_session=" + w.zendesk.state.session });
  assert.deepEqual((await reminders(w)).map((r) => [r.ticketId, r.due]), [[90110, false]], "sin cuenta no se da por avisado");
});

test("aviso por días en gestión: una vez por llegada, muchos juntos en uno solo y se puede apagar", async () => {
  const w = await world();
  const settings = (await w.api("GET", "/api/estado")).body.settings;
  assert.equal(settings.managedDays, 3);
  // Los de prueba con más de tres días hábiles llegan a la vez: un solo aviso.
  const long = w.docum.db.tickets().filter((t) => !["solved", "closed"].includes(t.status) && t.assigneeId === 1 && workdays(Date.parse(w.docum.managed.list()[t.id]!.at(-1)!.from), Date.now()) >= 3);
  assert.ok(long.length > 3);
  const first = await notices(w, "gestion");
  assert.equal(first.length, 1);
  assert.match(first[0].title, new RegExp("^" + long.length + " tickets llevan 3 días hábiles"));
  await w.docum.sync.run();
  await w.docum.managed.idle();
  assert.equal((await notices(w, "gestion")).length, 1, "no se repite");

  w.zendesk.add({ id: 95002, subject: "Viejo", created_at: back(24 * 12), updated_at: back(1) });
  w.zendesk.add({ id: 95003, subject: "De otra persona", assignee_id: 2, created_at: back(24 * 12), updated_at: back(1) });
  w.zendesk.add({ id: 95004, subject: "De hoy", created_at: back(NOW), updated_at: back(NOW) });
  await w.docum.sync.run();
  await w.docum.managed.idle();
  w.docum.overdue.check();
  const next = await notices(w, "gestion");
  assert.deepEqual(next.slice(0, -1).map((n) => n.ticketId), [95002]);

  assert.equal((await w.api("PUT", "/api/ajustes", { ...settings, managedDays: 0 })).status, 200);
  w.zendesk.add({ id: 95005, subject: "Otro viejo", created_at: back(24 * 12), updated_at: back(1) });
  await w.docum.sync.run();
  await w.docum.managed.idle();
  w.docum.overdue.check();
  assert.equal((await notices(w, "gestion")).length, 2, "con 0 no avisa");
  for (const bad of [-1, 91, 1.5]) assert.equal((await w.api("PUT", "/api/ajustes", { ...settings, managedDays: bad })).status, 400);
  const { managedDays: _m, ...old } = settings;
  assert.equal((await w.api("PUT", "/api/ajustes", old)).status, 200, "una ventana abierta con la versión anterior sigue sirviendo");
  assert.equal(w.zendesk.state.writes.length, 0);
});
