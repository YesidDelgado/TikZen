import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { fakeLog, fakeXlsx, LOG_HEADER } from "../scripts/demo/fake-xlsx.ts";
import { FAKE_CLIENT } from "../scripts/demo/fake-google.ts";
import { findBrowser } from "../server/zendesk/login.ts";
import { parseCsv, readDate, sheetId } from "../server/import.ts";
import type { ImportPreview } from "../shared/types.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const send = (w: World, name: string, data: Buffer, sheet?: string) => w.api("POST", "/api/bitacora/importar/archivo", { name, data: data.toString("base64"), sheet: sheet ?? null });
const apply = (w: World, p: ImportPreview, changes = true) => w.api("POST", "/api/bitacora/importar", { id: p.id, changes });
const list = async (w: World) => (await w.api("GET", "/api/bitacora")).body as { id: number; ticketId: number; fechaGestion: string; observacion: string; estado: string; sprint: string }[];

test("importa un Excel: muestra antes, no guarda sin confirmar y no duplica", async () => {
  const w = await world({ connect: false });
  const book = fakeXlsx({ Resumen: [["Total", 3]], Gestión: fakeLog() });
  const p = (await send(w, "base.xlsx", book)).body as ImportPreview;
  assert.deepEqual([p.sheet, p.total, p.add, p.same, p.change.length], ["Gestión", 4, 3, 0, 0]);
  assert.deepEqual(p.problems.map((x) => [x.row, x.skipped]), [[5, false], [6, true]]);
  assert.equal((await list(w)).length, 0, "leer no guarda");
  assert.deepEqual((await apply(w, p)).body, { added: 3, updated: 0 });
  assert.equal((await apply(w, p)).status, 409, "una revisión se usa una sola vez");
  const rows = await list(w);
  assert.ok(rows.some((r) => r.ticketId === 90110 && r.fechaGestion === "2026-12-21" && r.sprint === "22" && r.observacion.includes("\n")));
  const again = (await send(w, "base.xlsx", book)).body as ImportPreview;
  assert.deepEqual([again.add, again.same, again.change.length], [0, 3, 0]);
});

test("detecta lo que cambió, lo actualiza solo si se acepta y conserva lo que el archivo no trae", async () => {
  const w = await world({ connect: false });
  await apply(w, (await send(w, "a.xlsx", fakeXlsx({ H: fakeLog() }))).body);
  const csv = Buffer.from("# Ticket;Fecha gestión;Estado\r\n90110;22/12/2026;CERRADO\r\n");
  const p = (await send(w, "a.csv", csv)).body as ImportPreview;
  assert.deepEqual(p.change[0].fields, [{ label: "Estado", before: "RESUELTO – POR NOTIFICAR", after: "CERRADO" }]);
  assert.deepEqual((await apply(w, p, false)).body, { added: 0, updated: 0 });
  const q = (await send(w, "a.csv", csv)).body as ImportPreview;
  assert.deepEqual((await apply(w, q)).body, { added: 0, updated: 1 });
  const row = (await list(w)).find((r) => r.estado === "CERRADO")!;
  assert.match(row.observacion, /6 a\. m\./);

  const r = (await send(w, "b.csv", Buffer.from("ticket,fecha,estado\n5,2026-12-01,X"))).body as ImportPreview;
  await w.api("DELETE", "/api/bitacora/" + row.id);
  await w.api("POST", "/api/bitacora", { ticketId: 5, sprint: "", fechaGestion: "2026-12-01", fechaInicio: "", fechaFin: "", responsable: "", requerimiento: "", area: "", observacion: "", estado: "X" });
  assert.equal((await apply(w, r)).status, 409, "si la bitácora cambió hay que revisar de nuevo");
});

test("lo que exporta TikZen se puede volver a importar igual", async () => {
  const w = await world({ connect: false });
  await apply(w, (await send(w, "a.xlsx", fakeXlsx({ H: fakeLog() }))).body);
  const csv = (await w.api("GET", "/api/bitacora/exportar.csv")).body as string;
  const p = (await send(w, "bitacora.csv", Buffer.from(csv))).body as ImportPreview;
  assert.deepEqual([p.add, p.same, p.change.length], [0, 3, 0]);
});

test("rechaza archivos que no sirven con un mensaje claro", async () => {
  const w = await world({ connect: false });
  assert.match((await send(w, "a.xls", Buffer.from("d0cf11e0a1b11ae1", "hex"))).body.error, /formato antiguo/);
  assert.match((await send(w, "a.pdf", Buffer.from("%PDF"))).body.error, /Excel/);
  assert.match((await send(w, "a.xlsx", Buffer.from("PK\x03\x04roto", "latin1"))).body.error, /No se pudo leer/);
  assert.match((await send(w, "a.xlsx", fakeXlsx({ H: [["Nombre", "Edad"]] }))).body.error, /columnas/);
  const latin = Buffer.from(LOG_HEADER.join(";") + "\n22;1/2/2026;;;Peña;Revisión;D;7;Sí;EN CURSO", "latin1");
  const p = (await send(w, "excel.csv", latin)).body as ImportPreview;
  assert.deepEqual([p.sample[0].responsable, p.sample[0].fechaGestion], ["Peña", "2026-02-01"]);
  assert.deepEqual(["31/02/2026", "ayer", "", "2026-12-05"].map((d) => readDate(d)), [null, null, "", "2026-12-05"]);
  assert.deepEqual(parseCsv('a,"b ""c"",\nd"\r\n1,2'), [["a", 'b "c",\nd'], ["1", "2"]]);
});

test("conecta una hoja compartida por enlace, la relee y la desconecta", async () => {
  const w = await world({ connect: false });
  const read = (url: string | null, sheet: string | null = null) => w.api("POST", "/api/bitacora/importar/hoja", { url, sheet });
  assert.equal((await read(null)).status, 409);
  for (const bad of ["https://evil.example/spreadsheets/d/hoja-compartida-demo-0001", "https://docs.google.com.evil.example/spreadsheets/d/hoja-compartida-demo-0001", "http://docs.google.com/spreadsheets/d/hoja-compartida-demo-0001", "https://docs.google.com/document/d/hoja-compartida-demo-0001"]) assert.equal((await read(bad)).status, 400, bad);
  assert.equal(sheetId("https://docs.google.com/spreadsheets/u/1/d/hoja-compartida-demo-0001/edit#gid=3"), "hoja-compartida-demo-0001");
  const p = (await read(w.google.sharedSheet)).body as ImportPreview;
  assert.deepEqual([p.sheet, p.add], ["Gestión de tickets", 3]);
  await apply(w, p);
  assert.ok((await w.api("GET", "/api/bitacora/hoja")).body.sheet.readAt);
  const next = fakeLog();
  next[1][9] = "RESUELTO";
  w.google.sheets.get(sheetId(w.google.sharedSheet))!.data = fakeXlsx({ "Gestión de tickets": next });
  const q = (await read(null)).body as ImportPreview;
  assert.deepEqual([q.add, q.same, q.change.length], [0, 2, 1]);
  await w.api("DELETE", "/api/bitacora/hoja");
  assert.equal((await w.api("GET", "/api/bitacora/hoja")).body.sheet, null);
  assert.equal((await apply(w, q)).status, 409);
  assert.equal((await list(w)).length, 3, "desconectar no borra registros");
});

test("una hoja privada no se conecta, salvo con la cuenta conectada en Drive", async () => {
  const w = await world({ connect: false });
  const read = () => w.api("POST", "/api/bitacora/importar/hoja", { url: w.google.privateSheet });
  const no = await read();
  assert.equal(no.status, 423);
  assert.match(no.body.error, /privada/);
  assert.equal((await w.api("GET", "/api/bitacora/hoja")).body.sheet, null);
  await w.api("PUT", "/api/drive/cliente", FAKE_CLIENT);
  await w.api("POST", "/api/drive/conectar");
  for (let i = 0; i < 100 && w.docum.drive.status().login.running; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await read()).body.add, 3);
});

const noBrowser = !findBrowser() && "sin Chrome ni Edge";
test("una hoja privada se lee con la ventana de Google y al desconectar se borra la sesión", { skip: noBrowser }, async () => {
  const w = await world({ connect: false, autoLogin: true, loginArgs: ["--headless=new"] });
  const read = (body: object) => w.api("POST", "/api/bitacora/importar/hoja", body);
  const p = await read({ url: w.google.privateSheet, window: true });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.add, 3);
  assert.equal(w.google.state.signIns, 1);
  assert.equal((await w.api("GET", "/api/bitacora/hoja")).body.sheet.window, true);
  const profile = path.join(w.config.dataDir, "navegador-google");
  assert.ok(existsSync(profile) && !existsSync(path.join(profile, "descargas")), "la descarga no queda en el equipo");
  assert.equal((await read({ sheet: "Gestión de tickets" })).body.add, 3, "cambiar de pestaña no abre otra ventana");
  await w.api("DELETE", "/api/bitacora/hoja");
  assert.ok(!existsSync(profile), "desconectar borra la sesión de Google de este equipo");
});

test("cancelar la ventana de Google la cierra sin guardar nada", { skip: noBrowser }, async () => {
  const w = await world({ connect: false, loginArgs: ["--headless=new"] });
  const reading = w.api("POST", "/api/bitacora/importar/hoja", { url: w.google.privateSheet, window: true });
  await new Promise((r) => setTimeout(r, 1500));
  await w.api("POST", "/api/bitacora/importar/hoja/cancelar");
  assert.match((await reading).body.error, /Cancelaste/);
  assert.equal((await w.api("GET", "/api/bitacora/hoja")).body.sheet, null);
});
