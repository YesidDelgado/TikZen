import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { FAKE_CLIENT } from "../scripts/demo/fake-google.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const settled = async (w: World) => {
  for (let i = 0; i < 100 && w.docum.drive.status().login.running; i++) await new Promise((r) => setTimeout(r, 20));
  return w.docum.drive.status();
};
async function connected() {
  const w = await world();
  assert.equal((await w.api("PUT", "/api/drive/cliente", { json: JSON.stringify({ installed: { client_id: FAKE_CLIENT.id, client_secret: FAKE_CLIENT.secret } }) })).status, 200);
  assert.equal((await w.api("POST", "/api/drive/conectar")).status, 200);
  assert.equal((await settled(w)).state, "conectado", JSON.stringify(w.docum.drive.status()));
  return w;
}
const row = { ticketId: 90110, sprint: "22", fechaGestion: "2026-12-22", fechaInicio: "", fechaFin: "", responsable: "Persona", requerimiento: "Reporte, mensual", area: "DATOS", observacion: "=1+1", estado: "EN CURSO" };

test("conecta con PKCE, busca, lee y no deja claves en claro ni en la interfaz", async () => {
  const w = await connected();
  assert.equal(w.docum.drive.status().account?.email, "persona@example.com");
  assert.equal((await w.api("GET", "/api/drive/archivos")).body.length, 3);
  assert.deepEqual((await w.api("GET", "/api/drive/archivos?q=504")).body.map((f: { name: string }) => f.name), ["Guía de reportes de radicados"]);
  assert.equal((await w.api("GET", "/api/drive/archivos?q=" + encodeURIComponent("l'a\\"))).status, 200);
  assert.match((await w.docum.drive.readText("doc-guia-01")).text, /Error 504/);
  await assert.rejects(w.docum.drive.readText("pdf-manual-01"), /no se puede leer/);
  await assert.rejects(w.docum.drive.readText("../about"), /no es válido/);
  const disk = readdirSync(w.config.dataDir).filter((f) => f.startsWith("docum.db")).map((f) => readFileSync(path.join(w.config.dataDir, f), "latin1")).join("");
  const seen = JSON.stringify((await w.api("GET", "/api/estado")).body);
  for (const secret of [FAKE_CLIENT.secret, w.google.state.access, w.google.state.refresh]) assert.ok(!disk.includes(secret) && !seen.includes(secret));
});

test("guarda la bitácora solo al pedirlo y luego actualiza la misma hoja", async () => {
  const w = await connected();
  assert.equal((await w.api("POST", "/api/drive/bitacora", {})).status, 400, "vacía no se guarda");
  await w.api("POST", "/api/bitacora", row);
  assert.equal(w.google.state.uploads.length, 0);
  const a = (await w.api("POST", "/api/drive/bitacora", { sprint: "22" })).body;
  assert.equal(a.created, true);
  assert.ok(w.google.state.uploads[0].body.includes('"Reporte, mensual"') && w.google.state.uploads[0].body.includes("'=1+1"));
  const b = (await w.api("POST", "/api/drive/bitacora", { sprint: "22" })).body;
  assert.deepEqual([b.created, b.file.id], [false, a.file.id]);
  w.google.files.get(a.file.id)!.trashed = true;
  assert.equal((await w.api("POST", "/api/drive/bitacora", { sprint: "22" })).body.created, true, "si está en la papelera crea otra");
});

test("renueva el acceso, avisa si el permiso venció y retira el permiso al desconectar", async () => {
  const w = await connected();
  w.google.state.access = "otro";
  assert.equal((await w.api("GET", "/api/drive/archivos")).status, 200);
  assert.equal(w.google.state.refreshes, 1);
  const refresh = w.google.state.refresh;
  w.google.state.access = "otro";
  w.google.state.refresh = "otro";
  assert.equal((await w.api("GET", "/api/drive/archivos")).status, 502);
  assert.equal(w.docum.drive.status().state, "vencida");
  assert.equal(w.docum.notices.list().filter((n) => n.title.includes("Drive")).length, 1);
  await w.api("POST", "/api/drive/desconectar");
  assert.deepEqual(w.google.state.revoked, [refresh]);
  assert.equal(w.docum.drive.status().state, "sin-conectar");
  assert.equal((await w.api("GET", "/api/drive/archivos")).status, 409);
});

test("sin permiso completo no se conecta, y una respuesta ajena se ignora", async () => {
  const w = await world();
  assert.equal((await w.api("POST", "/api/drive/conectar")).status, 409, "falta el cliente");
  assert.equal((await w.api("PUT", "/api/drive/cliente", { json: JSON.stringify({ web: {} }) })).status, 400);
  assert.equal((await w.api("PUT", "/api/drive/cliente", { id: "malo", secret: FAKE_CLIENT.secret })).status, 400);
  await w.api("PUT", "/api/drive/cliente", FAKE_CLIENT);
  w.google.state.deny = true;
  await w.api("POST", "/api/drive/conectar");
  assert.match((await settled(w)).login.message ?? "", /no dio permiso/);
  w.google.state.deny = false;
  w.google.state.partial = true;
  await w.api("POST", "/api/drive/conectar");
  assert.match((await settled(w)).login.message ?? "", /Faltó marcar/);
  assert.equal(w.docum.drive.status().state, "sin-conectar");

  w.google.endpoints.auth += "-no-responde";
  const { url } = (await w.api("POST", "/api/drive/conectar")).body;
  const back = new URL(url).searchParams.get("redirect_uri");
  assert.equal((await fetch(back + "/?state=falso&code=codigo-demo")).status, 404);
  assert.equal(w.docum.drive.status().login.running, true);
  await w.api("POST", "/api/drive/cancelar");
  assert.equal(w.docum.drive.status().login.running, false);
});

test("la IA lee Drive con los datos personales ocultos", async () => {
  const w = await connected();
  const headers = { host: "127.0.0.1:4860", authorization: "Bearer " + w.docum.mcpToken };
  const r = await w.docum.app.inject({ method: "POST", url: "/api/mcp/herramientas/leer_archivo_drive", headers, payload: { id: "doc-guia-01" } });
  assert.equal(r.statusCode, 200);
  assert.ok(r.body.includes("504") && !r.body.includes("ana@example.com"));
});
