/** Habla con una instancia de TikZen que ya esté abierta. */
import { existsSync, readFileSync } from "node:fs";
import { runtimeFile, type Runtime } from "../server/main.ts";

export async function runningInstance(dataDir: string): Promise<Runtime | null> {
  const file = runtimeFile(dataDir);
  if (!existsSync(file)) return null;
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as Runtime;
    const res = await fetch(r.url + "/api/salud", { signal: AbortSignal.timeout(2000) });
    // "DOCUM" es el nombre anterior: así reconoce una ventana que quedó abierta desde antes de actualizar.
    return ["TikZen", "DOCUM"].includes(((await res.json()) as { product?: string }).product ?? "") ? r : null;
  } catch {
    return null;
  }
}

export async function control(r: Runtime, action: "abrir" | "apagar"): Promise<boolean> {
  const res = await fetch(r.url + "/api/control/" + action, { method: "POST", headers: { authorization: "Bearer " + r.controlToken }, signal: AbortSignal.timeout(5000) }).catch(() => null);
  return res?.ok ?? false;
}
