import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import type { BackupState, LogEntry, LogInput } from "../shared/types.ts";
import { cleanup, world, type World } from "./helpers.ts";

afterEach(cleanup);
const today = new Date().toLocaleDateString("sv-SE");
const entry = (ticketId: number, p: Partial<LogInput> = {}): LogInput => ({ ticketId, sprint: "22", fechaGestion: today, fechaInicio: today, fechaFin: today, responsable: "PERSONA", requerimiento: "ALGO", area: "DATOS", observacion: "=SUMA(1)\n\"dos\"", estado: "EN CURSO", ...p });
const state = async (w: World) => (await w.api("GET", "/api/bitacora/copias")).body as BackupState;
const plain = async (w: World) => ((await w.api("GET", "/api/bitacora")).body as LogEntry[]).map(({ id: _id, ...e }) => e);
const restore = (w: World, name: string) => w.api("POST", "/api/bitacora/copias/restaurar", { name });

test("una copia al empezar el día, que se puede restaurar y también deshacer", async () => {
  const w = await world({ connect: false });
  assert.deepEqual((await state(w)).list, [], "una bitácora vacía no se copia");
  await w.api("POST", "/api/bitacora", entry(1));
  await w.api("POST", "/api/bitacora", entry(2));
  const before = await plain(w);
  await w.restart(); // al abrir se guarda la del día
  assert.deepEqual((await state(w)).list.map((c) => [c.name, c.kind, c.count]), [["bitacora-" + today + ".json", "diaria", 2]]);
  await w.api("POST", "/api/bitacora", entry(3));
  await w.restart();
  assert.deepEqual((await state(w)).list.map((c) => c.count), [2], "la del día no se pisa");

  for (const e of (await w.api("GET", "/api/bitacora")).body as LogEntry[]) await w.api("DELETE", "/api/bitacora/" + e.id);
  await w.api("POST", "/api/bitacora", entry(9));
  assert.deepEqual((await restore(w, "bitacora-" + today + ".json")).body, { count: 2 });
  assert.deepEqual(await plain(w), before);
  const undo = (await state(w)).list.find((c) => c.kind === "antes")!;
  assert.equal(undo.count, 1);
  assert.equal((await restore(w, undo.name)).status, 200);
  assert.deepEqual((await plain(w)).map((e) => e.ticketId), [9]);
});

test("solo acepta copias propias y enteras; si algo falla, la bitácora queda igual", async () => {
  const w = await world({ connect: false });
  await w.api("POST", "/api/bitacora", entry(1));
  await w.restart();
  const before = await plain(w);
  const { folder } = await state(w);
  for (const name of ["../docum.db", "bitacora-2020-01-01.json", "", "bitacora-" + today + ".json/../../docum.db"]) assert.equal((await restore(w, name)).status, 404, name);
  const put = (name: string, text: string) => writeFileSync(path.join(folder, name), text);
  put("bitacora-2026-01-01.json", "{ a medias");
  put("bitacora-2026-01-02.json", JSON.stringify({ version: 1, savedAt: "", entries: [entry(1), { ...entry(2), estado: "" }] }));
  put("bitacora-2026-01-03.json", JSON.stringify({ version: 9, entries: [] }));
  for (const d of ["01", "02", "03"]) assert.match((await restore(w, "bitacora-2026-01-" + d + ".json")).body.error, /dañada/);
  assert.deepEqual(await plain(w), before);
  assert.equal((await state(w)).list.length, 1, "las dañadas no se ofrecen");
});

test("copia antes de importar y guarda solo las últimas, sin claves", async () => {
  const w = await world({ connect: false });
  await w.api("POST", "/api/bitacora", entry(1));
  const csv = "Sprint;Fecha gestión;Fecha Inicio;Fecha Fin;Responsable;Requerimiento;AREA;# Ticket;Observación;Estado\n22;24/12/2026;;;A;B;C;77;D;RESUELTO\n";
  const plan = (await w.api("POST", "/api/bitacora/importar/archivo", { name: "base.csv", data: Buffer.from(csv).toString("base64"), sheet: null })).body;
  assert.equal((await w.api("POST", "/api/bitacora/importar", { id: plan.id, changes: true })).status, 200, JSON.stringify(plan));
  const { folder, list } = await state(w);
  assert.deepEqual(list.map((c) => [c.kind, c.count]), [["antes", 1]]);
  assert.equal((await plain(w)).length, 2);

  const good = readFileSync(path.join(folder, list[0].name), "utf8");
  for (let i = 0; i < 40; i++) writeFileSync(path.join(folder, "bitacora-" + new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10) + ".json"), good);
  writeFileSync(path.join(folder, "mio.txt"), "no es de TikZen");
  await w.restart();
  const names = readdirSync(folder);
  assert.equal(names.filter((n) => /^bitacora-.{10}\.json$/.test(n)).length, 30);
  assert.ok(names.includes("bitacora-" + today + ".json") && names.includes("mio.txt") && !names.some((n) => n.endsWith(".tmp")));
  assert.deepEqual(Object.keys(JSON.parse(good)).sort(), ["entries", "savedAt", "version"]);
});
