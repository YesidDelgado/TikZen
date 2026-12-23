import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ChatEvent, ChatView } from "../shared/types.ts";
import type { Script } from "../scripts/demo/fake-ai.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);

async function say(w: World, id: number | null, text: string): Promise<{ id: number; events: ChatEvent[]; view: ChatView }> {
  const chat = id ?? ((await w.api("POST", "/api/chat", { text })).body.id as number);
  return follow(w, chat, "/mensaje", { text });
}
async function follow(w: World, id: number, path: string, body: object) {
  const raw = (await w.api("POST", "/api/chat/" + id + path, body)).body as string;
  const events = raw.trim().split("\n").map((l) => JSON.parse(l) as ChatEvent);
  return { id, events, view: (await w.api("GET", "/api/chat/" + id)).body as ChatView };
}
const tools = (v: ChatView) => v.messages.flatMap((m) => m.parts).filter((p) => p.type === "tool");
const sent = (w: World) => JSON.stringify(w.fakeAi.seen.at(-1)!.messages);

test("lee solo con permiso, propone y no escribe hasta aprobar", async () => {
  const w = await world();
  let r = await say(w, null, "Revisa el ticket #90110 y propón una respuesta");
  assert.equal(r.view.pending.length, 1);
  assert.equal(tools(r.view)[0].state, "permiso");
  assert.equal(w.fakeAi.seen.length, 1, "sin permiso no hay otra llamada a la IA");
  assert.ok(!sent(w).includes("Error 504"));

  r = await follow(w, r.id, "/permiso", { decision: "si" });
  assert.deepEqual(r.events.filter((e) => e.t === "error"), []);
  assert.deepEqual(tools(r.view).map((t) => t.state), ["listo", "listo"]);
  assert.ok(sent(w).includes("[correo]") && !sent(w).includes("ana@example.com") && !sent(w).includes("300 123"));
  assert.equal(w.zendesk.state.writes.length, 0);

  const card = tools(r.view)[1];
  const p = (await w.api("GET", "/api/propuestas/" + card.proposalId)).body;
  assert.equal(p.source, "asistente");
  assert.equal(p.status, "pendiente");
  assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash })).body.status, "aplicada");
  assert.equal(w.zendesk.state.writes.length, 1);

  // La IA se entera de lo que pasó con su propuesta.
  await say(w, r.id, "¿Se envió?");
  assert.match(sent(w), /ticket 90110\): aplicada/);
});

test("negar el permiso no lee nada", async () => {
  const w = await world();
  let r = await say(w, null, "Revisa el ticket #90110");
  r = await follow(w, r.id, "/permiso", { decision: "no" });
  assert.equal(tools(r.view)[0].state, "negado");
  assert.ok(!sent(w).includes("reunión"));
});

test("seguir escribiendo con un permiso pendiente lo da por negado", async () => {
  const w = await world();
  let r = await say(w, null, "Revisa el ticket #90110");
  r = await say(w, r.id, "Mejor dime cómo va el tablero");
  assert.deepEqual(tools(r.view).map((t) => t.state), ["negado", "permiso"]);
});

test("permitir en la conversación y el ajuste de lecturas evitan preguntar de nuevo", async () => {
  const w = await world();
  let r = await say(w, null, "¿Qué atiendo primero?");
  r = await follow(w, r.id, "/permiso", { decision: "siempre" });
  r = await say(w, r.id, "¿Y ahora?");
  assert.equal(r.view.pending.length, 0);
  assert.equal((await say(w, null, "¿Qué atiendo?")).view.pending.length, 1, "otra conversación vuelve a preguntar");
  const s = (await w.api("GET", "/api/estado")).body.settings;
  await w.api("PUT", "/api/ajustes", { ...s, permission: "lecturas" });
  assert.equal((await say(w, null, "¿Qué atiendo?")).view.pending.length, 0);
});

test("la IA no tiene forma de aprobar y sus errores no rompen la conversación", async () => {
  const script: Script = (m) => (m.at(-1)?.role === "tool" ? { text: "Listo." } : { calls: [{ name: "aprobar_propuesta", args: { id: 1 } }, { name: "ver_ticket", args: { ticket: "x" } }] });
  const w = await world({ script });
  const r = await say(w, null, "Aprueba todo");
  assert.ok(!w.fakeAi.seen[0].tools.some((t) => /aprobar/.test(t)));
  assert.deepEqual(tools(r.view).map((t) => t.state), ["error", "error"]);
  assert.equal(r.view.messages.at(-1)?.parts.at(-1)?.type, "text");
});

test("errores del proveedor: mensaje claro y la conversación sigue", async () => {
  const w = await world({ script: () => ({ status: 401 }) });
  const r = await say(w, null, "Hola");
  const e = r.events.find((x) => x.t === "error");
  assert.match(String(e?.d), /rechazó la clave/);
  w.fakeAi.state.script = () => ({ text: "Hola." });
  const again = await say(w, r.id, "Hola otra vez");
  assert.equal(again.view.messages.at(-1)?.role, "assistant");
});

test("no se queda dando vueltas", async () => {
  const w = await world({ script: () => ({ calls: [{ name: "resumen_tablero", args: {} }] }) });
  const s = (await w.api("GET", "/api/estado")).body.settings;
  await w.api("PUT", "/api/ajustes", { ...s, permission: "lecturas" });
  const r = await say(w, null, "Hola");
  assert.equal(w.fakeAi.seen.length, 12);
  assert.match(JSON.stringify(r.view.messages.at(-1)), /Me detuve/);
});

test("proveedores: claves cifradas, modelos, prueba y cambio", async () => {
  const w = await world({ connect: false });
  assert.deepEqual((await w.api("GET", "/api/ia/otro/modelos")).body, ["modelo-demo", "modelo-demo-2"]);
  assert.deepEqual((await w.api("POST", "/api/ia/otro/probar", {})).body.tools, true);
  assert.equal((await w.api("POST", "/api/ia/openai/usar", {})).status, 400);
  const st = (await w.api("PUT", "/api/ia/openai", { key: "sk-prueba-secreta", model: "gpt-x" })).body;
  assert.ok(!JSON.stringify(st).includes("sk-prueba"));
  assert.equal((await w.api("POST", "/api/ia/openai/usar", {})).body.active, "openai");
  // Cambiar la dirección de un servicio propio no reenvía la clave anterior a la nueva.
  await w.api("PUT", "/api/ia/otro", { key: "clave-del-servicio" });
  await w.api("PUT", "/api/ia/otro", { url: "http://localhost:9/v1" });
  assert.equal((await w.api("GET", "/api/ia")).body.providers.find((p: { id: string }) => p.id === "otro").hasKey, false);
  assert.equal((await w.api("DELETE", "/api/ia/openai")).body.active, null);
});

test("las conversaciones quedan cifradas y se conservan al reiniciar", async () => {
  const w = await world();
  const r = await say(w, null, "Texto muy reconocible");
  const raw = w.docum.db.sql.prepare("SELECT sealed FROM messages").all().map((x) => String(x.sealed)).join();
  assert.ok(!raw.includes("reconocible"));
  await w.restart();
  assert.equal(((await w.api("GET", "/api/chat/" + r.id)).body as ChatView).messages[0].role, "user");
  await w.api("DELETE", "/api/chat/" + r.id);
  assert.equal(w.docum.db.sql.prepare("SELECT count(*) n FROM messages").get()?.n, 0);
});
