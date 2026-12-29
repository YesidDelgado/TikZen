/**
 * Lee de Radar, el canal con el que Zendesk muestra quién está en un ticket. Su protocolo es público
 * (github.com/zendesk/radar). Solo envía `get`: no anuncia a la persona ni se suscribe, así que no cambia nada.
 */
import { cookieHeader, type Cookie } from "./session.ts";

type Raw = Record<string, unknown>;
/** Lo que hace falta para conectarse como la propia página de Zendesk. Se guarda cifrado. */
export type RadarLink = { url: string; origin: string; cookies: Cookie[]; account: string; identity: Raw };

export class RadarError extends Error {
  /** Zendesk ya no acepta este acceso: hay que volver a activarlo. */
  denied: boolean;
  constructor(message: string, denied = false) {
    super(message);
    this.denied = denied;
  }
}

/** Dirección del canal para WebSocket, o null si no es de Zendesk (o de este equipo, solo en la demostración). */
export function radarUrl(raw: string, demo = false): string | null {
  if (!URL.canParse(raw)) return null;
  const u = new URL(raw);
  const secure = u.protocol === "https:" || u.protocol === "wss:";
  const local = demo && u.hostname === "127.0.0.1";
  if (!u.searchParams.has("EIO") || (!local && (!secure || u.port || !/\.zendesk\.com$/i.test(u.hostname)))) return null;
  // Estos datos son de cada conexión: los de otra no sirven.
  for (const k of ["sid", "t", "j", "b64"]) u.searchParams.delete(k);
  u.searchParams.set("transport", "websocket");
  u.protocol = secure ? "wss:" : "ws:";
  return u.href;
}

/** Mensajes de Radar dentro de lo que viaja por engine.io: por WebSocket, o agrupados cuando va por peticiones. */
export function radarMessages(data: string): Raw[] {
  const packets: string[] = [];
  if (/^\d+:\d/.test(data)) {
    for (let rest = data, m = /^(\d+):/.exec(rest); m; m = /^(\d+):/.exec(rest)) {
      packets.push(rest.slice(m[0].length, m[0].length + Number(m[1])));
      rest = rest.slice(m[0].length + Number(m[1]));
    }
  } else packets.push(...data.split("\x1e"));
  return packets.flatMap((p) => {
    if (!p.startsWith("4{")) return [];
    try {
      return [JSON.parse(p.slice(1)) as Raw];
    } catch {
      return [];
    }
  });
}

/** La cuenta y la identificación que la página de Zendesk pone en sus propios mensajes. */
export function identityOf(m: Raw): { account: string; identity: Raw } | null {
  const account = /^[a-z]+:\/([^/]+)\//i.exec(String(m.to ?? ""))?.[1];
  if (!account) return null;
  const keep = ["auth", "userId", "userType", "accountName", "userData"].filter((k) => m[k] !== undefined);
  return { account, identity: Object.fromEntries(keep.map((k) => [k, m[k]])) };
}

type Waiter = { resolve(v: unknown): void; reject(e: Error): void };
const LOST = "No se pudo llegar al canal de Zendesk.";

export function createRadar(link: RadarLink, { timeoutMs = 8000, idleMs = 60_000 } = {}) {
  let socket: WebSocket | null = null;
  let ready: Promise<WebSocket> | null = null;
  let beat: NodeJS.Timeout | undefined;
  let idle: NodeJS.Timeout | undefined;
  const waiting = new Map<string, Set<Waiter>>();

  function settle(to: string, fn: (w: Waiter) => void) {
    const list = waiting.get(to);
    waiting.delete(to);
    list?.forEach(fn);
  }
  function drop(reason: Error) {
    const old = socket;
    socket = ready = null;
    clearInterval(beat);
    clearTimeout(idle);
    for (const to of [...waiting.keys()]) settle(to, (w) => w.reject(reason));
    old?.close();
  }

  function open(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      // Node acepta encabezados aquí; el tipo que ve TypeScript es el del navegador, que no.
      const options = { headers: { origin: link.origin, cookie: cookieHeader(link.cookies), "user-agent": "TikZen/1.0" } };
      const ws = new WebSocket(link.url, options as unknown as string[]);
      socket = ws;
      const fail = () => {
        clearTimeout(limit);
        reject(new RadarError(LOST));
        if (socket === ws) drop(new RadarError(LOST));
      };
      const limit = setTimeout(() => (fail(), ws.close()), timeoutMs);
      ws.onerror = fail;
      ws.onclose = fail;
      ws.onmessage = (e: MessageEvent) => {
        if (socket !== ws || typeof e.data !== "string") return;
        const kind = e.data[0];
        if (kind === "0") {
          clearTimeout(limit);
          // En la versión 3 de engine.io el latido lo envía el cliente; desde la 4, el servidor.
          const every = Number((JSON.parse(e.data.slice(1)) as Raw).pingInterval) || 25_000;
          if (new URL(link.url).searchParams.get("EIO") === "3") beat = setInterval(() => ws.send("2"), every);
          resolve(ws);
        } else if (kind === "2") ws.send("3" + e.data.slice(1));
        else if (kind === "4") for (const m of radarMessages(e.data)) receive(m);
      };
    });
  }

  function receive(m: Raw) {
    if (m.op === "get") return settle(String(m.to), (w) => w.resolve(m.value));
    if (m.op !== "err") return;
    const to = (m.origin as Raw | undefined)?.to;
    const error = new RadarError("Zendesk ya no acepta este acceso. Actívalo de nuevo.", true);
    for (const t of typeof to === "string" ? [to] : [...waiting.keys()]) settle(t, (w) => w.reject(error));
  }

  return {
    /** Valor actual de un recurso, como `ticket/123`. */
    async get(type: "presence" | "status", name: string): Promise<unknown> {
      const ws = await (ready ??= open());
      clearTimeout(idle);
      idle = setTimeout(() => drop(new RadarError(LOST)), idleMs);
      const to = type + ":/" + link.account + "/" + name;
      return new Promise((resolve, reject) => {
        // Sin respuesta la conexión se da por muerta (el equipo pudo suspenderse): la próxima lectura abre otra.
        const limit = setTimeout(() => drop(new RadarError("Zendesk no respondió quién está en el ticket.")), timeoutMs);
        const w: Waiter = { resolve: (v) => (clearTimeout(limit), resolve(v)), reject: (e) => (clearTimeout(limit), reject(e)) };
        const list = waiting.get(to) ?? new Set<Waiter>();
        waiting.set(to, list.add(w));
        ws.send("4" + JSON.stringify({ op: "get", to, ...(type === "presence" ? { options: { version: 2 } } : {}), ...link.identity }));
      });
    },
    close: () => drop(new RadarError(LOST)),
  };
}
export type Radar = ReturnType<typeof createRadar>;
