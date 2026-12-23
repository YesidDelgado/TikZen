import { loadConfig } from "../server/config.ts";
import { control, runningInstance } from "./instance.ts";

const running = await runningInstance(loadConfig().dataDir);
if (!running) console.log("DOCUM no está abierto.");
else console.log((await control(running, "apagar")) ? "DOCUM se detuvo." : "No se pudo detener DOCUM. Cierra su ventana.");
