/** Estados propios de Zendesk, comentarios largos y cálculos del tablero. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { boardMetrics, median } from "../shared/metrics.ts";
import { statusesFor, type Proposal, type StatusOption, type Ticket } from "../shared/types.ts";
import { cleanup, world } from "./helpers.ts";

afterEach(cleanup);

test("lee los estados de la cuenta y solo ofrece los del formulario", async () => {
  const w = await world();
  const { statuses } = (await w.api("GET", "/api/estado")).body.zendesk;
  assert.deepEqual(statuses.map((s: { label: string }) => s.label), ["Nuevo", "Abierto", "En curso", "Bloqueado", "Espera por cliente", "En espera", "En aprobación", "Resuelto", "Resuelto por notificar"]);
  assert.deepEqual(statusesFor({ formId: 601 }, statuses).map((s) => s.label), ["Abierto", "En curso", "Espera por cliente", "En espera", "En aprobación", "Resuelto", "Resuelto por notificar"]);
  assert.deepEqual(statusesFor({ formId: 602 }, statuses).map((s) => s.label), ["Abierto", "Espera por cliente", "En espera", "Resuelto"], "un formulario sin estados propios ofrece los predeterminados");
  assert.ok(statusesFor({ formId: 601, customStatusId: 510 }, statuses).some((s) => s.label === "Bloqueado"), "el estado actual siempre se ve");
  assert.equal(statusesFor({ formId: 601 }, statuses.map((s: object) => ({ ...s, forms: [] }))).length, 8, "si la cuenta no liga estados a formularios, salen todos");
});

test("con solo dos estados ligados al formulario no se esconden los generales", () => {
  const s = (id: number, label: string, category: StatusOption["category"], isDefault: boolean, forms: number[] = []): StatusOption => ({ id, label, category, isDefault, forms });
  const all = [s(1, "Nuevo", "new", true), s(2, "En Curso", "open", true), s(3, "En revisión", "open", false), s(4, "Espera por Cliente", "pending", true), s(5, "En Aprobación", "pending", false, [7, 8]), s(6, "Resuelto", "solved", true), s(9, "Resuelto por Notificar", "solved", false, [7])];
  assert.deepEqual(statusesFor({ formId: 7 }, all).map((x) => x.label), ["En Curso", "Espera por Cliente", "En Aprobación", "Resuelto", "Resuelto por Notificar"]);
});

for (const [label, id, category] of [["En curso", 503, "open"], ["Espera por cliente", 504, "pending"], ["En aprobación", 506, "hold"], ["Resuelto", 507, "solved"], ["Resuelto por notificar", 508, "solved"]] as const) {
  test("aplica el estado “" + label + "” solo tras aprobar", async () => {
    const w = await world();
    const p = (await w.api("POST", "/api/propuestas", { ticketId: 90110, changes: { customStatusId: id } })).body as Proposal;
    assert.deepEqual(p.preview, [{ label: "Estado", before: "Nuevo", after: label }]);
    assert.equal(w.zendesk.state.writes.length, 0);
    const r = await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash });
    assert.equal(r.body.status, "aplicada", JSON.stringify(r.body));
    const { body } = w.zendesk.state.writes[0];
    assert.ok(body.custom_status_id === id || body.status === category, "con un solo estado en la categoría basta la categoría");
    assert.equal(w.zendesk.state.writes[0].body.comment, undefined, "cambiar el estado no escribe comentarios");
    const t = w.docum.db.ticket(90110)!;
    assert.deepEqual([t.statusLabel, t.status], [label, category]);
  });
}

test("rechaza un estado que el formulario no ofrece, retirado o repetido", async () => {
  const w = await world();
  for (const id of [510, 509, 999]) assert.equal((await w.api("POST", "/api/propuestas", { ticketId: 90110, changes: { customStatusId: id } })).status, 400);
  assert.equal((await w.api("POST", "/api/propuestas", { ticketId: 90110, changes: { status: "hold", customStatusId: 510 } })).status, 400);
  assert.equal((await w.api("POST", "/api/propuestas", { ticketId: 90107, changes: { customStatusId: 502 } })).status, 400, "ya está así");
});

test("un corte al cambiar de estado propio se verifica leyendo", async () => {
  const w = await world();
  const p = (await w.api("POST", "/api/propuestas", { ticketId: 90107, changes: { customStatusId: 503 } })).body as Proposal;
  w.zendesk.state.nextWrite = "cortar-antes";
  assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash })).body.status, "incierta");
  assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/verificar", {})).body.status, "pendiente", "sigue abierto, pero no en curso");
});

test("avisa el cambio con el nombre propio, aunque la categoría sea la misma", async () => {
  const w = await world();
  w.zendesk.change(90107, { custom_status_id: 503 });
  await w.docum.sync.run();
  assert.equal(w.docum.notices.list()[0].title, "#90107 pasó a En curso");
});

test("la IA propone por nombre y, si se equivoca, recibe los disponibles", async () => {
  const w = await world();
  const p = await w.docum.proposals.proposeNamed({ ticketId: 90107, changes: {}, estado: "en aprobacion", source: "asistente" });
  assert.equal(p.preview[0].after, "En aprobación");
  await assert.rejects(w.docum.proposals.proposeNamed({ ticketId: 90107, changes: {}, estado: "Archivado", source: "asistente" }), /Resuelto por notificar/);
});

test("una cuenta sin estados propios sigue funcionando con los de siempre", async () => {
  const w = await world({ connect: false });
  w.zendesk.state.customStatuses = false;
  await w.api("POST", "/api/zendesk/pegar", { text: "_zendesk_session=" + w.zendesk.state.session });
  await w.docum.sync.run();
  assert.deepEqual(w.docum.connection.statuses(), []);
  const p = (await w.api("POST", "/api/propuestas", { ticketId: 90110, changes: { status: "hold" } })).body as Proposal;
  assert.equal(p.preview[0].after, "En espera");
  assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash })).body.status, "aplicada");
  assert.equal(w.zendesk.state.writes[0].body.status, "hold");
});

test("trae públicas e internas aunque haya más de cien comentarios", async () => {
  const w = await world();
  for (let i = 0; i < 230; i++) w.zendesk.comment(90110, 2, "Nota " + i, false);
  const d = (await w.api("GET", "/api/tickets/90110")).body;
  assert.equal(d.comments.length, 231);
  assert.equal(d.truncated, false);
  assert.equal(d.comments.filter((c: { public: boolean }) => c.public).length, 1, "la pública más antigua también llega");
});

test("tablero: cuenta por día, compara períodos y usa medianas", () => {
  const now = new Date(2026, 11, 23, 15).getTime();
  const at = (days: number, h = 0) => new Date(now - days * 86_400_000 - h * 3_600_000).toISOString();
  const t = (o: Partial<Ticket>) => ({ status: "open", createdAt: at(0), updatedAt: at(0), solvedAt: null, firstReplyMin: null, ...o }) as Ticket;
  const m = boardMetrics(
    [
      t({ firstReplyMin: 10 }),
      t({ createdAt: at(2), firstReplyMin: 30 }),
      t({ createdAt: at(3), status: "solved", solvedAt: at(1), firstReplyMin: 90 }),
      t({ createdAt: at(9), status: "closed", solvedAt: at(8), updatedAt: at(1) }),
      t({ createdAt: at(40) }),
    ],
    7,
    now,
  );
  assert.equal(m.series.length, 7);
  assert.deepEqual(m.series.at(-1), { day: "2026-12-23", created: 1, solved: 0 });
  assert.deepEqual([m.created, m.createdBefore, m.solved, m.solvedBefore], [3, 1, 1, 1]);
  assert.equal(m.firstReply, 30);
  assert.equal(m.resolution, 2 * 1440);
  assert.equal(median([]), null);
  assert.equal(median([1, 3]), 2);
});
