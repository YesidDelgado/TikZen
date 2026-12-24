import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { suggestState } from "../server/feed.ts";
import type { FeedResult, LogEntry, LogInput, Managed, Proposal, Stay, Ticket, TicketLog } from "../shared/types.ts";
import { managedOn, returnedOn, solvedThatDay } from "../shared/workdays.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const HOUR = 3_600_000;
const back = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const day = (days: number) => new Date(Date.now() - days * 24 * HOUR).toLocaleDateString("sv-SE");
/** Hace un momento, para que sea hoy. */
const NOW = 0.001;
let audit = 100;
const change = (hours: number, events: [field: string, before: unknown, after: unknown][], author = 1) => ({ id: ++audit, author_id: author, created_at: back(hours), events: events.map(([field_name, previous_value, value]) => ({ type: "Change", field_name, previous_value, value })) });
const leave = (hours: number, author = 1, holder: string | null = "1") => change(hours, [["group_id", "21", "22"], ["assignee_id", holder, null]], author);
const entry = (p: Partial<LogInput>): LogInput => ({ ticketId: 1, sprint: "22", fechaGestion: day(1), fechaInicio: day(1), fechaFin: "", responsable: "PERSONA DEMO", requerimiento: "ALGO", area: "DATOS", observacion: "SE REVISA.", estado: "NO SE RESOLVIÓ ESE DÍA", ...p });
const refresh = async (w: World) => {
  await w.docum.sync.run();
  await w.docum.managed.idle();
};
const returned = async (w: World) => ((await w.api("GET", "/api/tickets/devueltos")).body as Ticket[]).map((t) => t.id).sort();
const stays = async (w: World, id: number) => ((await w.api("GET", "/api/gestion")).body as Managed)[id] ?? [];
const book = async (w: World) => (await w.api("GET", "/api/bitacora")).body as LogEntry[];
const save = async (w: World, p: Partial<LogInput>) => assert.equal((await w.api("POST", "/api/bitacora", entry(p))).status, 200);
const forTicket = async (w: World, id: number) => {
  const r = await w.api("GET", "/api/bitacora/ticket/" + id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as TicketLog;
};
const find = async (w: World, since = day(7)) => {
  const r = await w.api("POST", "/api/bitacora/alimentar/buscar", { since });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as FeedResult;
};
const onlyReads = (w: World) => {
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.ok(w.zendesk.state.requests.every((r) => r.startsWith("GET ")));
};

test("cómo terminó cada período: resuelto, devuelto o pasado a otro grupo propio", async () => {
  const w = await world();
  w.zendesk.state.groups = [21, 23];
  await w.restart(); // los grupos se leen de nuevo
  const z = w.zendesk;
  z.add({ id: 95001, subject: "Devuelto", assignee_id: null, group_id: 22, created_at: back(50), updated_at: back(5), changes: [leave(5)] });
  z.add({ id: 95002, subject: "A otro grupo mío, conmigo", group_id: 23, created_at: back(50), updated_at: back(5), changes: [change(5, [["group_id", "21", "23"]])] });
  z.add({ id: 95003, subject: "A otro grupo mío, para otra persona", group_id: 23, assignee_id: 3, created_at: back(50), updated_at: back(5), changes: [change(5, [["group_id", "21", "23"], ["assignee_id", "1", "3"]])] });
  z.add({ id: 95004, subject: "Resuelto", status: "solved", created_at: back(50), updated_at: back(5), changes: [change(5, [["status", "open", "solved"]])] });
  z.add({ id: 95005, subject: "Devuelto por otra persona, nunca fue mío", assignee_id: null, group_id: 22, created_at: back(50), updated_at: back(5), changes: [leave(5, 2, "2")] });
  for (const id of [95001, 95002, 95003, 95004, 95005]) await w.api("GET", "/api/tickets/" + id);
  await w.docum.managed.idle();
  const ends = async (id: number) => (await stays(w, id)).map((s) => [s.end, s.next, s.mine]);
  assert.deepEqual(await ends(95001), [["devuelto", 22, true]]);
  assert.deepEqual((await ends(95002))[0], ["movido", 23, true]);
  assert.equal((await stays(w, 95002)).at(-1)!.to, null);
  assert.deepEqual((await ends(95003))[0], ["devuelto", 23, true]);
  assert.deepEqual(await ends(95004), [["resuelto", 21, true]]);
  assert.deepEqual(await ends(95005), [["devuelto", 22, false]]);
  onlyReads(w);
});

test("por día: devueltos y resueltos", () => {
  const at = (d: string, h = 10) => new Date(d + "T" + h + ":00:00").toISOString();
  const s: Stay[] = [{ groupId: 21, from: at("2026-12-14"), to: at("2026-12-16"), end: "devuelto" }, { groupId: 21, from: at("2026-12-16", 15), to: at("2026-12-18"), end: "resuelto" }];
  assert.deepEqual(["2026-12-15", "2026-12-16", "2026-12-18"].map((d) => returnedOn(s, d)), [false, true, false]);
  assert.deepEqual(["2026-12-16", "2026-12-18"].map((d) => solvedThatDay(s, d)), [false, true]);
  assert.equal(solvedThatDay([...s, { groupId: 21, from: at("2026-12-21"), to: null }], "2026-12-18"), false, "se volvió a abrir");
  assert.equal(solvedThatDay([], "2026-12-18"), false);
});

test("un ticket que se devuelve sigue contando ese día en el tablero, aunque ya no se siga", async () => {
  const w = await world();
  assert.deepEqual(await returned(w), []);
  // Se devuelve desde Zendesk, sin escribir nada.
  const t = w.zendesk.tickets.get(90110)!;
  t.changes.push(leave(NOW));
  w.zendesk.change(90110, { group_id: 22, assignee_id: null });
  await refresh(w);
  assert.ok(!w.docum.db.ticket(90110), "ya no está entre los que se siguen");
  assert.deepEqual(await returned(w), [90110]);
  const s = await stays(w, 90110);
  assert.ok(returnedOn(s, day(0)) && managedOn(s, day(0)) && !solvedThatDay(s, day(0)));
  onlyReads(w);
  // Vuelve: sale de la lista de devueltos, pero ese día sí se devolvió.
  t.changes.push(change(NOW / 2, [["group_id", "22", "21"], ["assignee_id", null, "1"]], 2));
  w.zendesk.change(90110, { group_id: 21, assignee_id: 1 });
  await refresh(w);
  assert.deepEqual(await returned(w), []);
  assert.ok(returnedOn(await stays(w, 90110), day(0)));
  assert.equal((await stays(w, 90110)).at(-1)!.to, null);
});

test("devolver desde TikZen se ve al aprobar, sin esperar la revisión", async () => {
  const w = await world();
  const p = (await w.api("POST", "/api/propuestas", { ticketId: 90110, changes: { assign: { groupId: 22, userId: null } } })).body as Proposal;
  assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash })).body.status, "aplicada");
  await w.docum.managed.idle();
  assert.ok(returnedOn(await stays(w, 90110), day(0)));
  assert.equal(w.zendesk.state.writes.length, 1);
  await refresh(w);
  assert.deepEqual(await returned(w), [90110]);
  assert.equal((await forTicket(w, 90110)).entry.estado, "DEVUELTO – EN CURSO");
});

test("encuentra los devueltos mientras TikZen estaba cerrado: por comentario o por la bitácora", async () => {
  const w = await world();
  const z = w.zendesk;
  z.add({ id: 95011, subject: "Con nota", assignee_id: 2, group_id: 22, created_at: back(60), updated_at: back(NOW), changes: [leave(NOW)] }, [[1, "No es de este grupo.", NOW, false]]);
  z.add({ id: 95012, subject: "Sin nota, en la bitácora", assignee_id: 2, group_id: 22, created_at: back(60), updated_at: back(NOW), changes: [leave(NOW)] });
  z.add({ id: 95013, subject: "De otra persona", assignee_id: 2, group_id: 22, created_at: back(60), updated_at: back(NOW), changes: [leave(NOW, 2, "2")] }, [[1, "Solo opiné.", 40, false]]);
  await save(w, { ticketId: 95012 });
  assert.equal((await w.api("POST", "/api/sincronizar")).status, 200);
  await w.docum.managed.idle();
  assert.deepEqual(await returned(w), [95011, 95012]);
  // Si se siguen los grupos completos, cuentan todos los del grupo.
  const settings = (await w.api("GET", "/api/estado")).body.settings;
  await w.api("PUT", "/api/ajustes", { ...settings, scope: "grupos" });
  await refresh(w);
  assert.deepEqual(await returned(w), [95011, 95012, 95013]);
  onlyReads(w);
});

test("pasa a un grupo sin acceso: cuenta como devuelto; borrado, no", async () => {
  const w = await world();
  w.zendesk.state.hidden.push(90110);
  w.zendesk.tickets.delete(90107);
  await refresh(w);
  assert.ok(!w.docum.db.ticket(90110) && !w.docum.db.ticket(90107));
  assert.deepEqual(await returned(w), [90110]);
  const s = await stays(w, 90110);
  assert.deepEqual([s.length, s[0].end, s[0].mine], [1, "devuelto", true]);
  await refresh(w);
  assert.deepEqual(await stays(w, 90110), s, "no se vuelve a cerrar");
});

test("lo guardado por la versión anterior se completa solo, y al desconectar no quedan copias", async () => {
  const w = await world();
  w.zendesk.add({ id: 95021, subject: "Devuelto antes", assignee_id: 2, group_id: 22, created_at: back(60), updated_at: back(30), changes: [leave(30)] }, [[1, "Va para Soporte.", 30, false]]);
  await w.api("POST", "/api/sincronizar");
  await w.docum.managed.idle();
  const { sql } = w.docum.db;
  const { key } = sql.prepare("SELECT key FROM settings WHERE key LIKE 'tickets.gestion:%'").get() as { key: string };
  type Old = Record<string, { stays: Stay[] | null; updatedAt: string; ticket?: Ticket }>;
  const saved = w.docum.db.getSetting<Old>(key)!;
  for (const e of Object.values(saved)) {
    delete e.ticket;
    e.stays = e.stays && e.stays.map(({ groupId, from, to }) => ({ groupId, from, to }));
  }
  w.docum.db.setSetting(key, saved);
  assert.deepEqual(await returned(w), []);
  await w.restart();
  await refresh(w);
  assert.deepEqual(await returned(w), [95021]);
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.ok(!JSON.stringify(sql ? w.docum.db.getSetting(key) : "").includes("Devuelto antes"));
});

test("registrar desde un ticket devuelto llena todos los campos", async () => {
  const w = await world();
  w.zendesk.add({ id: 95031, subject: "Permiso de consulta", assignee_id: null, group_id: 22, created_at: back(24 * 4), updated_at: back(48), changes: [leave(48)] }, [[1, "Los permisos los da Soporte.", 48, false]]);
  await save(w, { ticketId: 7, fechaGestion: day(5), sprint: "21" });
  const r = await forTicket(w, 95031);
  assert.deepEqual(r.entry, { ticketId: 95031, sprint: "21", fechaGestion: day(2), fechaInicio: day(4), fechaFin: day(2), responsable: "PERSONA DEMO", requerimiento: "PERMISO DE CONSULTA", area: "DATOS", observacion: "LOS PERMISOS LOS DA SOPORTE.", estado: "DEVUELTO – EN CURSO" });
  assert.deepEqual([r.replaces, r.last], [null, null]);
  assert.equal((await book(w)).length, 1, "mirar no guarda nada");
  onlyReads(w);
  assert.equal((await w.api("GET", "/api/bitacora/ticket/99999999")).status >= 400, true);
});

test("sin nota propia dice a qué grupo se devolvió o que se resolvió", async () => {
  const w = await world();
  w.zendesk.add({ id: 95032, subject: "Sin nota", assignee_id: null, group_id: 22, created_at: back(48), updated_at: back(NOW), changes: [leave(NOW)] });
  w.zendesk.add({ id: 95033, subject: "Resuelto sin nota", status: "solved", created_at: back(48), updated_at: back(NOW), changes: [change(NOW, [["status", "open", "solved"]])] });
  const a = (await forTicket(w, 95032)).entry;
  assert.deepEqual([a.observacion, a.fechaGestion, a.fechaFin], ["Se devolvió a Soporte.", day(0), day(0)]);
  const b = (await forTicket(w, 95033)).entry;
  assert.deepEqual([b.observacion, b.estado, b.fechaFin, b.fechaInicio], ["Se resolvió el ticket.", "RESUELTO – POR NOTIFICAR", day(0), day(2)]);
});

test("si ya está en la bitácora ese día, se actualiza ese registro y no se crea otro", async () => {
  const w = await world();
  w.zendesk.add({ id: 95041, subject: "Devuelto hoy", assignee_id: null, group_id: 22, created_at: back(48), updated_at: back(NOW), changes: [leave(NOW)] });
  await save(w, { ticketId: 95041, fechaGestion: day(0), fechaInicio: day(2), requerimiento: "LO QUE ESCRIBÍ", observacion: "SE REVISÓ EL CASO", estado: "EN CURSO" });
  const r = await forTicket(w, 95041);
  const [old] = await book(w);
  assert.deepEqual(r.replaces, old);
  assert.deepEqual(r.entry, { ...entry({}), ticketId: 95041, fechaGestion: day(0), fechaInicio: day(2), fechaFin: day(0), requerimiento: "LO QUE ESCRIBÍ", observacion: "SE REVISÓ EL CASO. SE DEVOLVIÓ A SOPORTE.", estado: "DEVUELTO – EN CURSO" });
  // Aunque se intente, no entra otro del mismo día.
  const again = await w.api("POST", "/api/bitacora", r.entry);
  assert.equal(again.status, 409);
  assert.match(again.body.error, /ya tiene un registro del \d\d\/\d\d\/\d{4}/);
  assert.equal((await w.api("PUT", "/api/bitacora/" + old.id, r.entry)).status, 200);
  assert.equal((await book(w)).length, 1);
  // Repetirlo no agrega nada más.
  const twice = await forTicket(w, 95041);
  assert.deepEqual(twice.entry, r.entry);
});

test("registrado otro día: hereda sus datos, avisa y deja actualizar el anterior", async () => {
  const w = await world();
  w.zendesk.add({ id: 95042, subject: "Resuelto hoy", status: "solved", created_at: back(72), updated_at: back(NOW) }, [[1, "Se corrigió.", NOW]]);
  await save(w, { ticketId: 95042, fechaGestion: day(1), fechaInicio: day(3), requerimiento: "LO MÍO" });
  const r = await forTicket(w, 95042);
  assert.equal(r.replaces, null);
  assert.deepEqual([r.entry.fechaGestion, r.entry.fechaInicio, r.entry.requerimiento, r.entry.observacion, r.entry.estado], [day(0), day(3), "LO MÍO", "SE CORRIGIÓ.", "RESUELTO – POR NOTIFICAR"]);
  assert.equal(r.last!.entry.fechaGestion, day(1));
  assert.deepEqual([r.last!.value.fechaGestion, r.last!.value.estado, r.last!.value.fechaFin, r.last!.value.observacion], [day(1), "RESUELTO – POR NOTIFICAR", day(0), "SE REVISA. SE CORRIGIÓ."]);
  // Si se registró después de resolverlo, ese es el que vale.
  w.zendesk.add({ id: 95043, subject: "Resuelto hace días", status: "solved", created_at: back(24 * 6), updated_at: back(24 * 3) }, [[1, "Listo.", 24 * 3]]);
  await save(w, { ticketId: 95043, fechaGestion: day(2), estado: "RESUELTO – POR NOTIFICAR", fechaInicio: day(6), fechaFin: day(3) });
  const s = await forTicket(w, 95043);
  assert.equal(s.replaces!.fechaGestion, day(2));
  assert.deepEqual(s.entry, entry({ ticketId: 95043, fechaGestion: day(2), estado: "RESUELTO – POR NOTIFICAR", fechaInicio: day(6), fechaFin: day(3) }), "ya estaba al día");
});

test("un ticket en curso, uno que volvió, uno en espera y uno sin historial", async () => {
  const w = await world();
  const open = (await forTicket(w, 90110)).entry;
  assert.deepEqual([open.estado, open.fechaGestion, open.fechaFin], ["EN CURSO", day(0), ""]);
  w.zendesk.add({ id: 95051, subject: "Volvió", created_at: back(24 * 9), updated_at: back(24), changes: [leave(24 * 5), change(24, [["group_id", "22", "21"], ["assignee_id", null, "1"]], 2)] });
  await save(w, { ticketId: 95051, fechaGestion: day(5), fechaInicio: day(9), estado: "DEVUELTO" });
  const r = (await forTicket(w, 95051)).entry;
  assert.deepEqual([r.estado, r.fechaInicio, r.fechaFin], ["EN CURSO", day(1), ""], "empieza de nuevo");
  assert.equal((await forTicket(w, 90088)).entry.estado, "EN ESPERA POR TERCERO");
  w.zendesk.add({ id: 95052, subject: "Historial bloqueado", status: "closed", created_at: back(24 * 5), updated_at: back(24 * 2) });
  w.zendesk.state.lockedAudits.push(95052);
  const b = (await forTicket(w, 95052)).entry;
  assert.deepEqual([b.estado, b.fechaGestion], ["RESUELTO – POR NOTIFICAR", day(2)]);
  onlyReads(w);
});

test("sin repetir ticket y día: ni al crear ni al mover un registro", async () => {
  const w = await world({ connect: false });
  await save(w, { ticketId: 5, fechaGestion: day(1) });
  await save(w, { ticketId: 5, fechaGestion: day(2) });
  assert.equal((await w.api("POST", "/api/bitacora", entry({ ticketId: 5 }))).status, 409);
  const [a] = await book(w);
  const { id, ...rest } = a;
  assert.equal((await w.api("PUT", "/api/bitacora/" + id, { ...rest, fechaGestion: day(2) })).status, 409);
  assert.equal((await w.api("PUT", "/api/bitacora/" + id, { ...rest, observacion: "OTRA" })).status, 200);
  assert.equal((await book(w)).length, 2);
});

test("Alimentar base propone la devolución sin nota y pone al día el registro que quedó atrás", async () => {
  const w = await world();
  const z = w.zendesk;
  z.add({ id: 95061, subject: "Devuelto sin nota", assignee_id: null, group_id: 22, created_at: back(60), updated_at: back(NOW), changes: [leave(NOW)] });
  z.add({ id: 95062, subject: "Resuelto tras registrarlo", status: "solved", created_at: back(60), updated_at: back(NOW) }, [[1, "Quedó listo.", NOW]]);
  z.add({ id: 95063, subject: "Ya al día", status: "solved", created_at: back(60), updated_at: back(NOW) }, [[1, "Quedó listo.", NOW]]);
  await save(w, { ticketId: 95061 });
  await save(w, { ticketId: 95062, fechaGestion: day(0), estado: "EN CURSO", observacion: "EN REVISIÓN" });
  await save(w, { ticketId: 95063, fechaGestion: day(0), estado: "RESUELTO", observacion: "QUEDÓ LISTO." });
  await w.api("POST", "/api/sincronizar");
  await w.docum.managed.idle();
  const r = await find(w);
  const by = (id: number) => r.drafts.filter((d) => d.entry.ticketId === id);
  assert.equal(by(95061).length, 1);
  assert.deepEqual([by(95061)[0].entry.estado, by(95061)[0].entry.observacion, by(95061)[0].replaces], ["DEVUELTO – EN CURSO", "SE DEVOLVIÓ A SOPORTE.", null]);
  const [late] = by(95062);
  assert.deepEqual([late.replaces!.estado, late.entry.estado, late.entry.observacion], ["EN CURSO", "RESUELTO", "EN REVISIÓN. QUEDÓ LISTO."]);
  assert.equal(by(95063).length, 0);
  assert.ok(r.drafts.every((d) => !d.entry.estado || r.states.includes(d.entry.estado)), "todo estado sugerido se puede elegir");
  const before = (await book(w)).length;
  const picked = [by(95061)[0], late];
  const body = { entries: picked.filter((d) => !d.replaces).map((d) => d.entry), updates: picked.flatMap((d) => (d.replaces ? [{ id: d.replaces.id, entry: d.entry }] : [])) };
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/guardar", { ...body, updates: [{ id: 9999, entry: late.entry }] })).status, 409);
  assert.equal((await book(w)).length, before, "todo o nada");
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/guardar", { entries: [] })).status, 400);
  assert.deepEqual((await w.api("POST", "/api/bitacora/alimentar/guardar", body)).body, { saved: 1, updated: 1 });
  assert.equal((await book(w)).length, before + 1);
  assert.ok(!(await find(w)).drafts.some((d) => [95061, 95062, 95063].includes(d.entry.ticketId)), "no lo vuelve a proponer");
  onlyReads(w);
});

test("una propuesta de bitácora actualiza el registro del día en vez de repetirlo", async () => {
  const w = await world();
  await save(w, { ticketId: 90110, fechaGestion: day(0), estado: "EN CURSO", area: "OTRA ÁREA" });
  const wanted = entry({ ticketId: 90110, fechaGestion: day(0), requerimiento: "", observacion: "SE RESOLVIÓ.", estado: "RESUELTO", sprint: "99", area: "X" });
  const p = w.docum.proposals.proposeLog({ entry: wanted, source: "mcp" });
  assert.equal(p.title, "Actualizar el registro de la bitácora");
  assert.deepEqual(p.preview.find((l) => l.label === "Estado"), { label: "Estado", before: "EN CURSO", after: "RESUELTO" });
  const other = w.docum.proposals.proposeLog({ entry: { ...wanted, estado: "DEVUELTO" }, source: "mcp" });
  assert.equal((await w.docum.proposals.approve(p.id, p.hash)).status, "aplicada");
  const all = await book(w);
  assert.deepEqual([all.length, all[0].estado, all[0].area, all[0].requerimiento, all[0].sprint], [1, "RESUELTO", "OTRA ÁREA", "ALGO", "22"]);
  assert.equal((await w.docum.proposals.approve(other.id, other.hash)).status, "fallida", "la bitácora ya cambió");
  assert.throws(() => w.docum.proposals.proposeLog({ entry: wanted, source: "mcp" }), /ya tiene ese registro/);
  // Dos propuestas nuevas del mismo día: solo entra una.
  const first = w.docum.proposals.proposeLog({ entry: { ...wanted, ticketId: 90107 }, source: "mcp" });
  const second = w.docum.proposals.proposeLog({ entry: { ...wanted, ticketId: 90107 }, source: "mcp" });
  assert.equal((await w.docum.proposals.approve(first.id, first.hash)).status, "aplicada");
  assert.equal((await w.docum.proposals.approve(second.id, second.hash)).status, "fallida");
  assert.equal((await book(w)).length, 2);
});

test("el estado se sugiere con las palabras de la bitácora", () => {
  const ask = (states: string[], outcome: "resuelto" | "devuelto" | null, category = "open", isToday = true, upper = true) => suggestState({ label: "Abierto", category }, outcome, isToday, { states, upper, log: states.map((estado, i) => ({ ...entry({ estado }), id: i })) });
  assert.equal(ask(["EN CURSO – DEVUELTO", "DEVUELTO"], "devuelto"), "DEVUELTO");
  assert.equal(ask(["EN CURSO"], "devuelto"), "DEVUELTO – EN CURSO");
  assert.equal(ask(["En curso"], "devuelto", "open", true, false), "Devuelto – en curso");
  assert.equal(ask(["NO SE RESOLVIÓ ESE DÍA", "RESUELTO"], "resuelto", "solved"), "RESUELTO");
  assert.equal(ask(["NO SE RESOLVIÓ ESE DÍA", "EN CURSO"], null, "open", false), "NO SE RESOLVIÓ ESE DÍA");
  assert.equal(ask(["EN CURSO"], null, "open", false), "");
  assert.equal(ask([], null), "");
});
