/**
 * Averigua a qué canal se conecta la página de Zendesk de esta cuenta. Abre la misma ventana del inicio de sesión y
 * mira la conexión que la propia página hace: la dirección no está publicada y cambia de una cuenta a otra.
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import type { Readable, Writable } from "node:stream";
import { connectPipe, findBrowser } from "./login.ts";
import { identityOf, radarMessages, radarUrl, type RadarLink } from "./radar.ts";
import { domainMatches, sessionCookies, type Cookie } from "./session.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type RadarWindowOptions = {
  baseUrl: string;
  profileDir: string;
  demo: boolean;
  /** Si estas cookies son de la persona conectada, de otra, o todavía de nadie. */
  whose(cookies: Cookie[]): Promise<"suya" | "otra" | "nadie">;
  signal: AbortSignal;
  /** Cuánto se espera el canal cuando ya hay sesión. */
  channelMs?: number;
  /** Solo pruebas. */
  extraArgs?: string[];
};

export async function findRadar(o: RadarWindowOptions): Promise<RadarLink> {
  const exe = findBrowser();
  if (!exe) throw new Error("No encontré Chrome ni Edge.");
  await mkdir(o.profileDir, { recursive: true, mode: 0o700 });
  const child = spawn(
    exe,
    ["--user-data-dir=" + o.profileDir, "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-blink-features=AutomationControlled", ...(o.extraArgs ?? []), "about:blank"],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: false },
  );
  let closed = false;
  const kill = () => void child.kill();
  process.once("exit", kill);

  /** Conexiones abiertas por la página, y lo que ya se sabe de cada una. */
  const sockets = new Map<string, string>();
  const found = new Map<string, { account: string; identity: Record<string, unknown> }>();
  const learn = (url: string | null, data: unknown) => {
    if (!url || typeof data !== "string") return;
    for (const m of radarMessages(data)) {
      const id = identityOf(m);
      // Vale más un mensaje con identificación que uno sin ella.
      if (id && (id.identity.auth !== undefined || !found.has(url))) found.set(url, id);
    }
  };
  let started = false;
  const pipe = connectPipe(child.stdio[3] as Writable, child.stdio[4] as Readable, (method, p, sessionId) => {
    if (method === "Target.attachedToTarget") {
      const session = p.sessionId as string;
      const quiet = (m: string, params: object = {}) => pipe.send(m, params, session).catch(() => undefined);
      void quiet("Network.enable");
      void quiet("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      void quiet("Runtime.runIfWaitingForDebugger");
      if (!started && (p.targetInfo as { type: string }).type === "page") {
        started = true;
        void quiet("Page.navigate", { url: o.baseUrl + "/agent" });
      }
    } else if (method === "Network.webSocketCreated") {
      const url = radarUrl(String(p.url), o.demo);
      if (url) sockets.set(sessionId + ":" + String(p.requestId), url);
    } else if (method === "Network.webSocketFrameSent") {
      learn(sockets.get(sessionId + ":" + String(p.requestId)) ?? null, (p.response as { payloadData?: string }).payloadData);
    } else if (method === "Network.requestWillBeSent") {
      const r = p.request as { url: string; postData?: string };
      if (r.postData) learn(radarUrl(r.url, o.demo), r.postData);
    }
  });
  const end = (reason: string) => {
    closed = true;
    pipe.dispose(reason);
  };
  child.once("error", () => end("No se pudo abrir el navegador."));
  child.once("exit", () => end("El navegador se cerró."));

  const deadline = Date.now() + 10 * 60_000;
  let channelBy = Infinity;
  let tried = "";
  try {
    await pipe.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    while (Date.now() < deadline) {
      if (o.signal.aborted) throw new Error("Cancelaste la activación.");
      if (closed) throw new Error("La ventana se cerró antes de terminar.");
      const all = (await pipe.send<{ cookies: (Cookie & { domain: string })[] }>("Storage.getCookies").catch(() => null))?.cookies ?? [];
      const cookiesFor = (url: string) => sessionCookies(all.filter((c) => domainMatches(c.domain, new URL(url).hostname)).map(({ name, value }) => ({ name, value })));
      if (channelBy === Infinity) {
        const mine = cookiesFor(o.baseUrl);
        const print = JSON.stringify(mine);
        if (mine.length && print !== tried) {
          const who = await o.whose(mine).catch(() => null);
          if (who === "otra") throw new Error("En esa ventana entró otra cuenta de Zendesk. Usa la misma que conectaste en TikZen.");
          if (who) tried = print;
          if (who === "suya") channelBy = Date.now() + (o.channelMs ?? 60_000);
        }
      } else {
        const [url, id] = [...found].find(([, x]) => x.identity.auth !== undefined) ?? (Date.now() > channelBy - (o.channelMs ?? 60_000) + 5000 ? [...found][0] : undefined) ?? [];
        if (url && id) return { url, origin: new URL(o.baseUrl).origin, cookies: cookiesFor(url), ...id };
        if (Date.now() > channelBy) throw new Error("Zendesk no abrió el canal que muestra quién está en un ticket. Puede que tu plan no lo incluya o que tu red lo bloquee.");
      }
      await wait(500);
    }
    throw new Error("Se agotó el tiempo para entrar a Zendesk.");
  } finally {
    if (!closed) {
      await Promise.race([pipe.send("Browser.close").catch(() => undefined), wait(3000)]);
      for (let i = 0; i < 30 && !closed; i++) await wait(100);
      if (!closed) kill();
    }
    process.off("exit", kill);
  }
}
