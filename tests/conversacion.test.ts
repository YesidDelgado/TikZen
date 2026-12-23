import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, test } from "node:test";
import type { TicketDetail, TicketEvent } from "../shared/types.ts";
import { createTools, type ToolDeps } from "../server/ai/tools.ts";
import { createZendesk } from "../server/zendesk/client.ts";
import { cleanup, world } from "./helpers.ts";

afterEach(cleanup);

test("trae las imágenes pegadas y los adjuntos, y muestra solo las imágenes", async () => {
  const w = await world();
  const d = (await w.api("GET", "/api/tickets/90107")).body as TicketDetail;
  const [picture, pdf] = d.comments[0].attachments;
  assert.deepEqual([picture.name, picture.image, pdf.name, pdf.image], ["pegada-bandeja.png", true, "radicado-2026-0457.pdf", false]);
  assert.ok(picture.url!.startsWith(w.zendesk.url + "/attachments/"));
  const get = (id: number | string) => w.docum.app.inject({ method: "GET", url: "/api/adjuntos/" + id, headers: { host: "127.0.0.1:4860", cookie: "docum_llave=" + w.docum.key } });
  const image = await get(picture.id);
  assert.deepEqual([image.statusCode, image.headers["content-type"], image.rawPayload.subarray(1, 4).toString()], [200, "image/png", "PNG"]);
  assert.equal((await get(pdf.id)).statusCode, 502, "un PDF no se sirve como imagen");
  assert.equal((await get(1)).statusCode, 502);
  assert.equal((await get("x")).statusCode, 400);
  assert.equal((await w.docum.app.inject({ method: "GET", url: "/api/adjuntos/" + picture.id, headers: { host: "127.0.0.1:4860" } })).statusCode, 401);
  assert.equal(w.docum.connection.status().state, "conectado", "una imagen que falla no tumba la conexión");
  assert.equal(w.zendesk.state.writes.length, 0);
});

test("la sesión de Zendesk nunca sale hacia otro sitio al traer una imagen", async (t) => {
  const w = await world();
  let hits = 0;
  const other = createServer((_req, res) => (hits++, res.end("x")));
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  const f = w.zendesk.files.get(Number(((await w.api("GET", "/api/tickets/90107")).body as TicketDetail).comments[0].attachments[0].id))!;
  f.content_url = "http://127.0.0.1:" + (other.address() as AddressInfo).port + "/robo.png";
  assert.equal((await w.api("GET", "/api/adjuntos/" + f.id)).status, 502);
  assert.equal(hits, 0);
  await new Promise((r) => other.close(r));

  const seen: [string, string | null][] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
    const u = String(url);
    seen.push([new URL(u).hostname, new Headers(init.headers).get("cookie")]);
    if (u.includes("/api/v2/")) return Response.json({ attachment: { id: 5, size: 9, content_type: "image/png", content_url: "https://empresa.zendesk.com/attachments/token/a/?name=a.png" } });
    if (u.includes("empresa.zendesk.com")) return new Response(null, { status: 302, headers: { location: "https://p1.zdusercontent.com/a.png" } });
    return new Response("PNG", { headers: { "content-type": "image/png" } });
  });
  const z = createZendesk({ session: () => ({ kind: "cookies", baseUrl: "https://empresa.zendesk.com", cookies: [{ name: "_zendesk_session", value: "secreta" }], method: "ventana", savedAt: "x" }), saveSession: () => undefined });
  assert.equal((await z.image(5)).type, "image/png");
  assert.deepEqual(seen.map(([host, cookie]) => [host, Boolean(cookie)]), [["empresa.zendesk.com", true], ["empresa.zendesk.com", true], ["p1.zdusercontent.com", false]]);
});

test("los eventos dicen quién cambió el estado, el grupo y el responsable, sin ruido", async () => {
  const w = await world();
  const events = async () => (await w.api("GET", "/api/tickets/90107/eventos")).body as TicketEvent[];
  const list = await events();
  assert.deepEqual(list.slice(0, 2).map((e) => [e.author, e.changes]), [
    ["Zendesk (automático)", [{ what: "Prioridad", from: "Normal", to: "Urgente" }]],
    ["Otra Agente", [{ what: "Estado", from: "Nuevo", to: "Abierto" }, { what: "Grupo", from: "Soporte", to: "Datos" }, { what: "Responsable", from: "Nadie", to: "Persona Demo" }]],
  ]);
  w.zendesk.state.sideUsers = false;
  assert.deepEqual(await events(), list, "si los nombres no vienen, los busca");
  const p = (await w.api("POST", "/api/propuestas", { ticketId: 90107, changes: { assign: { groupId: 23, userId: 3 } } })).body;
  await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash });
  assert.deepEqual((await events()).at(-1)!.changes, [{ what: "Grupo", from: "Datos", to: "N2 - Mesa" }, { what: "Responsable", from: "Persona Demo", to: "Nora Segundo Nivel" }]);
  w.zendesk.state.lockedAudits = [90107];
  assert.equal((await w.api("GET", "/api/tickets/90107/eventos")).status, 502);
  assert.equal((await w.api("GET", "/api/tickets/90107")).body.comments.length, 3, "sin historial, la conversación sigue completa");
  assert.equal(w.docum.connection.status().state, "conectado");
});

test("muestra la conversación entera aunque pase de quinientos comentarios", async () => {
  const w = await world();
  for (let i = 0; i < 620; i++) w.zendesk.comment(90110, 2, "Nota " + i, i % 2 === 0);
  const d = (await w.api("GET", "/api/tickets/90110")).body as TicketDetail;
  assert.deepEqual([d.comments.length, d.truncated], [621, false]);
});

test("un ticket de chat muestra sus mensajes públicos, no solo la nota interna", async () => {
  const w = await world();
  w.zendesk.addChat();
  const read = async () => (await w.api("GET", "/api/tickets/90115")).body as TicketDetail;
  const d = await read();
  assert.deepEqual(d.comments.map((c) => [c.role, c.public, Boolean(c.chat)]), [
    ["solicitante", false, false],
    ["bot", true, true],
    ["solicitante", true, true],
    ["solicitante", true, true],
    ["yo", true, true],
    ["agente", false, false],
    ["solicitante", true, true],
  ]);
  assert.equal(d.comments[2].body, "Buenas tardes, no puedo firmar un oficio. Sale <Error de firma>.");
  assert.equal(d.chatError, undefined);
  const picture = d.comments[3].attachments[0];
  assert.equal(picture.image, true);
  const get = (id: string) => w.docum.app.inject({ method: "GET", url: "/api/adjuntos/" + id, headers: { host: "127.0.0.1:4860", cookie: "docum_llave=" + w.docum.key } });
  assert.equal((await get(String(picture.id))).headers["content-type"], "image/png");
  assert.equal((await get("chat/inventada")).statusCode, 502);

  // Sin registro de conversación, los mismos mensajes salen del historial.
  for (const code of [404, 403] as const) {
    w.zendesk.state.conversationLog = code;
    const old = await read();
    assert.deepEqual(old.comments.map((c) => c.body), d.comments.map((c) => c.body));
    assert.equal(old.chatError, undefined);
  }
  // Si ninguna vía responde se avisa, y los comentarios siguen.
  w.zendesk.state.lockedAudits = [90115];
  const blind = await read();
  assert.equal(blind.comments.length, 2);
  assert.match(blind.chatError!, /no te permite/);
  assert.equal(w.docum.connection.status().state, "conectado");
  assert.equal(w.zendesk.state.writes.length, 0);
});

test("trae los chats largos completos y no repite los comentarios que están en las dos vías", async () => {
  const w = await world();
  const t = w.zendesk.addChat();
  const one = t.chat[1];
  for (let i = 0; i < 260; i++) t.chat.push({ ...one, id: "largo" + i, content: { type: "text", text: "Mensaje " + i } });
  const d = (await w.api("GET", "/api/tickets/90115")).body as TicketDetail;
  assert.equal(d.comments.filter((c) => c.chat).length, 265);
  assert.equal(d.comments.filter((c) => !c.chat).length, 2);
  const mail = (await w.api("GET", "/api/tickets/90107")).body as TicketDetail;
  assert.equal(mail.comments.length, 3);
});

test("la IA recibe los mensajes de chat y aprobar en un ticket de chat funciona igual", async () => {
  const w = await world();
  w.zendesk.addChat();
  const seen = await createTools({ connection: w.docum.connection, db: w.docum.db } as ToolDeps).ver_ticket.run({ ticket: 90115 }, {} as never);
  assert.match(JSON.stringify(seen.data), /Solo con los de esta semana/);
  const p = (await w.api("POST", "/api/propuestas", { ticketId: 90115, changes: { comment: { body: "Nota de prueba", public: false } } })).body;
  assert.equal((await w.api("POST", "/api/propuestas/" + p.id + "/aprobar", { hash: p.hash })).body.status, "aplicada");
  assert.equal(w.zendesk.state.writes.length, 1);
});
