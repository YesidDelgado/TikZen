import { loadConfig } from "../server/config.ts";
import { control, runningInstance } from "./instance.ts";

const running = await runningInstance(loadConfig().dataDir);
if (!running) console.log("TikZen no está abierto.");
else console.log((await control(running, "apagar")) ? "TikZen se detuvo." : "No se pudo detener TikZen. Cierra su ventana.");
