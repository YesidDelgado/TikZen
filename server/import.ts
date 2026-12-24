/**
 * Trae registros a la bitácora desde un Excel, un CSV o una hoja de Google conectada por enlace.
 * Primero muestra lo que haría; solo guarda cuando la persona lo confirma. Nunca borra ni escribe en el origen.
 */
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import readExcel, { type CellValue } from "read-excel-file/node";
import type { ImportPreview, LinkedSheet, LogEntry, LogInput, SheetGap, SheetRows } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Config } from "./config.ts";
import type { Db, Secrets } from "./db.ts";
import { AppError } from "./errors.ts";
import type { Drive } from "./google/drive.ts";
import { downloadWithWindow, openForPaste, type PasteWindow } from "./google/sheet-window.ts";
import { checkLogInput, LOG_LIMITS, LOG_TITLES, oneLine, planImport, type Logbook, type LogPlan } from "./logbook.ts";

export const MAX_FILE = 8_000_000;
const MAX_ROWS = 10_000;
const PRIVATE = "Esa hoja es privada. Ábrela con tu cuenta de Google para leerla sin hacerla pública.";
/** Código con el que la interfaz ofrece abrir la ventana de Google. */
const LOCKED = 423;
const REREAD_MS = 10 * 60_000;

type Cell = CellValue | null;
type Table = { name: string; rows: Cell[][] };
type Field = keyof LogInput;
/** `window`: se lee con la ventana de Google porque es privada. */
type Ref = { id: string; sheet: string | null; readAt: string | null; window?: boolean; /** Identificador de la pestaña, para abrirla directo. */ tab?: { name: string; gid: string } };
type Pending = { id: string; rows: LogInput[]; fields: Field[]; source: string; seen: string; link: Ref | null };

/** Títulos aceptados, sin tildes, espacios ni signos. */
const HEADERS: Record<Field, string[]> = {
  sprint: ["sprint"],
  fechaGestion: ["fechagestion", "fechadegestion", "gestion", "fecha"],
  fechaInicio: ["fechainicio", "fechadeinicio", "inicio"],
  fechaFin: ["fechafin", "fechadefin", "fin"],
  responsable: ["responsable"],
  requerimiento: ["requerimiento", "asunto"],
  area: ["area"],
  ticketId: ["ticket", "nticket", "noticket", "numeroticket", "numerodeticket", "idticket", "ticketid"],
  observacion: ["observacion", "observaciones"],
  estado: ["estado"],
};
const REQUIRED: Field[] = ["ticketId", "fechaGestion", "estado"];
const DATES: Field[] = ["fechaGestion", "fechaInicio", "fechaFin"];

const plain = (v: Cell | undefined) => String(v ?? "").normalize("NFD").replace(/[^a-z0-9]/gi, "").toLowerCase();
const clean = (v: Cell | undefined) => String(v ?? "").replace(/\r\n?/g, "\n").trim();

/** Fecha de Excel, AAAA-MM-DD o DD/MM/AAAA. Devuelve null si no se entiende. */
export function readDate(v: Cell | undefined): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = clean(v);
  if (!s) return "";
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?: .*)?$/.exec(s);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : ["", "", ""];
  const out = y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0");
  const date = new Date(out + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(out) ? out : null;
}

export function parseCsv(text: string): string[][] {
  const first = text.slice(0, text.search(/[\r\n]|$/));
  const sep = [";", "\t", ","].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    // TikZen antepone un apóstrofo a lo que parece fórmula al exportar; aquí se quita.
    row.push(cell.replace(/^'(?=[=+\-@\t\r])/, ""));
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) endCell();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endCell();
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell || row.length) {
    endCell();
    rows.push(row);
  }
  return rows;
}

async function readTables(data: Buffer, name: string): Promise<Table[]> {
  if (data.length > MAX_FILE) throw new AppError("El archivo es demasiado grande. El máximo es 8 MB.");
  if (data.subarray(0, 4).toString("latin1") === "PK\x03\x04") {
    try {
      return (await readExcel(data)).map((s) => ({ name: s.sheet, rows: s.data }));
    } catch {
      throw new AppError("No se pudo leer ese Excel. Ábrelo, guárdalo de nuevo como .xlsx e inténtalo otra vez.");
    }
  }
  if (data.subarray(0, 4).toString("hex") === "d0cf11e0") throw new AppError("Ese Excel es del formato antiguo o tiene contraseña. Guárdalo como .xlsx sin contraseña.");
  if (!/\.(csv|txt)$/i.test(name) || data.includes(0)) throw new AppError("Elige un archivo de Excel (.xlsx) o CSV.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    text = new TextDecoder("windows-1252").decode(data); // CSV guardado por Excel en Windows
  }
  return [{ name: "CSV", rows: parseCsv(text) }];
}

/** Busca los títulos en las primeras filas. */
function findColumns(rows: Cell[][]): { header: number; columns: Map<Field, number> } | null {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const titles = rows[i].map(plain);
    const columns = new Map<Field, number>();
    for (const [field, names] of Object.entries(HEADERS) as [Field, string[]][]) {
      const at = names.map((n) => titles.indexOf(n)).find((n) => n >= 0);
      if (at !== undefined) columns.set(field, at);
    }
    if (REQUIRED.every((k) => columns.has(k))) return { header: i, columns };
  }
  return null;
}

/**
 * Filas que existen en una pestaña, aunque estén vacías. Si se pide abrir una celda que no existe, Google abre A1
 * y pegar ahí taparía los títulos; por eso hay que saberlo antes.
 */
export function sheetCapacity(data: Buffer, name: string): number {
  const files = unzipSync(data, { filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name) && f.originalSize < 200_000_000 });
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : "");
  const attr = (tag: string, key: string) => new RegExp("\\s" + key + '="([^"]*)"').exec(tag)?.[1] ?? "";
  const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
  const sheet = (read("xl/workbook.xml").match(/<sheet\s[^>]*>/g) ?? []).find((t) => unescape(attr(t, "name")) === name);
  const rel = sheet && (read("xl/_rels/workbook.xml.rels").match(/<Relationship\s[^>]*>/g) ?? []).find((t) => attr(t, "Id") === attr(sheet, "r:id"));
  if (!rel) return 0;
  let max = 0;
  for (const m of read("xl/" + attr(rel, "Target").replace(/^\/?(xl\/)?/, "")).matchAll(/<row\s[^>]*?\br="(\d+)"/g)) max = Math.max(max, Number(m[1]));
  return max;
}

function readRows(table: Table, header: number, columns: Map<Field, number>) {
  const rows: LogInput[] = [];
  /** Fila de la hoja de cada registro. */
  const places: number[] = [];
  const problems: ImportPreview["problems"] = [];
  let total = 0;
  for (let i = header + 1; i < table.rows.length; i++) {
    const cells = table.rows[i];
    if (!cells.some((c) => clean(c))) continue;
    if (++total > MAX_ROWS) throw new AppError("La hoja tiene demasiadas filas. El máximo es " + MAX_ROWS + ".");
    const at = (k: Field) => (columns.has(k) ? cells[columns.get(k)!] : undefined);
    const skip = (text: string) => problems.push({ row: i + 1, text, skipped: true });
    const id = /^#?\s*(\d{1,15})$/.exec(clean(at("ticketId")))?.[1];
    if (!id) {
      skip(clean(at("ticketId")) ? "El número de ticket no es válido." : "Falta el número de ticket.");
      continue;
    }
    const entry = { ticketId: Number(id) } as LogInput;
    let wrong = "";
    for (const k of Object.keys(LOG_LIMITS) as (keyof typeof LOG_LIMITS)[]) {
      const value = DATES.includes(k) ? readDate(at(k)) : clean(at(k));
      if (value === null) wrong ||= LOG_TITLES[k] + ": no se entiende la fecha.";
      else if (value.length > LOG_LIMITS[k]) wrong ||= LOG_TITLES[k] + ": el texto es demasiado largo.";
      else entry[k] = value;
    }
    if (!wrong) {
      try {
        rows.push(checkLogInput(entry, true));
        places.push(i + 1);
        if (entry.fechaInicio && entry.fechaFin && entry.fechaInicio > entry.fechaFin) problems.push({ row: i + 1, text: "El inicio es posterior al fin.", skipped: false });
      } catch (e) {
        wrong = (e as Error).message;
      }
    }
    if (wrong) skip(wrong);
  }
  return { rows, places, problems, total };
}

/** Filas vacías que la hoja deja entre un día y el siguiente: la separación más común. */
function dayGap(rows: LogInput[], places: number[]): number {
  const count = new Map<number, number>();
  for (let i = 1; i < rows.length; i++) if (rows[i].fechaGestion !== rows[i - 1].fechaGestion) count.set(places[i] - places[i - 1] - 1, (count.get(places[i] - places[i - 1] - 1) ?? 0) + 1);
  return Math.max(0, [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0);
}

/** Celda para pegar: una sola línea, y sin que un texto pueda convertirse en fórmula. */
const pasteCell = (v: string | number) => oneLine(v).replace(/^(?=[=+\-@])/, "'");

/** Saca el identificador de un enlace de Google Sheets; no se acepta ninguna otra dirección. */
export function sheetId(raw: string): string {
  const id = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:[/?#]|$)/.exec(raw.trim())?.[1];
  if (!id) throw new AppError("Pega el enlace de una hoja de Google, como https://docs.google.com/spreadsheets/d/…");
  return id;
}

/** La pestaña que indica un enlace. */
const tabId = (url: string): string | null => /[?#&]gid=(\d{1,12})(?!\d)/.exec(url)?.[1] ?? null;

export function createImporter(deps: { config: Config; db: Db; secrets: Secrets; bus: Bus; logbook: Logbook; drive: Drive; loginArgs?: string[] }) {
  const { config, db, secrets, bus, logbook, drive } = deps;
  const profileDir = path.join(config.dataDir, "navegador-google");
  let pending: Pending | null = null;
  let window: { abort: AbortController; done: Promise<unknown> } | null = null;
  /** Última hoja leída: cambiar de pestaña no la descarga otra vez. */
  let last: { id: string; data: Buffer; at: number } | null = null;

  /** Hoja leída para comparar: de aquí salen la fila donde pegar y la comprobación posterior. */
  let compared: { id: string; sheet: string; rows: LogInput[]; fields: Field[]; columns: Map<Field, number>; lastRow: number; capacity: number; gap: number } | null = null;
  /** Ventana abierta para que la persona pegue. */
  let pasting: PasteWindow | null = null;
  let pasteUrl: string | null = null;

  async function closePasting() {
    if (pasting && !(await pasting.close())) throw new AppError("Google todavía está guardando la hoja. Espera a que diga “Guardado en Drive” y vuelve a intentarlo.", 409);
    pasting = null;
  }

  const link = (): Ref | null => {
    const s = secrets.get("bitacora.hoja");
    return s ? (JSON.parse(s) as Ref) : null;
  };
  const saveLink = (r: Ref) => secrets.set("bitacora.hoja", JSON.stringify(r));
  const changed = () => bus.emit({ type: "cambio", what: "bitacora" });
  const signature = (plan: ReturnType<typeof planImport>) => JSON.stringify([plan.add, plan.change]);

  const exportUrl = (id: string) => config.google.docs + "/spreadsheets/d/" + id + "/export?format=xlsx";

  async function throughWindow(id: string): Promise<Buffer> {
    if (window) throw new AppError("Ya hay una ventana de Google abierta.", 409);
    await closePasting();
    if (window) throw new AppError("Ya hay una ventana de Google abierta.", 409);
    const abort = new AbortController();
    const done = downloadWithWindow({ url: config.google.login + "?service=wise&continue=" + encodeURIComponent(exportUrl(id)), profileDir, maxBytes: MAX_FILE, signal: abort.signal, extraArgs: deps.loginArgs });
    window = { abort, done };
    try {
      return await done;
    } finally {
      window = null;
    }
  }
  async function closeWindow() {
    window?.abort.abort();
    await window?.done.catch(() => undefined);
  }

  /** Descarga la hoja sin cuenta ni cookies. Solo sigue a los servidores de archivos de Google. */
  async function download(id: string): Promise<Buffer> {
    let url = exportUrl(id);
    for (let hop = 0; hop < 5; hop++) {
      let res: Response;
      try {
        res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(40_000) });
      } catch {
        throw new AppError("No se pudo llegar a Google. Revisa tu conexión.", 502);
      }
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        const next = new URL(res.headers.get("location") ?? "", url);
        const known = next.origin === config.google.docs || (next.protocol === "https:" && /(^|\.)googleusercontent\.com$/.test(next.hostname));
        if (!known) return fromAccount(id); // pide iniciar sesión
        url = next.href;
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        await res.body?.cancel();
        return fromAccount(id);
      }
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        throw new AppError(res.status === 404 ? "Esa hoja no existe o se borró." : "Google respondió con un error (" + res.status + "). Intenta en un minuto.", 502);
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of res.body) {
        size += c.length;
        if (size > MAX_FILE) throw new AppError("La hoja es demasiado grande. El máximo es 8 MB.");
        chunks.push(c);
      }
      const data = Buffer.concat(chunks);
      return data.subarray(0, 2).toString("latin1") === "PK" ? data : fromAccount(id);
    }
    throw new AppError("Google no entregó la hoja. Intenta en un minuto.", 502);
  }
  /** Si la hoja es privada, solo se puede leer con la cuenta que la persona haya conectado en Drive. */
  const fromAccount = (id: string): Promise<Buffer> => {
    if (drive.status().state !== "conectado") throw new AppError(PRIVATE, LOCKED);
    return drive.exportSheet(id, MAX_FILE);
  };

  async function openTable(data: Buffer, name: string, wanted: string | null) {
    const tables = (await readTables(data, name)).flatMap((t) => {
      const found = findColumns(t.rows);
      return found ? [{ ...t, ...found }] : [];
    });
    if (!tables.length) throw new AppError("No encontré las columnas de la bitácora. Hacen falta al menos “# Ticket”, “Fecha gestión” y “Estado”.");
    return { tables, table: tables.find((t) => t.name === wanted) ?? tables[0] };
  }

  const changesOf = (plan: LogPlan) => plan.change.map((c) => ({ ticketId: c.entry.ticketId, fechaGestion: c.entry.fechaGestion, fields: c.fields.map((k) => ({ label: LOG_TITLES[k], before: String(c.entry[k]), after: String(c.value[k]) })) }));

  async function preview(data: Buffer, name: string, wanted: string | null, ref: Ref | null): Promise<ImportPreview> {
    const { tables, table } = await openTable(data, name, wanted);
    const { rows, problems, total } = readRows(table, table.header, table.columns);
    const fields = [...table.columns.keys()];
    const plan = planImport(rows, fields, logbook.list());
    pending = { id: randomUUID(), rows, fields, source: name, seen: signature(plan), link: ref && { ...ref, sheet: table.name } };
    return {
      id: pending.id,
      source: name,
      sheet: table.name,
      sheets: tables.map((t) => t.name),
      total,
      same: plan.same,
      add: plan.add.length,
      sample: plan.add.slice(0, 5),
      change: changesOf(plan),
      problems,
    };
  }

  return {
    linked(): LinkedSheet | null {
      const r = link();
      return r && { url: "https://docs.google.com/spreadsheets/d/" + r.id + "/edit", sheet: r.sheet, readAt: r.readAt, window: Boolean(r.window) };
    },
    readFile: (name: string, data: Buffer, sheet: string | null) => preview(data, name, sheet, null),
    /** Lee la hoja conectada, o la del enlace nuevo; el enlace se guarda solo si se pudo leer. */
    async readSheet(url: string | null, sheet: string | null, withWindow: boolean): Promise<ImportPreview> {
      const old = link();
      const id = url ? sheetId(url) : old?.id;
      if (!id) throw new AppError("Conecta primero una hoja de Google.", 409);
      const base: Ref = old?.id === id ? old : { id, sheet: null, readAt: null };
      const ref: Ref = withWindow && !base.window ? { ...base, window: true } : base;
      if (!sheet || last?.id !== id || Date.now() - last.at > REREAD_MS) last = { id, data: await (ref.window ? throughWindow(id) : download(id)), at: Date.now() };
      const result = await preview(last.data, "Hoja de Google", sheet ?? ref.sheet, ref);
      const gid = url && tabId(url);
      // Con una sola pestaña de bitácora, la del enlace es esa.
      if (ref !== old) {
        saveLink(gid && result.sheets.length === 1 ? { ...ref, tab: { name: result.sheet, gid } } : ref);
        db.audit("yo", "Conectó una hoja de Google a la bitácora");
        changed();
      }
      return result;
    },
    /** Relee la hoja y dice qué registros de la bitácora le faltan. `verify`: además, si cambió algo que ya estaba. */
    async compare(verify: boolean): Promise<SheetGap> {
      let ref = link();
      if (!ref) throw new AppError("Conecta primero tu hoja de Google, en Importar.", 409);
      const { id } = ref;
      let data: Buffer;
      try {
        data = await (ref.window ? throughWindow(id) : download(id));
      } catch (e) {
        if (!(e instanceof AppError) || e.status !== LOCKED) throw e;
        data = await throughWindow(id);
        saveLink((ref = { ...ref, window: true }));
      }
      last = { id, data, at: Date.now() };
      const { table } = await openTable(data, "Hoja de Google", ref.sheet);
      const { rows, places, problems } = readRows(table, table.header, table.columns);
      const fields = [...table.columns.keys()];
      const asEntries = (list: LogInput[]) => list.map((r, i): LogEntry => ({ ...r, id: i })).reverse();
      const plan = planImport(logbook.list().reverse(), fields, asEntries(rows));
      const before = verify && compared?.id === id ? planImport(compared.rows, fields, asEntries(rows)) : null;
      const lastRow = table.rows.findLastIndex((r) => r.some((c) => clean(c))) + 1;
      const newest = rows.reduce((d, r) => (r.fechaGestion > d ? r.fechaGestion : d), "");
      compared = { id, sheet: table.name, rows, fields, columns: table.columns, lastRow, capacity: sheetCapacity(data, table.name), gap: dayGap(rows, places) };
      return {
        url: "https://docs.google.com/spreadsheets/d/" + id + "/edit",
        sheet: table.name,
        missing: (plan.add as LogEntry[]).map((e) => ({ ...e, old: e.fechaGestion < newest })),
        different: plan.change.length,
        changes: changesOf(plan),
        direct: ref.tab?.name === table.name,
        altered: before ? [...before.add, ...before.change.map((c) => c.value)].map((e) => ({ ticketId: e.ticketId, fechaGestion: e.fechaGestion })) : [],
        problems: problems.filter((p) => p.skipped).map(({ row, text }) => ({ row, text })),
      };
    },
    /** Filas listas para pegar al final de la hoja, con sus mismas columnas y separación entre días. */
    rowsFor(ids: number[], tabLink: string | null): SheetRows {
      let ref = link();
      if (!ref || !compared || compared.id !== ref.id) throw new AppError("Vuelve a leer tu hoja antes de copiar.", 409);
      const { rows, columns, lastRow, gap } = compared;
      if (tabLink) {
        const gid = tabId(tabLink);
        if (sheetId(tabLink) !== ref.id) throw new AppError("Ese enlace es de otra hoja.");
        if (!gid) throw new AppError("Ese enlace no dice la pestaña. Abre la pestaña “" + compared.sheet + "” y copia la dirección completa, con “gid=”.");
        saveLink((ref = { ...ref, tab: { name: compared.sheet, gid } }));
      }
      const chosen = logbook.list().filter((e) => ids.includes(e.id)).sort((a, b) => a.fechaGestion.localeCompare(b.fechaGestion) || a.id - b.id);
      if (!chosen.length) throw new AppError("Elige al menos un registro.");
      const width = Math.max(...columns.values()) + 1;
      const lines: string[] = [];
      let day = rows.at(-1)?.fechaGestion ?? chosen[0].fechaGestion;
      const start = lastRow + 1 + (chosen[0].fechaGestion === day ? 0 : gap);
      day = chosen[0].fechaGestion;
      for (const e of chosen) {
        if (e.fechaGestion !== day) for (let i = 0; i < gap; i++) lines.push("\t".repeat(width - 1));
        day = e.fechaGestion;
        const cells = Array<string>(width).fill("");
        for (const [k, at] of columns) cells[at] = pasteCell(e[k]);
        lines.push(cells.join("\t"));
      }
      const cell = "A" + start;
      const fits = start + lines.length - 1 <= compared.capacity;
      const tab = ref.tab?.name === compared.sheet ? "?gid=" + ref.tab.gid + (fits ? "&range=" + cell : "") : "";
      pasteUrl = config.google.docs + "/spreadsheets/d/" + ref.id + "/edit" + tab;
      return { text: lines.join("\n"), cell, count: chosen.length, url: pasteUrl, shortOf: fits ? null : compared.capacity };
    },
    /** Abre la hoja con la sesión de la persona, en la celda donde va a pegar. */
    async openForPaste() {
      if (!pasteUrl || !link()?.window) throw new AppError("Copia primero las filas.", 409);
      if (window) throw new AppError("Ya hay una ventana de Google abierta.", 409);
      await closePasting();
      pasting = openForPaste(config.google.login + "?service=wise&continue=" + encodeURIComponent(pasteUrl), profileDir, deps.loginArgs);
    },
    cancelWindow: closeWindow,
    async close() {
      await closeWindow();
      await pasting?.close();
    },
    /** Olvida la hoja y borra la sesión de Google de este equipo. */
    async unlink() {
      await closeWindow();
      await closePasting();
      secrets.delete("bitacora.hoja");
      last = null;
      pasteUrl = null;
      compared = null;
      await rm(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);
      if (pending?.link) pending = null;
      db.audit("yo", "Desconectó la hoja de Google de la bitácora");
      changed();
    },
    apply(id: string, withChanges: boolean) {
      if (pending?.id !== id) throw new AppError("Esa revisión ya no está vigente. Vuelve a leer el archivo.", 409);
      const p = pending;
      const plan = planImport(p.rows, p.fields, logbook.list());
      pending = null;
      if (signature(plan) !== p.seen) throw new AppError("La bitácora cambió mientras revisabas. Vuelve a leer el archivo.", 409);
      logbook.apply(plan, withChanges);
      if (p.link && link()?.id === p.link.id) saveLink({ ...link()!, sheet: p.link.sheet, readAt: new Date().toISOString() });
      const updated = withChanges ? plan.change.length : 0;
      db.audit("yo", "Importó registros a la bitácora", p.source + ": " + plan.add.length + " nuevos, " + updated + " actualizados");
      changed();
      return { added: plan.add.length, updated };
    },
  };
}
