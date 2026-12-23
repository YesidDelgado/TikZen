import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { Proposal } from "../shared/types.ts";
import { describeTools } from "../server/ai/tools.ts";
import { cleanup, world, type World } from "./helpers.ts";

let w: World;
beforeEach(async () => {
  w = await world();
});
afterEach(cleanup);
const propose = async (ticketId: number, changes: object): Promise<Proposal> => {
  const r = await w.api("POST", "/api/propuestas", { ticketId, changes });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const approve = (p: Proposal) => w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash });

test("carga los tickets propios con nombres, SLA y tablero", async () => {
  const { body } = await w.api("GET", "/api/tickets");
  assert.equal(body.length, 7);
  const t = body.find((x: { id: number }) => x.id === 90110);
  assert.equal(t.requester, "Ana Prueba");
  assert.equal(t.group, "Datos");
  assert.ok(t.slaAt);
  const d = (await w.api("GET", "/api/tablero")).body;
  assert.equal(d.active, 6);
  assert.equal(d.slaBreached, 1);
  assert.equal(d.slaAtRisk, 1);
  assert.equal(d.solved7d, 1);
  assert.equal(d.attention[0].ticket.id, 90107);
});

test("proponer no escribe; aprobar aplica exactamente lo mostrado", async () => {
  const p = await propose(90110, { comment: { body: "Ya lo reviso.", public: true }, status: "pending", addTags: ["Error 504"] });
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.deepEqual(p.preview.map((l) => l.label), ["Respuesta pública", "Estado", "Agregar etiquetas"]);
  const r = await approve(p);
  assert.equal(r.body.status, "aplicada", JSON.stringify(r.body));
  assert.equal(w.zendesk.state.writes.length, 1);
  const { body } = w.zendesk.state.writes[0];
  assert.deepEqual(body.comment, { body: "Ya lo reviso.", public: true });
  assert.equal(body.status, "pending");
  assert.deepEqual(body.tags, ["reportes", "error_504"]);
  assert.equal(body.safe_update, true);
  // El propio cambio no genera avisos en la siguiente revisión.
  const n = w.docum.notices.list().length;
  await w.docum.sync.run();
  assert.equal(w.docum.notices.list().length, n);
  assert.equal(w.docum.db.ticket(90110)?.status, "pending");
});

test("no se aprueba dos veces, ni con otra huella, ni tras rechazar", async () => {
  const p = await propose(90110, { status: "open" });
  assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: "0".repeat(64) })).status, 409);
  const both = await Promise.all([approve(p), approve(p)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(w.zendesk.state.writes.length, 1);
  const q = await propose(90107, { status: "pending" });
  assert.equal((await w.api("POST", "/api/propuestas/" + q.id + "/rechazar", {})).body.status, "rechazada");
  assert.equal((await approve(q)).status, 409);
  assert.equal(w.zendesk.state.writes.length, 1);
});

test("si el ticket cambió, vuelve a pedir aprobación con la vista actualizada", async () => {
  const p = await propose(90107, { status: "solved" });
  w.zendesk.comment(90107, 12, "Apareció otra copia.");
  const r = await approve(p);
  assert.equal(r.body.status, "pendiente");
  assert.match(r.body.result, /cambió/);
  assert.notEqual(r.body.hash, p.hash);
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.equal((await approve(p)).status, 409, "la huella vieja ya no sirve");
  assert.equal((await approve(r.body)).body.status, "aplicada");
});

test("corte después de aplicar: queda por verificar, no se repite y la verificación lo encuentra", async () => {
  const p = await propose(90107, { comment: { body: "Quedó  corregido.", public: true } });
  w.zendesk.state.nextWrite = "cortar-despues";
  const r = await approve(p);
  assert.equal(r.body.status, "incierta");
  assert.equal((await approve(p)).status, 409);
  const v = await w.api("POST", "/api/propuestas/" + p.id + "/verificar", {});
  assert.equal(v.body.status, "aplicada");
  assert.equal(w.zendesk.state.writes.length, 1);
});

test("corte antes de aplicar: la verificación la devuelve a pendiente", async () => {
  const p = await propose(90107, { comment: { body: "Listo.", public: false } });
  w.zendesk.state.nextWrite = "cortar-antes";
  assert.equal((await approve(p)).body.status, "incierta");
  const v = (await w.api("POST", "/api/propuestas/" + p.id + "/verificar", {})).body;
  assert.equal(v.status, "pendiente");
  assert.equal((await approve(v)).body.status, "aplicada");
  assert.equal(w.zendesk.state.writes.length, 1);
});

test("muestra el campo obligatorio que Zendesk exige", async () => {
  const p = await propose(90107, { status: "solved" });
  w.zendesk.state.nextWrite = "422";
  const r = await approve(p);
  assert.equal(r.body.status, "fallida");
  assert.match(r.body.result, /Módulo: es obligatorio/);
});

test("editar antes de aprobar rehace la huella", async () => {
  const p = await propose(90110, { comment: { body: "Borrador", public: true } });
  const e = (await w.api("PUT", "/api/propuestas/" + p.id, { body: "Texto final", public: false })).body;
  assert.equal(e.preview[0].label, "Nota interna");
  assert.equal((await approve(p)).status, 409);
  await approve(e);
  assert.deepEqual(w.zendesk.state.writes[0].body.comment, { body: "Texto final", public: false });
});

test("si se cierra a mitad de una escritura, al volver queda por verificar", async () => {
  const p = await propose(90110, { status: "open" });
  w.docum.db.sql.prepare("UPDATE proposals SET status='aplicando' WHERE id=?").run(p.id);
  await w.restart();
  assert.equal((await w.api("GET", "/api/propuestas/" + p.id)).body.status, "incierta");
  assert.equal(w.docum.connection.status().user?.name, "Persona Demo", "la sesión sobrevive al reinicio");
});

test("avisa novedades una sola vez", async () => {
  const start = w.docum.notices.list().length;
  w.zendesk.add({ id: 90200, subject: "Caso nuevo", updated_at: new Date().toISOString() });
  w.zendesk.comment(90102, 13, "Ya tengo la aprobación.");
  w.zendesk.change(90088, { status: "open" });
  w.zendesk.comment(90081, 1, "Nota mía desde Zendesk.");
  w.zendesk.change(90095, { assignee_id: 2 });
  await w.docum.sync.run();
  const titles = w.docum.notices.list().slice(0, w.docum.notices.list().length - start).map((n) => n.title).sort();
  assert.deepEqual(titles, ["#90088 pasó a Abierto", "#90095 ya no está asignado a ti", "Marta Ficticia respondió en #90102", "Nuevo ticket #90200"]);
  const n = w.docum.notices.list().length;
  await w.docum.sync.run();
  assert.equal(w.docum.notices.list().length, n);
  assert.equal(w.docum.db.ticket(90095), null);
});

test("el aviso de aprobación queda leído al decidir", async () => {
  const w = await world();
  const p = await w.docum.proposals.proposeTicket({ ticketId: 90107, changes: { addTags: ["revisar"] }, source: "mcp" });
  const mine = () => w.docum.notices.list().find((n) => n.kind === "aprobacion");
  assert.equal(mine()?.read, false);
  w.docum.proposals.reject(p.id);
  assert.equal(mine()?.read, true);
});

test("sesión vencida: avisa una vez, no borra nada y se recupera al reconectar", async () => {
  w.zendesk.state.session = "otra";
  await w.docum.sync.run();
  await w.docum.sync.run();
  assert.equal(w.docum.connection.status().state, "vencida");
  assert.equal(w.docum.notices.list().filter((n) => n.kind === "sesion").length, 1);
  assert.equal(w.docum.db.tickets().length, 7);
  assert.equal((await w.api("POST", "/api/zendesk/pegar", { text: "_zendesk_session=mala" })).status, 502);
  assert.equal(w.docum.connection.status().state, "vencida", "una sesión mala no reemplaza la guardada");
  assert.equal((await w.api("POST", "/api/zendesk/pegar", { text: "_zendesk_session=otra" })).body.state, "conectado");
});

test("guarda la cookie renovada por Zendesk", async () => {
  w.zendesk.state.rotate = true;
  await w.docum.sync.run();
  await w.docum.sync.run();
  assert.equal(w.docum.connection.status().state, "conectado");
  await w.restart();
  await w.docum.sync.run();
  assert.equal(w.docum.connection.status().state, "conectado");
});

test("un solicitante solo puede responder públicamente", async () => {
  w.zendesk.state.role = "end-user";
  await w.api("POST", "/api/zendesk/pegar", { text: "_zendesk_session=" + w.zendesk.state.session });
  assert.equal((await w.api("POST", "/api/propuestas", { ticketId: 90110, changes: { status: "solved" } })).status, 400);
  const p = await propose(90110, { comment: { body: "Gracias.", public: true } });
  assert.equal((await approve(p)).body.status, "aplicada");
});

test("también se conecta con token OAuth y por vista", async () => {
  assert.equal((await w.api("POST", "/api/zendesk/token", { token: "token-oauth-demo" })).body.method, "oauth");
  const s = (await w.api("GET", "/api/estado")).body.settings;
  assert.equal((await w.api("PUT", "/api/ajustes", { ...s, scope: "vista" })).status, 400);
  await w.api("PUT", "/api/ajustes", { ...s, scope: "vista", viewId: 42 });
  await w.docum.sync.run();
  await w.docum.sync.run();
  assert.deepEqual(w.docum.db.tickets().map((t) => t.id), [90102]);
});

test("desconectar borra sesión y tickets; en disco nunca queda la sesión en claro", async () => {
  const secret = w.zendesk.state.session;
  const disk = () => readdirSync(w.config.dataDir).filter((f) => f.startsWith("docum.db")).map((f) => readFileSync(path.join(w.config.dataDir, f), "latin1")).join("");
  assert.ok(!disk().includes(secret));
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.equal(w.docum.connection.status().state, "sin-conectar");
  assert.equal(w.docum.db.tickets().length, 0);
  assert.equal((await w.api("GET", "/api/tickets/90110")).status, 409);
});

describe("bitácora", () => {
  const row = { ticketId: 90110, sprint: "22", fechaGestion: "2026-12-22", fechaInicio: "2026-12-21", fechaFin: "2026-12-22", responsable: "Persona", requerimiento: "=1+1", area: "DATOS", observacion: 'Con "comillas"; y punto', estado: "RESUELTO – POR NOTIFICAR" };
  test("registra, valida y exporta para Excel sin fórmulas activas", async () => {
    assert.equal((await w.api("POST", "/api/bitacora", row)).status, 200);
    assert.equal((await w.api("POST", "/api/bitacora", { ...row, fechaInicio: "2026-12-30" })).status, 400);
    assert.equal((await w.api("POST", "/api/bitacora", { ...row, fechaGestion: "22/12/2026" })).status, 400);
    const csv = (await w.api("GET", "/api/bitacora/exportar.csv?sprint=22")).body as string;
    assert.equal(csv.charCodeAt(0), 0xfeff);
    assert.match(csv, /Sprint;Fecha gestión;Fecha Inicio;Fecha Fin;Responsable;Requerimiento;AREA;# Ticket;Observación;Estado/);
    assert.ok(csv.includes("'=1+1") && csv.includes('"Con ""comillas""; y punto"'));
    await w.api("POST", "/api/bitacora", { ...row, ticketId: 90107, estado: "DEVUELTO", fechaGestion: "2026-12-23" });
    const rows = async (q: string) => ((await w.api("GET", "/api/bitacora/exportar.csv?" + q)).body as string).trim().split("\r\n").length - 1;
    assert.deepEqual([await rows(""), await rows("estado=Devuelto"), await rows("to=2026-12-22"), await rows("sprint=22&text=90107"), await rows("sprint=21")], [2, 1, 1, 1, 0], "exporta lo mismo que se ve filtrado");
  });
});

describe("seguridad local", () => {
  const host = "127.0.0.1:4860";
  const hit = (o: { method?: "GET" | "POST"; url: string; headers?: Record<string, string> }) => w.docum.app.inject({ method: "GET", ...o, headers: { host, ...o.headers } });
  test("exige la llave, el origen y el nombre de host correctos", async () => {
    const cookie = "docum_llave=" + w.docum.key;
    assert.equal((await hit({ url: "/api/estado" })).statusCode, 401);
    assert.equal((await hit({ url: "/api/estado", headers: { cookie: "docum_llave=mala" } })).statusCode, 401);
    assert.equal((await hit({ url: "/api/estado", headers: { cookie } })).statusCode, 200);
    assert.equal((await hit({ url: "/api/estado", headers: { cookie, host: "malo.com:4860" } })).statusCode, 403);
    assert.equal((await hit({ method: "POST", url: "/api/avisos/leidos", headers: { cookie } })).statusCode, 403);
    assert.equal((await hit({ method: "POST", url: "/api/avisos/leidos", headers: { cookie, "x-docum": "1", origin: "http://malo.com" } })).statusCode, 403);
  });
  test("MCP consulta y propone, pero no aprueba ni entra a la interfaz", async () => {
    const authorization = "Bearer " + w.docum.mcpToken;
    const list = describeTools();
    assert.ok(list.length >= 8 && !list.some((t) => /aprobar/.test(t.name)));
    assert.equal((await hit({ method: "POST", url: "/api/mcp/herramientas/resumen_tablero", headers: { authorization } })).statusCode, 200);
    assert.equal((await hit({ method: "POST", url: "/api/mcp/herramientas/aprobar", headers: { authorization } })).statusCode, 404);
    assert.equal((await hit({ url: "/api/propuestas", headers: { authorization } })).statusCode, 401);
    assert.equal((await hit({ method: "POST", url: "/api/mcp/herramientas/resumen_tablero" })).statusCode, 401);
    assert.equal((await hit({ method: "POST", url: "/api/control/apagar", headers: { authorization } })).statusCode, 401);
  });
});
