import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { TicketScope } from "../shared/types.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const see = async (w: World, ver: string) => (await w.api("GET", "/api/tickets/alcance?ver=" + ver)).body as TicketScope;
const ids = (r: TicketScope) => r.list.map((t) => t.id);

test("ver los tickets de mis grupos no cambia los que sigo, ni avisa, ni toca Zendesk", async () => {
  const w = await world();
  w.zendesk.add({ id: 95001, subject: "De otra persona", assignee_id: 2, created_at: ago(5), updated_at: ago(5) });
  w.zendesk.add({ id: 95002, subject: "Sin responsable", assignee_id: null as unknown as number, created_at: ago(4), updated_at: ago(4) });
  w.zendesk.add({ id: 95003, subject: "De otro grupo", assignee_id: 2, group_id: 22, created_at: ago(3), updated_at: ago(3) });
  const before = [w.docum.db.tickets(), (await w.api("GET", "/api/avisos")).body, (await w.api("GET", "/api/estado")).body.settings];
  const r = await see(w, "grupos");
  assert.ok(ids(r).includes(95001) && ids(r).includes(95002) && ids(r).includes(90110) && !ids(r).includes(95003));
  assert.equal(r.list.find((t) => t.id === 95001)!.assignee, "Otra Agente");
  assert.equal(r.list.find((t) => t.id === 95002)!.assigneeId, null);
  assert.deepEqual([r.truncated, r.noGroups], [false, false]);
  assert.deepEqual([w.docum.db.tickets(), (await w.api("GET", "/api/avisos")).body, (await w.api("GET", "/api/estado")).body.settings], before);
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.ok(!w.zendesk.state.requests.some((x) => x.startsWith("PUT")));
});

test("siguiendo una vista también se pueden ver los míos", async () => {
  const w = await world();
  const s = (await w.api("GET", "/api/estado")).body.settings;
  await w.api("PUT", "/api/ajustes", { ...s, scope: "vista", viewId: 42 });
  await w.docum.sync.run();
  await w.docum.sync.run();
  const mine = await see(w, "mios");
  assert.ok(ids(mine).includes(90110) && mine.list.every((t) => t.assigneeId === 1));
  assert.deepEqual(w.docum.db.tickets().map((t) => t.id), [90102]);
});

test("sin grupos, sin cuenta de agente o sin conexión hay una respuesta clara", async () => {
  const w = await world();
  assert.equal((await w.api("GET", "/api/tickets/alcance?ver=todos")).status, 400);
  w.zendesk.state.groups = [];
  assert.deepEqual(await see(w, "grupos"), { list: [], truncated: false, noGroups: true });
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.equal((await w.api("GET", "/api/tickets/alcance?ver=grupos")).status, 409);
});
