/** Acceso al servidor local y datos en vivo. */
import { useEffect, useSyncExternalStore } from "react";
import type { ChatEvent, Notice } from "../../shared/types.ts";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function send(method: string, url: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { "x-docum": "1", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("TikZen no responde. Revisa que su ventana siga abierta.", 0);
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(json.error ?? "Error " + res.status, res.status);
  }
  return res;
}

export async function api<T = unknown>(method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown): Promise<T> {
  const payload = method === "GET" || method === "DELETE" ? undefined : (body ?? {});
  return (await (await send(method, url, payload)).json()) as T;
}

/** Por qué no cargó una imagen: el navegador no lo dice, el servidor sí. */
export const imageProblem = (url: string): Promise<string> =>
  send("GET", url).then(
    () => "Llegó, pero el navegador no pudo mostrarla.",
    (e: Error) => e.message,
  );

/** Turno del asistente: entrega cada evento apenas llega. */
export async function chatStream(url: string, body: unknown, onEvent: (e: ChatEvent) => void): Promise<void> {
  const reader = (await send("POST", url, body)).body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) if (line) onEvent(JSON.parse(line) as ChatEvent);
  }
}

// ---------- recursos compartidos que se actualizan solos ----------
export type Topic = "tickets" | "propuestas" | "avisos" | "estado" | "bitacora" | "chat" | "gestion" | "recordatorios";
type Snapshot = { data: unknown; error: string | null; loading: boolean };
type Resource = { snap: Snapshot; topics: Topic[]; subs: Set<() => void>; seq: number };
const resources = new Map<string, Resource>();
const EMPTY: Snapshot = { data: undefined, error: null, loading: true };

function refresh(url: string) {
  const r = resources.get(url);
  if (!r) return;
  const seq = ++r.seq;
  const put = (snap: Snapshot) => {
    if (seq !== r.seq) return; // llegó una respuesta más nueva
    r.snap = snap;
    for (const f of r.subs) f();
  };
  api("GET", url).then(
    (data) => put({ data, error: null, loading: false }),
    (e: Error) => put({ data: r.snap.data, error: e.message, loading: false }),
  );
}

export function useApi<T>(url: string | null, ...topics: Topic[]) {
  const key = url ?? "";
  if (url && !resources.has(url)) resources.set(url, { snap: EMPTY, topics, subs: new Set(), seq: 0 });
  const snap = useSyncExternalStore(
    (f) => {
      const r = resources.get(key);
      r?.subs.add(f);
      return () => void r?.subs.delete(f);
    },
    () => resources.get(key)?.snap ?? EMPTY,
  );
  useEffect(() => {
    if (url) refresh(url);
  }, [url]);
  return { ...(snap as { data: T | undefined; error: string | null; loading: boolean }), reload: () => refresh(key) };
}

const refreshTopic = (topic: Topic | null) => {
  for (const [url, r] of resources) if (r.subs.size && (topic === null || r.topics.includes(topic))) refresh(url);
};

/** Escucha los cambios del servidor; al reconectar, actualiza todo por si se perdió algo. */
export function listen(onNotice: (n: Notice) => void): () => void {
  const source = new EventSource("/api/eventos");
  let opened = false;
  source.onopen = () => {
    if (opened) refreshTopic(null);
    opened = true;
  };
  source.onmessage = (m: MessageEvent<string>) => {
    const e = JSON.parse(m.data) as { type: "cambio"; what: Topic } | { type: "aviso"; notice: Notice };
    if (e.type === "aviso") {
      refreshTopic("avisos");
      onNotice(e.notice);
    } else refreshTopic(e.what);
  };
  return () => source.close();
}
