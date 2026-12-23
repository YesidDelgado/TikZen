import { errorText } from "../server/errors.ts";
import { loadConfig } from "../server/config.ts";
import { start } from "../server/main.ts";
import { ensureBuilt } from "./build.ts";
import { control, runningInstance } from "./instance.ts";

try {
  const config = loadConfig();
  const other = await runningInstance(config.dataDir);
  if (other && (await control(other, "abrir"))) {
    console.log("TikZen ya estaba abierto en " + other.url);
  } else {
    await ensureBuilt();
    const { url, stop } = await start(config);
    console.log("\n  TikZen está listo en " + url + "\n  Datos: " + config.dataDir + "\n\n  Deja esta ventana abierta. Para detenerlo: Ctrl + C.\n");
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => void stop().then(() => process.exit(0)));
  }
} catch (e) {
  console.error("\nTikZen no pudo iniciar: " + errorText(e) + "\n");
  process.exitCode = 1;
}
