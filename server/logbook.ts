/** Bitácora: el registro propio de gestión de tickets, con las mismas columnas de la hoja de seguimiento. */
import { filterLog, NO_FILTER, type LogFilter } from "../shared/logstats.ts";
import type { LogEntry, LogInput } from "../shared/types.ts";
import type { Db } from "./db.ts";
import { AppError } from "./errors.ts";

const COLS = [
  ["sprint", "sprint", "Sprint"],
  ["fechaGestion", "fecha_gestion", "Fecha gestión"],
  ["fechaInicio", "fecha_inicio", "Fecha Inicio"],
  ["fechaFin", "fecha_fin", "Fecha Fin"],
  ["responsable", "responsable", "Responsable"],
  ["requerimiento", "requerimiento", "Requerimiento"],
  ["area", "area", "AREA"],
  ["ticketId", "ticket_id", "# Ticket"],
  ["observacion", "observacion", "Observación"],
  ["estado", "estado", "Estado"],
] as const satisfies readonly (readonly [keyof LogInput, string, string])[];

/** Largo máximo de cada texto, igual al escribir y al importar. */
export const LOG_LIMITS = { sprint: 40, fechaGestion: 10, fechaInicio: 10, fechaFin: 10, responsable: 200, requerimiento: 4000, area: 100, observacion: 4000, estado: 80 } as const satisfies Record<Exclude<keyof LogInput, "ticketId">, number>;
export const LOG_TITLES = Object.fromEntries(COLS.map(([k, , title]) => [k, title])) as Record<keyof LogInput, string>;

const DATE_FIELDS = ["fechaGestion", "fechaInicio", "fechaFin"] as const;
/** Marca UTF-8 para que Excel lea bien las tildes. */
const BOM = String.fromCharCode(0xfeff);

/** "2026-12-24" como "24/12/2026". */
export const dayText = (day: string) => day.split("-").reverse().join("/");
/** Al importar se acepta un inicio posterior al fin: así está en la hoja y la persona lo corrige después. */
export function checkLogInput(raw: LogInput, imported = false): LogInput {
  if (!Number.isSafeInteger(raw.ticketId) || raw.ticketId <= 0) throw new AppError("El número de ticket no es válido.");
  for (const f of DATE_FIELDS) {
    if (raw[f] && (!/^\d{4}-\d{2}-\d{2}$/.test(raw[f]) || Number.isNaN(Date.parse(raw[f])))) throw new AppError("Las fechas van como AAAA-MM-DD.");
  }
  if (!raw.fechaGestion) throw new AppError("Falta la fecha de gestión.");
  if (!imported && raw.fechaInicio && raw.fechaFin && raw.fechaInicio > raw.fechaFin) throw new AppError("La fecha de inicio es posterior a la de fin.");
  if (!raw.estado.trim()) throw new AppError("Falta el estado.");
  return Object.fromEntries(COLS.map(([k]) => [k, k === "ticketId" ? raw.ticketId : String(raw[k]).trim()])) as LogInput;
}

/** Una celda que empieza como fórmula se guarda como texto para que Excel no la ejecute. */
const cell = (v: string, separator: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
  return /["\r\n]/.test(safe) || safe.includes(separator) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};

/** Los espacios y saltos de línea no cuentan como cambio: una hoja de cálculo puede alterarlos. */
export const oneLine = (v: string | number) => String(v).replace(/\s+/g, " ").trim();

/** Lo que haría una importación: registros nuevos, los que cambian y cuántos ya estaban iguales. Nunca borra. */
export type LogPlan = { add: LogInput[]; change: { entry: LogEntry; value: LogInput; fields: (keyof LogInput)[] }[]; same: number };

/** Compara solo las columnas que trae el archivo. El mismo ticket con la misma fecha de gestión es el mismo registro. */
export function planImport(rows: LogInput[], fields: (keyof LogInput)[], existing: LogEntry[]): LogPlan {
  const keyOf = (e: LogInput) => e.ticketId + "|" + e.fechaGestion;
  const pool = new Map<string, LogEntry[]>();
  for (const e of existing.toReversed()) pool.set(keyOf(e), [...(pool.get(keyOf(e)) ?? []), e]);
  const differs = (e: LogEntry, r: LogInput) => fields.filter((k) => oneLine(e[k]) !== oneLine(r[k]));
  // Primero salen los iguales: con varios registros del mismo día, solo se comparan los que de verdad cambiaron.
  const rest = rows.filter((r) => {
    const list = pool.get(keyOf(r)) ?? [];
    const i = list.findIndex((e) => !differs(e, r).length);
    if (i < 0) return true;
    list.splice(i, 1);
    return false;
  });
  const plan: LogPlan = { add: [], change: [], same: rows.length - rest.length };
  for (const r of rest) {
    const entry = pool.get(keyOf(r))?.shift();
    if (!entry) plan.add.push(r);
    else {
      const { id: _id, ...old } = entry;
      const changed = differs(entry, r);
      plan.change.push({ entry, fields: changed, value: { ...old, ...Object.fromEntries(changed.map((k) => [k, r[k]])) } });
    }
  }
  return plan;
}

export function createLogbook(db: Db) {
  const { sql } = db;
  const toEntry = (r: Record<string, unknown>) => ({ id: Number(r.id), ...Object.fromEntries(COLS.map(([k, c]) => [k, k === "ticketId" ? Number(r[c]) : String(r[c])])) }) as LogEntry;
  const values = (e: LogInput) => COLS.map(([k]) => e[k]);
  const list = (): LogEntry[] => (sql.prepare("SELECT * FROM log_entries ORDER BY fecha_gestion DESC, id DESC").all() as Record<string, unknown>[]).map(toEntry);
  const insert = (e: LogInput): LogEntry =>
    toEntry(sql.prepare("INSERT INTO log_entries(" + COLS.map(([, c]) => c).join(",") + ") VALUES(" + COLS.map(() => "?").join(",") + ") RETURNING *").get(...values(e)) as Record<string, unknown>);
  const replace = (id: number, e: LogInput): LogEntry => {
    const row = sql.prepare("UPDATE log_entries SET " + COLS.map(([, c]) => c + "=?").join(",") + " WHERE id=? RETURNING *").get(...values(e), id) as Record<string, unknown> | undefined;
    if (!row) throw new AppError("Ese registro ya no existe.", 404);
    return toEntry(row);
  };
  /** Un ticket tiene un solo registro por día. Solo una hoja importada puede traer más. */
  const sameDay = (e: Pick<LogInput, "ticketId" | "fechaGestion">) => list().find((x) => x.ticketId === e.ticketId && x.fechaGestion === e.fechaGestion);
  const refuse = (e: LogInput) => new AppError("El ticket " + e.ticketId + " ya tiene un registro del " + dayText(e.fechaGestion) + ". Actualiza ese en vez de crear otro.", 409);
  return {
    list,
    sameDay,
    add(raw: LogInput) {
      const e = checkLogInput(raw);
      if (sameDay(e)) throw refuse(e);
      return insert(e);
    },
    update(id: number, raw: LogInput) {
      const e = checkLogInput(raw);
      const old = list().find((x) => x.id === id);
      if (old && (old.ticketId !== e.ticketId || old.fechaGestion !== e.fechaGestion) && sameDay(e)) throw refuse(e);
      return replace(id, e);
    },
    /** Todo o nada. */
    apply(plan: LogPlan, withChanges: boolean) {
      sql.exec("BEGIN");
      try {
        for (const e of plan.add) insert(e);
        if (withChanges) for (const c of plan.change) replace(c.entry.id, c.value);
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
    /** Cambia toda la bitácora por esta lista. Todo o nada. */
    replaceAll(entries: LogInput[]) {
      sql.exec("BEGIN");
      try {
        sql.exec("DELETE FROM log_entries");
        for (const e of entries) insert(e);
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
    remove: (id: number) => void sql.prepare("DELETE FROM log_entries WHERE id=?").run(id),
    /** CSV con punto y coma: Excel en español lo abre directamente en columnas. */
    csv(filter: Partial<LogFilter> = {}, separator = ";"): string {
      const rows = filterLog(list(), { ...NO_FILTER, ...filter }).reverse();
      return BOM + [COLS.map(([, , title]) => title), ...rows.map((e) => COLS.map(([k]) => cell(String(e[k]), separator)))].map((r) => r.join(separator)).join("\r\n") + "\r\n";
    },
  };
}
export type Logbook = ReturnType<typeof createLogbook>;
