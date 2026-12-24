import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fakeXlsx, LOG_HEADER } from "../scripts/demo/fake-xlsx.ts";
import { findBrowser } from "../server/zendesk/login.ts";
import { guessState } from "../server/feed.ts";
import { sheetCapacity, sheetId } from "../server/import.ts";
import type { FeedResult, LogInput, SheetGap, SheetRows } from "../shared/types.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString("sv-SE");
const local = (iso: string) => new Date(iso).toLocaleDateString("sv-SE");
const base = (p: Partial<LogInput>): LogInput => ({ ticketId: 1, sprint: "22", fechaGestion: day(9), fechaInicio: day(9), fechaFin: day(9), responsable: "PERSONA DEMO", requerimiento: "ALGO", area: "DATOS", observacion: "HECHO", estado: "RESUELTO", ...p });
const row = (e: LogInput) => [e.sprint, e.fechaGestion, e.fechaInicio, e.fechaFin, e.responsable, e.requerimiento, e.area, e.ticketId, e.observacion, e.estado];
const blank = Array(10).fill(null) as null[];
const find = (w: World, since = day(7)) => w.api("POST", "/api/bitacora/alimentar/buscar", { since });
const compare = (w: World, verify = false) => w.api("POST", "/api/bitacora/alimentar/hoja", { verify });
const setSheet = (w: World, rows: (string | number | null)[][]) => (w.google.sheets.get(sheetId(w.google.sharedSheet))!.data = fakeXlsx({ Base: [LOG_HEADER, ...rows] }));
async function link(w: World) {
  const p = (await w.api("POST", "/api/bitacora/importar/hoja", { url: w.google.sharedSheet })).body;
  await w.api("POST", "/api/bitacora/importar", { id: p.id, changes: true });
}

test("propone lo que hice en Zendesk sin guardar nada ni tocar los tickets", async () => {
  const w = await world();
  await w.api("POST", "/api/bitacora", base({ ticketId: 90088, requerimiento: "CARGA MASIVA", fechaInicio: day(20) }));
  const r = (await find(w)).body as FeedResult;
  assert.deepEqual(r.drafts.map((d) => d.entry.ticketId).sort(), [90070, 90088, 90102, 90107], "solo donde actué yo");
  const by = (id: number) => r.drafts.find((d) => d.entry.ticketId === id)!;
  const mine = w.zendesk.tickets.get(90088)!.comments.find((c) => c.author_id === 1)!;
  assert.deepEqual(by(90088).entry, base({ ticketId: 90088, requerimiento: "CARGA MASIVA", fechaGestion: local(mine.created_at), fechaInicio: day(20), fechaFin: local(mine.created_at), observacion: mine.body.toUpperCase(), estado: "" }));
  assert.equal(by(90088).known, true);
  assert.equal(by(90070).entry.estado, "RESUELTO");
  assert.equal(by(90102).entry.estado, "", "si no es seguro, decide la persona");
  assert.equal(by(90102).zendeskStatus, "Espera por cliente");
  assert.equal((await w.api("GET", "/api/bitacora")).body.length, 1);
  assert.equal(w.zendesk.state.writes.length, 0);
  assert.ok(w.zendesk.state.requests.every((x) => x.startsWith("GET ")));

  const entries = r.drafts.map((d) => ({ ...d.entry, estado: d.entry.estado || "EN CURSO" }));
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/guardar", { entries: [entries[0], { ...entries[1], estado: "" }] })).status, 400);
  assert.equal((await w.api("GET", "/api/bitacora")).body.length, 1, "todo o nada");
  assert.deepEqual((await w.api("POST", "/api/bitacora/alimentar/guardar", { entries })).body, { saved: 4, updated: 0 });
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/guardar", { entries })).status, 409, "no se duplica");
  assert.equal(((await find(w)).body as FeedResult).drafts.length, 0);
  assert.equal(w.zendesk.state.writes.length, 0);
});

test("fechas fuera de rango, historial sin permiso y sesión vencida", async () => {
  const w = await world();
  for (const bad of [day(-2), day(60), "ayer", "2026-99-99"]) assert.equal((await find(w, bad)).status, 400, bad);
  w.zendesk.state.lockedAudits.push(90107);
  const r = (await find(w)).body as FeedResult;
  assert.equal(r.unread, 1);
  assert.ok(!r.drafts.some((d) => d.entry.ticketId === 90107) && r.drafts.length === 3);
  w.zendesk.state.session = "otra";
  assert.notEqual((await find(w)).status, 200);
});

test("el estado solo se sugiere cuando no hay duda", () => {
  const states = ["No resuelto ese día", "Resuelto – Por notificar", "En curso", "Devuelto"];
  const guess = (label: string, category: string, isToday = true) => guessState({ label, category }, isToday, states);
  assert.equal(guess("Resuelto por Notificar", "solved", false), "Resuelto – Por notificar");
  assert.equal(guess("En Curso", "open"), "En curso");
  assert.equal(guess("En Curso", "open", false), "");
  assert.equal(guess("Resuelto", "solved"), "");
  assert.equal(guess("Espera por Cliente", "pending"), "");
  assert.equal(guessState(null, true, states), "");
});

test("la IA redacta solo si se pide, sin correos ni teléfonos", async () => {
  const w = await world({ script: () => ({ text: "**REQUERIMIENTO:** El reporte no descarga.\n**OBSERVACION:** Se amplió el tiempo\nde espera." }) });
  await find(w);
  assert.equal(w.fakeAi.seen.length, 0, "buscar no usa la IA");
  const t = w.zendesk.tickets.get(90110)!;
  const r = await w.api("POST", "/api/bitacora/alimentar/redactar", { ticketId: 90110, day: local(t.updated_at) });
  assert.deepEqual(r.body, { requerimiento: "El reporte no descarga.", observacion: "Se amplió el tiempo de espera." });
  const sent = JSON.stringify(w.fakeAi.seen);
  assert.ok(sent.includes("Error 504") && !sent.includes("ana@example.com") && !sent.includes("300 123 4567"));
  await w.api("POST", "/api/bitacora", base({}));
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/redactar", { ticketId: 90110, day: day(0) })).body.requerimiento, "EL REPORTE NO DESCARGA.", "sigue las mayúsculas de la base");
  w.fakeAi.state.script = () => ({ text: "No sé" });
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/redactar", { ticketId: 90110, day: day(0) })).status, 502);
  assert.equal(w.zendesk.state.writes.length, 0);
});

test("prepara las filas que faltan, dice dónde pegarlas y comprueba que lo anterior siga igual", async () => {
  const w = await world({ connect: false });
  assert.equal((await compare(w)).status, 409);
  // Dos registros iguales en ticket y día, y tres filas vacías entre días.
  const old = [base({ ticketId: 7, fechaGestion: day(5) }), base({ ticketId: 8, fechaGestion: day(3) }), base({ ticketId: 8, fechaGestion: day(3), observacion: "OTRA VEZ" })];
  const sheet = [row(old[0]), blank, blank, blank, row(old[1]), row(old[2])];
  const spare = Array(20).fill(blank) as null[][];
  setSheet(w, [...sheet, ...spare]);
  await link(w);
  assert.deepEqual(((await compare(w)).body as SheetGap).missing, []);

  for (const e of [base({ ticketId: 9, fechaGestion: day(3), observacion: "=SUMA(1)" }), base({ ticketId: 9, fechaGestion: day(1), observacion: "dos\nlíneas\ty tab" }), base({ ticketId: 6, fechaGestion: day(8) })]) assert.equal((await w.api("POST", "/api/bitacora", e)).status, 200);
  const g = (await compare(w)).body as SheetGap;
  assert.deepEqual(g.missing.map((e) => [e.ticketId, e.fechaGestion, e.old]), [[6, day(8), true], [9, day(3), false], [9, day(1), false]]);
  assert.deepEqual([g.sheet, g.different, g.altered], ["Base", 0, []]);

  const ids = g.missing.filter((e) => !e.old).map((e) => e.id);
  const rows = async (list: number[]) => (await w.api("POST", "/api/bitacora/alimentar/filas", { ids: list })).body as SheetRows;
  const both = await rows(ids);
  const lines = both.text.split("\n").map((l) => l.split("\t"));
  assert.deepEqual([both.cell, both.count, lines.length], ["A8", 2, 5]);
  assert.ok(lines.every((l) => l.length === 10));
  assert.equal(lines[0][8], "'=SUMA(1)", "no se pega una fórmula");
  assert.equal(lines[4][8], "dos líneas y tab");
  assert.equal((await rows([ids[1]])).cell, "A11", "un día nuevo deja la misma separación");
  assert.ok(both.url.endsWith("/edit?gid=1&range=A8") && both.shortOf === null, "abre la celda exacta: " + both.url);
  setSheet(w, sheet);
  await compare(w);
  const short = await rows(ids);
  assert.ok(short.url.endsWith("?gid=1") && short.shortOf === 7, "sin filas de sobra no se salta a una celda que no existe");
  setSheet(w, [...sheet, ...spare]);
  await compare(w);

  // Se pega como lo haría la hoja: el apóstrofo inicial no queda en la celda.
  const pasted = lines.map((l) => l.map((c) => c.replace(/^'/, "") || null));
  setSheet(w, [...sheet, ...pasted]);
  const ok = (await compare(w, true)).body as SheetGap;
  assert.deepEqual([ok.missing.map((e) => e.ticketId), ok.altered, ok.different], [[6], [], 0]);

  setSheet(w, [row({ ...old[0], observacion: "PISADO" }), ...sheet.slice(1, 5), ...pasted]);
  const bad = (await compare(w, true)).body as SheetGap;
  assert.deepEqual(bad.altered.map((a) => a.ticketId).sort(), [7, 8]);
  await w.api("DELETE", "/api/bitacora/hoja");
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/filas", { ids })).status, 409);
});

test("cuenta las filas de la pestaña correcta aunque estén vacías", () => {
  const book = fakeXlsx({ "Otra & más": [["x"]], Base: [LOG_HEADER, blank, blank, blank] });
  assert.deepEqual([sheetCapacity(book, "Base"), sheetCapacity(book, "Otra & más"), sheetCapacity(book, "No está")], [4, 1, 0]);
});

test("abre la hoja privada con la sesión ya iniciada, en la celda exacta, y la relee después", { skip: !findBrowser() && "sin Chrome ni Edge" }, async () => {
  const w = await world({ connect: false, autoLogin: true, loginArgs: ["--headless=new"] });
  const id = sheetId(w.google.privateSheet);
  const old = [row(base({ ticketId: 7 })), blank, blank, blank, row(base({ ticketId: 8, fechaGestion: day(4) }))];
  const put = (rows: (string | number | null)[][]) => (w.google.sheets.get(id)!.data = fakeXlsx({ Base: [LOG_HEADER, ...rows] }));
  put([...old, ...(Array(9).fill(blank) as null[][])]);
  const p = (await w.api("POST", "/api/bitacora/importar/hoja", { url: w.google.privateSheet, window: true })).body;
  await w.api("POST", "/api/bitacora/importar", { id: p.id, changes: true });
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/abrir")).status, 409, "primero se copian las filas");
  await w.api("POST", "/api/bitacora", base({ ticketId: 9, fechaGestion: day(4) }));
  const g = (await compare(w)).body as SheetGap;
  assert.equal(g.direct, false);
  const rows = (tab: string) => w.api("POST", "/api/bitacora/alimentar/filas", { ids: g.missing.map((e) => e.id), tab });
  assert.equal((await rows(w.google.sharedSheet)).status, 400, "enlace de otra hoja");
  assert.equal((await rows(w.google.privateSheet)).status, 400, "enlace sin pestaña");
  const r = (await rows(w.google.privateSheet + "?gid=55#gid=55")).body as SheetRows;
  assert.equal(r.cell, "A7");
  assert.equal((await w.api("POST", "/api/bitacora/alimentar/abrir")).status, 200);
  for (let i = 0; i < 400 && !w.google.state.opened.length; i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual(w.google.state.opened, ["/spreadsheets/d/" + id + "/edit?gid=55&range=A7 con sesión"]);
  put([...old, r.text.split("\t")]);
  const after = await compare(w, true);
  assert.equal(after.status, 200, JSON.stringify(after.body));
  assert.deepEqual([after.body.missing, after.body.altered, after.body.direct], [[], [], true]);
  assert.equal(w.google.state.uploads.length, 0);
});
