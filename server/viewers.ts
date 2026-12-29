/**
 * Quién tiene abierto un ticket en Zendesk y si lo está editando. Solo lee, y va aparte de la conexión: si falla, los
 * tickets siguen igual. Se activa una vez, cuando la persona lo pide.
 */
import path from "node:path";
import type { Viewer, Viewers } from "../shared/types.ts";
import type { Config } from "./config.ts";
import type { Connection } from "./connection.ts";
import type { Db, Secrets } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import { findRadar } from "./zendesk/radar-window.ts";
import { createRadar, type Radar, type RadarLink } from "./zendesk/radar.ts";

const SECRET = "zendesk.presencia";
const CONFIRMED = "presencia.confirmada";
type Raw = Record<string, unknown>;
type Saved = { userId: number; baseUrl: string; link: RadarLink };
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** Qué hace una persona, según el estado que publica su página: `{"states":{"edited":…,"focused":…}}`. */
function modeOf(value: unknown): Viewer["mode"] {
  let v = value;
  try {
    if (typeof v === "string") v = JSON.parse(v);
  } catch {
    return "abierto";
  }
  const s = isObject(v) && isObject(v.states) ? v.states : null;
  if (!s) return "abierto";
  // Quien dejó el ticket en otra pestaña no lo está editando, aunque tenga algo escrito.
  return s.focused === false ? "ausente" : s.edited === true ? "editando" : "viendo";
}
const ORDER: Viewer["mode"][] = ["editando", "viendo", "abierto", "ausente"];

export function createViewers(deps: { config: Config; db: Db; secrets: Secrets; connection: Connection; loginArgs?: string[] }) {
  const { config, db, secrets, connection } = deps;
  let radar: Radar | null = null;
  let running: { abort: AbortController; done: Promise<void> } | null = null;
  let problem: string | null = null;
  const names = new Map<number, string>();

  /** El acceso guardado, solo si es de la persona y la cuenta conectadas. */
  function saved(): Saved | null {
    const raw = secrets.get(SECRET);
    const s = raw ? (JSON.parse(raw) as Saved) : null;
    const now = connection.status();
    return s && s.userId === now.user?.id && s.baseUrl === now.baseUrl ? s : null;
  }
  function use(link: RadarLink) {
    radar?.close();
    radar = null;
    names.clear();
    db.setSetting(CONFIRMED, false);
    secrets.set(SECRET, JSON.stringify({ userId: connection.user().id, baseUrl: connection.status().baseUrl, link } satisfies Saved));
  }

  async function people(from: Radar, ticketId: number): Promise<Viewer[]> {
    const me = connection.user().id;
    const [present, doing] = await Promise.all([from.get("presence", "ticket/" + ticketId), from.get("status", "ticket/" + ticketId).catch(() => null)]);
    if (!isObject(present)) return [];
    if (Object.keys(present).length) db.setSetting(CONFIRMED, true);
    const list: { id: number; value: unknown }[] = [];
    for (const [key, value] of Object.entries(present)) {
      const id = Number(key);
      const type = isObject(value) ? value.userType : value;
      if (!Number.isSafeInteger(id) || id <= 0 || id === me || type === 0) continue; // 0: un solicitante
      list.push({ id, value });
    }
    const unknown = list.map((x) => x.id).filter((id) => !names.has(id));
    if (unknown.length) for (const [id, name] of await connection.client.userNames(unknown).catch(() => new Map<number, string>())) if (name) names.set(id, name);
    return list
      .map(({ id, value }) => {
        const own = isObject(value) && isObject(value.clients) ? Object.values(value.clients).find((c): c is Raw => isObject(c) && typeof c.name === "string") : undefined;
        return { id, name: names.get(id) ?? (own?.name as string | undefined) ?? "Agente " + id, mode: modeOf(isObject(doing) ? doing[String(id)] : undefined) };
      })
      .sort((a, b) => ORDER.indexOf(a.mode) - ORDER.indexOf(b.mode) || a.name.localeCompare(b.name, "es"));
  }

  const result = (state: Viewers["state"], message: string | null = null, list: Viewer[] = []): Viewers => ({ state, message, people: list, confirmed: db.getSetting<boolean>(CONFIRMED) === true });

  async function cancel() {
    running?.abort.abort();
    await running?.done;
  }

  return {
    async read(ticketId: number): Promise<Viewers> {
      if (connection.user().role === "end-user") throw new AppError("Hace falta una cuenta de agente.", 403);
      if (running) return result("activando");
      const s = saved();
      if (!s) return result(problem ? "fallo" : "sin-activar", problem);
      try {
        return result("listo", null, await people((radar ??= createRadar(s.link)), ticketId));
      } catch (e) {
        return result("fallo", errorText(e));
      }
    },

    /** Abre la ventana de Zendesk, averigua el canal y comprueba que se deje leer antes de guardarlo. */
    activate(ticketId: number) {
      const user = connection.user();
      if (user.role === "end-user") throw new AppError("Hace falta una cuenta de agente.", 403);
      if (running) throw new AppError("Ya se está activando.", 409);
      const { baseUrl, login } = connection.status();
      if (login.running) throw new AppError("Termina primero de conectar Zendesk en la otra ventana.", 409);
      const abort = new AbortController();
      problem = null;
      const done = findRadar({
        baseUrl,
        profileDir: path.join(config.dataDir, "navegador"),
        demo: config.demo,
        signal: abort.signal,
        extraArgs: deps.loginArgs,
        async whose(cookies) {
          const who = await connection.client.me({ kind: "cookies", baseUrl, cookies, method: "ventana", savedAt: new Date().toISOString() }).catch((e: unknown) => {
            if ((e as { kind?: string }).kind === "sesion") return null;
            throw e;
          });
          return !who ? "nadie" : who.id === user.id ? "suya" : "otra";
        },
      })
        .then(async (link) => {
          const probe = createRadar(link);
          try {
            await probe.get("presence", "ticket/" + ticketId);
          } finally {
            probe.close();
          }
          if (abort.signal.aborted) return;
          use(link);
          db.audit("yo", "Activó ver quién está en un ticket", "Solo lee: no te anuncia ni cambia nada en Zendesk");
        })
        .catch((e: unknown) => {
          if (!abort.signal.aborted) problem = errorText(e);
        })
        .finally(() => {
          running = null;
        });
      running = { abort, done };
    },

    use,
    cancel,
    /** Al desconectar Zendesk se borra también este acceso. */
    async forget() {
      await cancel();
      radar?.close();
      radar = null;
      problem = null;
      names.clear();
      secrets.delete(SECRET);
      db.setSetting(CONFIRMED, false);
    },
    async close() {
      await cancel();
      radar?.close();
    },
  };
}
