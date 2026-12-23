/** Arranque: busca un puerto libre, deja anotado dónde quedó y abre el navegador. */
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createApp, type AppOptions, type Docum } from "./app.ts";
import type { Config } from "./config.ts";

export type Runtime = { url: string; pid: number; mcpToken: string; controlToken: string };
export const runtimeFile = (dataDir: string) => path.join(dataDir, "en-marcha.json");

export function openInBrowser(url: string) {
  const [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  const child = spawn(cmd as string, args as string[], { stdio: "ignore", detached: true });
  child.on("error", () => console.log("Abre esta dirección en tu navegador: " + url));
  child.unref();
}

/** Prueba el puerto preferido y los siguientes. Nunca cierra lo que ya esté usando uno. */
async function listen(docum: Docum, config: Config): Promise<number> {
  for (let i = 0; ; i++) {
    const port = config.port === 0 ? 0 : config.port + i;
    try {
      await docum.app.listen({ host: "127.0.0.1", port });
      return (docum.app.server.address() as { port: number }).port;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if ((code !== "EADDRINUSE" && code !== "EACCES") || i >= config.portTries) throw e;
    }
  }
}

export async function start(config: Config, options: AppOptions = {}) {
  let url = "";
  let closing: Promise<void> | null = null;
  const file = runtimeFile(config.dataDir);
  const docum: Docum = await createApp(config, { openUrl: openInBrowser, ...options, onOpen: () => openInBrowser(url + "/?llave=" + docum.key), onShutdown: () => void stop().then(() => process.exit(0)) });
  const port = await listen(docum, config);
  url = "http://127.0.0.1:" + port;
  const runtime: Runtime = { url, pid: process.pid, mcpToken: docum.mcpToken, controlToken: docum.controlToken };
  writeFileSync(file, JSON.stringify(runtime), { mode: 0o600 });
  function stop(): Promise<void> {
    rmSync(file, { force: true });
    return (closing ??= docum.close());
  }
  docum.sync.schedule();
  void docum.sync.run();
  if (config.openBrowser) openInBrowser(url + "/?llave=" + docum.key);
  return { docum, url, stop };
}
