import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import type { Viewers } from "../shared/types.ts";
import { findBrowser } from "../server/zendesk/login.ts";
import { createRadar, identityOf, radarMessages, radarUrl, type RadarLink } from "../server/zendesk/radar.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);

const linkFor = (w: World, auth = w.zendesk.radar.token): RadarLink => ({
  url: radarUrl(w.zendesk.url + "/engine.io/?EIO=4", true)!,
  origin: w.zendesk.url,
  cookies: [{ name: "_zendesk_session", value: w.zendesk.state.session }],
  account: "demo",
  identity: { auth, userId: 1, userType: 2, accountName: "demo" },
});
const read = async (w: World, id = 90107) => (await w.api("GET", "/api/tickets/" + id + "/viendo")).body as Viewers;

test("solo acepta el canal de Zendesk y limpia los datos de otra conexión", () => {
  assert.equal(radarUrl("https://pubsub-shard2-17-3.zendesk.com/engine.io/?EIO=3&transport=polling&t=abc&sid=x"), "wss://pubsub-shard2-17-3.zendesk.com/engine.io/?EIO=3&transport=websocket");
  for (const bad of ["wss://zendesk.com.ejemplo.com/engine.io/?EIO=4", "wss://malozendesk.com/?EIO=4", "ws://pubsub.zendesk.com/?EIO=4", "wss://pubsub.zendesk.com/otra", "ws://127.0.0.1:9/?EIO=4", "nada"]) assert.equal(radarUrl(bad), null, bad);
});

test("entiende los mensajes por WebSocket y por peticiones", () => {
  const m = { op: "nameSync", to: "control:/demo/clientName", auth: "x", value: 7 };
  const p = "4" + JSON.stringify(m);
  assert.deepEqual([radarMessages(p), radarMessages(p.length + ":" + p + "1:2" + p.length + ":" + p), radarMessages(p + "\x1e2\x1e" + p)], [[m], [m, m], [m, m]]);
  assert.deepEqual([radarMessages("2probe"), radarMessages("4{roto"), radarMessages("")], [[], [], []]);
  assert.deepEqual(identityOf(m), { account: "demo", identity: { auth: "x" } });
  assert.equal(identityOf({ op: "get" }), null);
});

test("dice quién edita, quién mira y quién lo dejó en otra pestaña, sin anunciar a la persona", async () => {
  const w = await world();
  assert.equal((await read(w)).state, "sin-activar");
  w.docum.viewers.use(linkFor(w));
  assert.deepEqual(await read(w), { state: "listo", message: null, people: [], confirmed: false });

  w.zendesk.radar.viewers.set(90107, {
    1: { name: "Persona Demo", edited: true },
    11: { name: "Ana Prueba", userType: 0 },
    4: { name: "Diego Desarrollo", edited: true, focused: false },
    3: { name: "Nora", silent: true },
    2: { name: "Otra Agente", edited: true },
    77: { name: "Sin Ficha" },
  });
  const v = await read(w);
  assert.deepEqual(v.people.map((p) => [p.name, p.mode]), [["Otra Agente", "editando"], ["Sin Ficha", "viendo"], ["Nora Segundo Nivel", "abierto"], ["Diego Desarrollo", "ausente"]]);
  assert.equal(v.confirmed, true);
  assert.deepEqual((await read(w, 90110)).people, []);
  assert.deepEqual([...new Set(w.zendesk.radar.received.map((m) => m.op))], ["get"], "solo lee");
  assert.equal(w.zendesk.state.writes.length, 0);
});

test("si el canal falla lo dice, no toca la conexión y se recupera solo", async () => {
  const w = await world();
  w.docum.viewers.use(linkFor(w));
  await read(w);
  w.zendesk.radar.token = "otro";
  const denied = await read(w);
  assert.equal(denied.state, "fallo");
  assert.match(denied.message!, /Actívalo de nuevo/);
  assert.equal(w.docum.connection.status().state, "conectado");
  assert.equal((await w.api("GET", "/api/tickets/90107")).status, 200);
  w.zendesk.radar.token = "radar-demo-1";
  assert.equal((await read(w)).state, "listo");

  const radar = createRadar(linkFor(w), { timeoutMs: 300 });
  w.zendesk.radar.mute = true;
  await assert.rejects(radar.get("presence", "ticket/1"), /no respondió/);
  w.zendesk.radar.mute = false;
  assert.deepEqual(await radar.get("presence", "ticket/1"), {}, "abre otra conexión");
  radar.close();
  await assert.rejects(createRadar({ ...linkFor(w), cookies: [] }).get("presence", "ticket/1"), /No se pudo llegar/);
});

test("un solicitante no lo ve, y al desconectar se borra el acceso", async () => {
  const w = await world();
  w.docum.viewers.use(linkFor(w));
  assert.equal((await read(w)).state, "listo");
  for (const f of readdirSync(w.config.dataDir).filter((n) => n.startsWith("docum.db"))) assert.ok(!readFileSync(path.join(w.config.dataDir, f)).includes("radar-demo-1"), "cifrado en disco");
  await w.api("POST", "/api/zendesk/desconectar");
  assert.equal((await w.api("GET", "/api/tickets/90107/viendo")).status, 409);
  w.zendesk.state.role = "end-user";
  await w.docum.connection.connectPasted("_zendesk_session=" + w.zendesk.state.session);
  assert.equal((await w.api("GET", "/api/tickets/90107/viendo")).status, 403);
  w.zendesk.state.role = "agent";
  await w.docum.connection.connectPasted("_zendesk_session=" + w.zendesk.state.session);
  assert.equal((await read(w)).state, "sin-activar");
});

test("se activa con la ventana: encuentra el canal que usa la página", { skip: !findBrowser() && "sin Chrome ni Edge" }, async () => {
  const w = await world({ autoLogin: true, loginArgs: ["--headless=new"] });
  w.zendesk.radar.viewers.set(90107, { 2: { name: "Otra Agente", edited: true } });
  assert.equal((await w.api("POST", "/api/tickets/90107/viendo")).status, 200);
  assert.equal((await w.api("POST", "/api/tickets/90107/viendo")).status, 409, "una ventana a la vez");
  let v = await read(w);
  assert.equal(v.state, "activando");
  for (let i = 0; i < 400 && v.state === "activando"; i++) {
    await new Promise((r) => setTimeout(r, 100));
    v = await read(w);
  }
  assert.deepEqual([v.state, v.message, v.people.map((p) => p.mode)], ["listo", null, ["editando"]]);
  assert.deepEqual([...new Set(w.zendesk.radar.received.map((m) => m.op))].sort(), ["get", "nameSync"], "nameSync es de la página");
  await w.restart();
  assert.equal((await read(w)).people.length, 1, "queda activado al volver a abrir");
  assert.equal(w.zendesk.state.writes.length, 0);
});
