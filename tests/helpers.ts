import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFakeAi, type Script } from "../scripts/demo/fake-ai.ts";
import { startFakeGoogle } from "../scripts/demo/fake-google.ts";
import { startFakeZendesk } from "../scripts/demo/fake-zendesk.ts";
import { createApp } from "../server/app.ts";
import type { Config } from "../server/config.ts";

const opened: { end(): Promise<void> }[] = [];
/** Cierra lo que abrió la prueba, haya pasado o no. */
export const cleanup = async () => {
  for (const w of opened.splice(0)) await w.end();
};

export async function world(options: { script?: Script; connect?: boolean; autoLogin?: boolean; loginArgs?: string[] } = {}) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "docum-prueba-"));
  const zendesk = await startFakeZendesk({ autoLogin: options.autoLogin });
  const fakeAi = await startFakeAi(options.script);
  const google = await startFakeGoogle({ autoLogin: options.autoLogin });
  const masterKey = randomBytes(32);
  const config: Config = { dataDir, port: 0, portTries: 0, demo: true, zendeskUrl: zendesk.url, google: google.endpoints, openBrowser: false };
  const open = () => createApp(config, { masterKey, loginArgs: options.loginArgs, openUrl: (u) => void fetch(u).catch(() => undefined) });
  let docum = await open();
  docum.ai.save("otro", { url: fakeAi.url, model: "modelo-demo" });
  if (options.connect !== false) {
    await docum.connection.connectPasted("_zendesk_session=" + zendesk.state.session);
    await docum.sync.run();
    await docum.managed.idle();
  }
  const host = "127.0.0.1:4860";
  const it = {
    zendesk,
    fakeAi,
    google,
    config,
    get docum() {
      return docum;
    },
    /** Petición como la haría la interfaz. */
    async api(method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown) {
      const res = await docum.app.inject({ method, url, headers: { host, cookie: "docum_llave=" + docum.key, "x-docum": "1", ...(body === undefined ? {} : { "content-type": "application/json" }) }, payload: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.statusCode, body: res.headers["content-type"]?.toString().includes("application/json") ? res.json() : res.body };
    },
    /** Cierra y vuelve a abrir con los mismos datos. */
    async restart() {
      await docum.close();
      docum = await open();
    },
    async end() {
      await docum.close().catch(() => undefined); // una prueba pudo cerrarlo antes
      await zendesk.close();
      await fakeAi.close();
      await google.close();
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
  opened.push(it);
  return it;
}
export type World = Awaited<ReturnType<typeof world>>;
