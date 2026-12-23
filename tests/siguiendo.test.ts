import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { TicketScope } from "../shared/types.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const mark = (w: World, id: number, seguir = true) => w.api("PUT", "/api/tickets/" + id + "/seguir", { seguir });
const see = async (w: World) => (await w.api("GET", "/api/tickets/siguiendo/lista")).body as TicketScope;
const ids = (r: TicketScope) => r.list.map((t) => t.id).sort();

test("seguir un ticket lo muestra en Siguiendo sin tocar Zendesk, los avisos ni los demás tickets", async () => {
  const w = await world();
  w.zendesk.add({ id: 95001, subject: "De otro grupo", assignee_id: 2, group_id: 22, created_at: ago(5), updated_at: ago(5) });
  assert.deepEqual(await see(w), { list: [], truncated: false, noGroups: false, missing: [] });
  const before = [w.docum.db.tickets(), (await w.api("GET", "/api/avisos")).body, (await w.api("GET", "/api/estado")).body.settings];
  const asked = w.zendesk.state.requests.length;
  assert.deepEqual((await mark(w, 90110)).body, [90110]);
  assert.deepEqual((await mark(w, 95001)).body, [95001, 90110]);
  assert.deepEqual((await mark(w, 95001)).body, [95001, 90110], "repetirlo no duplica");
  assert.equal(w.zendesk.state.requests.length, asked, "marcar no consulta a Zendesk");
  const r = await see(w);
  assert.deepEqual([ids(r), r.missing], [[90110, 95001], []]);
  assert.equal(r.list.find((t) => t.id === 95001)!.assignee, "Otra Agente");
  await w.docum.sync.run();
  assert.deepEqual([w.docum.db.tickets(), (await w.api("GET", "/api/avisos")).body, (await w.api("GET", "/api/estado")).body.settings], before);
  assert.deepEqual((await mark(w, 95001, false)).body, [90110]);
  assert.deepEqual(ids(await see(w)), [90110]);
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.ok(!w.zendesk.state.requests.some((x) => !x.startsWith("GET")));
});

test("el ticket sigue en la lista aunque pase a otra persona, y la marca dura al reiniciar y reconectar", async () => {
  const w = await world();
  await mark(w, 90110);
  const p = (await w.api("POST", "/api/propuestas", { ticketId: 90110, changes: { assign: { groupId: 23, userId: null } } })).body;
  await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash });
  await w.docum.sync.run();
  assert.equal(w.docum.db.ticket(90110), null);
  assert.equal((await see(w)).list[0].group, "N2 - Mesa");
  await w.restart();
  assert.deepEqual((await w.api("GET", "/api/tickets/siguiendo")).body, [90110]);
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.deepEqual((await w.api("GET", "/api/tickets/siguiendo")).body, []);
  assert.equal((await w.api("GET", "/api/tickets/siguiendo/lista")).status, 409);
  assert.equal((await mark(w, 90107)).status, 409);
  await w.api("POST", "/api/zendesk/pegar", { text: "_zendesk_session=" + w.zendesk.state.session });
  assert.deepEqual((await w.api("GET", "/api/tickets/siguiendo")).body, [90110]);
});

test("avisa de los que Zendesk ya no muestra, pone un límite y rechaza datos inválidos", async () => {
  const w = await world();
  await mark(w, 99999);
  await mark(w, 90107);
  const r = await see(w);
  assert.deepEqual([ids(r), r.missing], [[90107], [99999]]);
  assert.equal((await w.api("PUT", "/api/tickets/abc/seguir", { seguir: true })).status, 400);
  assert.equal((await w.api("PUT", "/api/tickets/90107/seguir", {})).status, 400);
  for (let i = 0; i < 198; i++) await mark(w, 1000 + i);
  assert.match((await mark(w, 5000)).body.error, /Ya sigues 200/);
  const asked = w.zendesk.state.requests.length;
  await see(w);
  assert.equal(w.zendesk.state.requests.length - asked, 2, "de a 100 por consulta");
});
