/** Compila la interfaz solo si falta o si su código cambió. */
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const newest = (p: string): number => {
  if (!existsSync(p)) return 0;
  const s = statSync(p);
  return s.isDirectory() ? Math.max(0, ...readdirSync(p).map((f) => newest(path.join(p, f)))) : s.mtimeMs;
};

export async function ensureBuilt() {
  const built = newest(path.join(ROOT, "dist", "index.html"));
  const source = Math.max(...["web", "shared", "vite.config.ts", "package-lock.json"].map((p) => newest(path.join(ROOT, p))));
  if (built > source) return;
  console.log("Preparando la interfaz (solo la primera vez o tras un cambio)…");
  const { build } = await import("vite");
  await build({ root: path.join(ROOT, "web"), configFile: path.join(ROOT, "vite.config.ts"), logLevel: "warn" });
}
