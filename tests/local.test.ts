/** Piezas que tocan el equipo: navegador, puertos y servidor MCP. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { afterEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { runningInstance } from "../scripts/instance.ts";
import { createTools, type ToolDeps } from "../server/ai/tools.ts";
import { runtimeFile, start } from "../server/main.ts";
import { findBrowser } from "../server/zendesk/login.ts";
import { cleanup, world } from "./helpers.ts";

afterEach(cleanup);
const until = async (ok: () => boolean, ms = 45_000) => {
  for (const end = Date.now() + ms; !ok(); ) {
    if (Date.now() > end) assert.fail("se agotó la espera");
    await new Promise((r) => setTimeout(r, 100));
  }
};

test("inicio de sesión por ventana: toma la sesión del navegador y se cierra solo", { skip: !findBrowser() && "sin Chrome ni Edge" }, async () => {
  const w = await world({ connect: false, autoLogin: true, loginArgs: ["--headless=new"] });
  assert.equal((await w.api("POST", "/api/zendesk/ventana", {})).status, 200);
  assert.equal((await w.api("POST", "/api/zendesk/ventana", {})).status, 409, "una ventana a la vez");
  await until(() => !w.docum.connection.status().login.running);
  const s = w.docum.connection.status();
  assert.equal(s.login.message, null);
  assert.equal(s.state, "conectado");
  assert.equal(s.method, "ventana");
  await w.docum.sync.run();
  assert.equal(w.docum.db.tickets().length, 7);
  await w.api("POST", "/api/zendesk/desconectar", {});
  assert.ok(!existsSync(path.join(w.config.dataDir, "navegador")), "el perfil del navegador se borra al desconectar");
});

test("cancelar la ventana la cierra sin guardar nada", { skip: !findBrowser() && "sin Chrome ni Edge" }, async () => {
  const w = await world({ connect: false, loginArgs: ["--headless=new"] });
  await w.api("POST", "/api/zendesk/ventana", {});
  await new Promise((r) => setTimeout(r, 1500));
  await w.api("POST", "/api/zendesk/ventana/cancelar", {});
  assert.equal(w.docum.connection.status().state, "sin-conectar");
  assert.match(w.docum.connection.status().login.message ?? "", /Cancelaste/);
});

test("con TikZen cerrado, MCP muestra sus herramientas y al usarlas pide abrirlo", async () => {
  const w = await world({ connect: false });
  const client = new Client({ name: "prueba", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(import.meta.dirname, "../server/mcp/server.ts")], env: { ...(process.env as Record<string, string>), TIKZEN_DATA_DIR: path.join(w.config.dataDir, "cerrado") } }));
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(createTools({} as ToolDeps)).sort());
    assert.ok(!tools.some((t) => /aprob/i.test(t.name)));
    const r = await client.callTool({ name: "ver_avisos", arguments: {} });
    assert.equal(r.isError, true);
    assert.match(JSON.stringify(r.content), /no está abierto/);
  } finally {
    await client.close();
  }
});

test("si el puerto está ocupado usa el siguiente y no toca al otro; MCP funciona de punta a punta", async () => {
  const w = await world();
  const busy = createServer();
  await new Promise<void>((r) => busy.listen(0, "127.0.0.1", r));
  const taken = (busy.address() as { port: number }).port;
  await w.docum.close();
  const masterKey = randomBytes(32);
  const dataDir = path.join(w.config.dataDir, "otra");
  const app = await start({ ...w.config, dataDir, port: taken, portTries: 20 }, { masterKey });
  try {
    assert.notEqual(app.url, "http://127.0.0.1:" + taken);
    assert.ok(busy.listening);
    assert.equal((await runningInstance(dataDir))?.url, app.url);
    await app.docum.connection.connectPasted("_zendesk_session=" + w.zendesk.state.session);
    await app.docum.sync.run();

    const client = new Client({ name: "prueba", version: "1" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(import.meta.dirname, "../server/mcp/server.ts")], env: { ...(process.env as Record<string, string>), TIKZEN_DATA_DIR: dataDir } }));
    const { tools } = await client.listTools();
    assert.ok(tools.some((t) => t.name === "ver_ticket"));
    const read = await client.callTool({ name: "ver_ticket", arguments: { ticket: 90110 } });
    assert.match(JSON.stringify(read.content), /Error 504/);
    const p = await client.callTool({ name: "proponer_cambios", arguments: { ticket: 90110, estado: "pending", motivo: "prueba" } });
    assert.match(JSON.stringify(p.content), /NO se ha aplicado/);
    assert.equal(app.docum.proposals.list("pendientes")[0].source, "mcp");
    assert.equal(w.zendesk.state.writes.length, 0);
    await client.close();
  } finally {
    await app.stop();
    busy.close();
  }
  assert.ok(!existsSync(runtimeFile(dataDir)));
});
