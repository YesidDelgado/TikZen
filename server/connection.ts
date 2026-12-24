/** Conexión con Zendesk: conectar, estado y desconectar. Es el único dueño de la sesión guardada. */
import { rm } from "node:fs/promises";
import path from "node:path";
import type { AssignAgent, AssignGroup, StatusOption, ZendeskStatus } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import { checkZendeskUrl, type Config } from "./config.ts";
import type { Db, Secrets } from "./db.ts";
import { AppError, errorText } from "./errors.ts";
import { forgetReturned } from "./managed.ts";
import type { Notices } from "./notices.ts";
import { createZendesk, ZendeskError, type Me } from "./zendesk/client.ts";
import { loginWithWindow } from "./zendesk/login.ts";
import { parsePastedSession, type ZendeskSession } from "./zendesk/session.ts";

const SECRET = "zendesk.sesion";
const STATUSES_EVERY_MS = 3_600_000;
/** Grupos y agentes cambian poco: se recuerdan un rato para no pedirlos con cada ticket. */
const PEOPLE_EVERY_MS = 15 * 60_000;

export function createConnection(deps: { config: Config; db: Db; secrets: Secrets; bus: Bus; notices: Notices; onConnected(): void; loginArgs?: string[] }) {
  const { config, db, secrets, bus, notices } = deps;
  let session: ZendeskSession | null = null;
  const saved = secrets.get(SECRET);
  if (saved) session = JSON.parse(saved) as ZendeskSession;
  let me: Me | null = session ? db.getSetting<Me>("zendesk.usuario") : null;
  let state: ZendeskStatus["state"] = session ? "conectado" : "sin-conectar";
  let message: string | null = null;
  let login: { abort: AbortController; done: Promise<void> } | null = null;
  let loginMessage: string | null = null;
  let statuses: StatusOption[] = db.getSetting<StatusOption[]>("zendesk.estados") ?? [];
  let statusesAt = 0;
  const people = new Map<string, { at: number; list: Promise<AssignGroup[] | AssignAgent[]> }>();
  function remember<T extends AssignGroup | AssignAgent>(key: string, read: () => Promise<T[]>): Promise<T[]> {
    const old = people.get(key);
    if (old && Date.now() - old.at < PEOPLE_EVERY_MS) return old.list as Promise<T[]>;
    const list = read();
    people.set(key, { at: Date.now(), list });
    list.catch(() => people.delete(key));
    return list;
  }

  const save = (s: ZendeskSession) => {
    session = s;
    secrets.set(SECRET, JSON.stringify(s));
  };
  const client = createZendesk({ session: () => session, saveSession: save, statuses: () => statuses });
  const changed = () => bus.emit({ type: "cambio", what: "estado" });

  /** Comprueba la sesión nueva antes de guardarla. */
  async function adopt(next: ZendeskSession): Promise<Me> {
    let user: Me;
    try {
      user = await client.me(next);
    } catch (e) {
      const expired = e instanceof ZendeskError && e.kind === "sesion";
      throw new AppError(expired ? "Zendesk no reconoce esa sesión. Ábrela de nuevo en tu navegador y vuelve a copiarla." : errorText(e), 502);
    }
    const other = me && me.id !== user.id;
    save(next);
    client.resetToken();
    statusesAt = 0;
    people.clear();
    me = user;
    state = "conectado";
    message = null;
    db.setSetting("zendesk.usuario", user);
    db.setSetting("zendesk.url", next.baseUrl);
    if (other) {
      db.clearTickets();
      forgetReturned(db);
      db.setSetting("sync.primera", null);
    }
    notices.forget("sesion-vencida");
    db.audit("yo", "Conectó Zendesk", next.kind === "oauth" ? "Token OAuth" : next.method === "ventana" ? "Inicio de sesión por ventana" : "Sesión pegada");
    changed();
    deps.onConnected();
    return user;
  }

  const baseUrl = () => session?.baseUrl ?? db.getSetting<string>("zendesk.url") ?? config.zendeskUrl;
  const target = (raw?: string) => {
    try {
      return checkZendeskUrl(raw || baseUrl(), config.demo);
    } catch (e) {
      throw new AppError(errorText(e));
    }
  };
  const now = () => new Date().toISOString();

  return {
    client,
    status: (): ZendeskStatus => ({
      baseUrl: baseUrl(),
      state,
      method: session ? (session.kind === "oauth" ? "oauth" : session.method) : null,
      user: me && session ? { id: me.id, name: me.name, email: me.email, role: me.role } : null,
      message,
      connectedAt: session?.savedAt ?? null,
      login: { running: login !== null, message: loginMessage },
      statuses,
    }),
    statuses: () => statuses,
    groups: () => remember("grupos", () => client.assignableGroups()),
    agents: (groupId: number) => remember("grupo:" + groupId, () => client.groupAgents(groupId)),
    /** Vuelve a leer los estados propios de la cuenta, a lo sumo una vez por hora. */
    async refreshStatuses(user: Me) {
      if (Date.now() - statusesAt < STATUSES_EVERY_MS) return;
      statuses = await client.statuses(user);
      statusesAt = Date.now();
      db.setSetting("zendesk.estados", statuses);
      changed();
    },

    /** La persona conectada, o un error claro si no hay sesión. */
    user(): Me {
      if (!session || !me) throw new AppError("Conecta Zendesk primero, en Conexiones.", 409);
      return me;
    },
    connected: () => session !== null && state !== "vencida",

    startWindowLogin(rawUrl?: string) {
      if (login) throw new AppError("Ya hay una ventana de inicio de sesión abierta.", 409);
      const url = target(rawUrl);
      const abort = new AbortController();
      loginMessage = "Inicia sesión en la ventana que se abrió. Se cierra sola al terminar.";
      const asSession = (cookies: { name: string; value: string }[]): ZendeskSession => ({ kind: "cookies", baseUrl: url, cookies, method: "ventana", savedAt: now() });
      const done = loginWithWindow({
        baseUrl: url,
        profileDir: path.join(config.dataDir, "navegador"),
        signal: abort.signal,
        extraArgs: deps.loginArgs,
        verify: async (cookies) => Boolean(await client.me(asSession(cookies))),
      })
        .then(async (cookies) => {
          await adopt(asSession(cookies));
          loginMessage = null;
        })
        .catch((e: unknown) => {
          loginMessage = errorText(e);
        })
        .finally(() => {
          login = null;
          changed();
        });
      login = { abort, done };
      changed();
    },
    async cancelWindowLogin() {
      login?.abort.abort();
      await login?.done;
    },

    async connectPasted(text: string, rawUrl?: string) {
      const url = target(rawUrl);
      let next: ZendeskSession;
      try {
        next = { kind: "cookies", baseUrl: url, cookies: parsePastedSession(text, url), method: "pegado", savedAt: now() };
      } catch (e) {
        throw new AppError(errorText(e));
      }
      return adopt(next);
    },
    async connectToken(token: string, rawUrl?: string) {
      const clean = token.trim();
      if (!/^[!-~]{10,400}$/.test(clean)) throw new AppError("Ese token no parece válido.");
      return adopt({ kind: "oauth", baseUrl: target(rawUrl), token: clean, savedAt: now() });
    },

    async disconnect() {
      login?.abort.abort();
      await login?.done;
      session = null;
      me = null;
      state = "sin-conectar";
      message = null;
      loginMessage = null;
      client.resetToken();
      statuses = [];
      statusesAt = 0;
      people.clear();
      secrets.delete(SECRET);
      db.setSetting("zendesk.estados", null);
      db.setSetting("zendesk.usuario", null);
      db.setSetting("sync.primera", null);
      db.clearTickets();
      forgetReturned(db);
      await rm(path.join(config.dataDir, "navegador"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
      db.audit("yo", "Desconectó Zendesk", "Se borraron la sesión, el perfil del navegador y los tickets guardados");
      changed();
      bus.emit({ type: "cambio", what: "tickets" });
    },

    /** Registra el resultado de una llamada: detecta la sesión vencida y avisa una sola vez. */
    noteError(e: unknown) {
      if (!(e instanceof ZendeskError)) return;
      const next = e.kind === "sesion" ? "vencida" : e.kind === "red" || e.kind === "servidor" ? "error" : state;
      if (next === state && e.kind !== "sesion" && e.kind !== "red" && e.kind !== "servidor") return;
      if (e.kind === "sesion" && session) {
        notices.add({ kind: "sesion", level: "critico", title: "Tu sesión de Zendesk venció", body: "Vuelve a conectarla en Conexiones para seguir recibiendo novedades.", dedupe: "sesion-vencida" });
      }
      if (next !== state || message !== e.message) {
        state = session ? next : "sin-conectar";
        message = e.message;
        changed();
      }
    },
    noteOk() {
      if (!session || (state === "conectado" && !message)) return;
      state = "conectado";
      message = null;
      notices.forget("sesion-vencida");
      changed();
    },
    async close() {
      login?.abort.abort();
      await login?.done;
    },
  };
}
export type Connection = ReturnType<typeof createConnection>;
