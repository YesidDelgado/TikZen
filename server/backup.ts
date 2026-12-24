/**
 * Copias de la bitácora en este equipo: una al empezar cada día y otra justo antes de importar o restaurar. Protegen de
 * un error o un borrado, no de un daño del disco.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BackupState, LogBackup, LogInput } from "../shared/types.ts";
import type { Db } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import { checkLogInput, type Logbook } from "./logbook.ts";

const NAME = /^bitacora-\d{4}-\d{2}-\d{2}(-antes-\d{6})?\.json$/;
const KEEP = { diaria: 30, antes: 10 };
type Copy = { version: 1; savedAt: string; entries: LogInput[] };

export function createBackup(deps: { dataDir: string; db: Db; logbook: Logbook }) {
  const { db, logbook } = deps;
  const folder = path.join(deps.dataDir, "respaldos");
  let error: string | null = null;
  const kindOf = (name: string): LogBackup["kind"] => (name.includes("-antes-") ? "antes" : "diaria");
  const names = () => (existsSync(folder) ? readdirSync(folder).filter((n) => NAME.test(n)).sort().reverse() : []);
  // De la más vieja a la más nueva, para que al restaurar queden en el mismo orden.
  const current = (): LogInput[] => logbook.list().reverse().map(({ id: _id, ...e }) => e);

  function open(name: string): Copy {
    if (!NAME.test(name) || !existsSync(path.join(folder, name))) throw new AppError("Esa copia no existe.", 404);
    try {
      const copy = JSON.parse(readFileSync(path.join(folder, name), "utf8")) as Copy;
      if (copy.version !== 1 || !Array.isArray(copy.entries)) throw new Error();
      return { ...copy, entries: copy.entries.map((e) => checkLogInput(e, true)) };
    } catch {
      throw new AppError("Esa copia está dañada y no se puede usar.");
    }
  }

  function save(name: string, entries: LogInput[]) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file = path.join(folder, name);
    // Primero en un archivo aparte: si se corta a la mitad, no queda una copia incompleta con buen nombre.
    writeFileSync(file + ".tmp", JSON.stringify({ version: 1, savedAt: new Date().toISOString(), entries } satisfies Copy), { mode: 0o600 });
    renameSync(file + ".tmp", file);
    for (const kind of ["diaria", "antes"] as const) for (const old of names().filter((n) => kindOf(n) === kind).slice(KEEP[kind])) rmSync(path.join(folder, old), { force: true });
  }

  /** Copia de lo que hay ahora. Falla en voz alta: quien la pide va a cambiar la bitácora. */
  function before() {
    const entries = current();
    const now = new Date();
    if (entries.length) save("bitacora-" + now.toLocaleDateString("sv-SE") + "-antes-" + now.toLocaleTimeString("sv-SE").replaceAll(":", "") + ".json", entries);
  }

  return {
    before,
    /** Una por día, con lo que había al empezar. Si no se puede, TikZen sigue y lo dice en Ajustes. */
    daily() {
      try {
        const name = "bitacora-" + new Date().toLocaleDateString("sv-SE") + ".json";
        if (existsSync(path.join(folder, name))) return;
        const entries = current();
        if (entries.length) save(name, entries);
        error = null;
      } catch (e) {
        error = errorText(e);
      }
    },
    state(): BackupState {
      const list = names().flatMap((name): LogBackup[] => {
        try {
          const { savedAt, entries } = open(name);
          return [{ name, kind: kindOf(name), savedAt, count: entries.length }];
        } catch {
          return [];
        }
      });
      return { list: list.sort((a, b) => b.savedAt.localeCompare(a.savedAt)), folder, error };
    },
    /** Deja la bitácora como estaba en esa copia. Antes guarda otra de lo que hay ahora, para poder volver. */
    restore(name: string): { count: number } {
      const { entries } = open(name);
      before();
      logbook.replaceAll(entries);
      db.audit("yo", "Restauró una copia de la bitácora", name + ": " + entries.length + (entries.length === 1 ? " registro" : " registros"));
      return { count: entries.length };
    },
  };
}
