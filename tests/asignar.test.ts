import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Proposal, TicketChanges } from "../shared/types.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const propose = (w: World, changes: TicketChanges, ticketId = 90110) => w.api("POST", "/api/propuestas", { ticketId, changes });
const approve = (w: World, p: Proposal) => w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash });

test("muestra los grupos y sus agentes, y los recuerda sin pedirlos cada vez", async () => {
  const w = await world();
  assert.deepEqual((await w.api("GET", "/api/zendesk/grupos")).body.map((g: { name: string }) => g.name), ["Datos", "Desarrollo", "N2 - Mesa", "Soporte"]);
  assert.deepEqual((await w.api("GET", "/api/zendesk/grupos/23/agentes")).body, [{ id: 3, name: "Nora Segundo Nivel" }]);
  w.zendesk.state.sideUsers = false;
  assert.deepEqual((await w.api("GET", "/api/zendesk/grupos/24/agentes")).body, [{ id: 4, name: "Diego Desarrollo" }], "busca los nombres si no vienen");
  const before = w.zendesk.state.requests.length;
  await w.api("GET", "/api/zendesk/grupos");
  await w.api("GET", "/api/zendesk/grupos/23/agentes");
  assert.equal(w.zendesk.state.requests.length, before);
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.equal((await w.api("GET", "/api/zendesk/grupos")).status, 409);
});

test("devolver a N2 con nota y estado: muestra todo antes y solo escribe al aprobar", async () => {
  const w = await world();
  const p = (await propose(w, { assign: { groupId: 23, userId: null }, comment: { body: "Falta la evidencia.", public: false }, customStatusId: 503 })).body as Proposal;
  assert.deepEqual(p.preview, [
    { label: "Nota interna", before: null, after: "Falta la evidencia." },
    { label: "Estado", before: "Nuevo", after: "En curso" },
    { label: "Grupo", before: "Datos", after: "N2 - Mesa" },
    { label: "Asignado", before: "Persona Demo", after: "Nadie: queda para que lo tome el grupo" },
  ]);
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.equal((await approve(w, p)).body.status, "aplicada");
  const { body } = w.zendesk.state.writes[0];
  assert.deepEqual([w.zendesk.state.writes.length, body.group_id, body.assignee_id, body.custom_status_id, (body.comment as { public: boolean }).public], [1, 23, null, 503, false]);
  const t = w.docum.db.ticket(90110)!;
  assert.deepEqual([t.group, t.groupId, t.assignee, t.assigneeId], ["N2 - Mesa", 23, null, null]);
  await w.docum.sync.run();
  assert.equal(w.docum.db.ticket(90110), null, "ya no es de la persona: deja de seguirse");
  assert.ok(!w.docum.notices.list().some((n) => /ya no está asignado|Nuevo ticket #90110/.test(n.title)), "no avisa de lo que hizo la propia persona");
});

test("asigna a una persona de desarrollo y, dentro del mismo grupo, a otra", async () => {
  const w = await world();
  const p = (await propose(w, { assign: { groupId: 24, userId: 4 } })).body as Proposal;
  assert.equal(p.title, "Asignar a Desarrollo");
  assert.equal((await approve(w, p)).body.status, "aplicada");
  assert.deepEqual([w.docum.db.ticket(90110)!.group, w.docum.db.ticket(90110)!.assignee], ["Desarrollo", "Diego Desarrollo"]);
  const same = (await propose(w, { assign: { groupId: 21, userId: 2 } }, 90107)).body as Proposal;
  assert.deepEqual(same.preview, [{ label: "Asignado", before: "Persona Demo", after: "Otra Agente" }]);
});

test("la prioridad no se puede cambiar por ninguna vía", async () => {
  const w = await world();
  assert.equal((await propose(w, { priority: "urgent" } as TicketChanges)).status, 400);
  const p = (await propose(w, { priority: "urgent", customStatusId: 503 } as TicketChanges)).body as Proposal;
  assert.deepEqual(p.preview.map((l) => l.label), ["Estado"]);
  await approve(w, p);
  assert.ok(!("priority" in w.zendesk.state.writes[0].body));
});

test("rechaza grupos y personas que no corresponden, sin escribir", async () => {
  const w = await world();
  assert.match((await propose(w, { assign: { groupId: 99, userId: null } })).body.error, /grupo no existe/);
  assert.match((await propose(w, { assign: { groupId: 24, userId: 3 } })).body.error, /no está en el grupo Desarrollo/);
  assert.equal((await propose(w, { assign: { groupId: 21, userId: 1 } })).status, 400, "ya está así");
  w.zendesk.state.role = "end-user";
  await w.api("POST", "/api/zendesk/pegar", { text: "_zendesk_session=" + w.zendesk.state.session });
  assert.match((await propose(w, { assign: { groupId: 24, userId: null } })).body.error, /solicitante/);
  assert.equal(w.zendesk.state.writes.length, 0);
});

test("un corte al asignar se verifica leyendo, sin repetir el envío", async () => {
  const w = await world();
  for (const [cut, status] of [["cortar-antes", "pendiente"], ["cortar-despues", "aplicada"]] as const) {
    const p = (await propose(w, { assign: { groupId: 23, userId: 3 } })).body as Proposal;
    w.zendesk.state.nextWrite = cut;
    assert.equal((await approve(w, p)).body.status, "incierta");
    assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/verificar", {})).body.status, status);
  }
  assert.equal(w.zendesk.state.writes.length, 1);
});
