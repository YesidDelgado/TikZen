/**
 * Lee una hoja privada con la cuenta de la persona: abre su Chrome o Edge con un perfil aparte, ella entra en la página
 * de Google y el navegador descarga la hoja, igual que Archivo → Descargar. TikZen no controla la ventana ni lee la
 * contraseña o las cookies: solo espera el archivo en una carpeta propia y luego lo borra.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { AppError } from "../errors.ts";
import { findBrowser } from "../zendesk/login.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type SheetWindowOptions = {
  /** Página de Google que pide entrar y sigue a la descarga. Si ya hay sesión, sigue de una vez. */
  url: string;
  profileDir: string;
  maxBytes: number;
  signal: AbortSignal;
  timeoutMs?: number;
  /** Solo pruebas. */
  extraArgs?: string[];
};

/** Pide cerrar la ventana como lo haría la persona, para que el navegador alcance a guardar. */
async function askToClose(child: ChildProcess): Promise<void> {
  if (process.platform !== "win32") return void child.kill();
  const taskkill = (...args: string[]) => new Promise<boolean>((r) => execFile("taskkill", ["/PID", String(child.pid), ...args], { windowsHide: true }, (e) => r(!e)));
  if (await taskkill()) return;
  // Sin ventana visible no hay a quién pedírselo: solo ocurre en las pruebas. Se cierra con sus procesos auxiliares,
  // que si quedan sueltos retienen la carpeta del perfil.
  if (!(await taskkill("/T", "/F"))) child.kill();
}

/** Solo pruebas: sin ventana visible nadie atiende el cierre normal. */
const headless = (args: string[] = []) => args.some((a) => a.startsWith("--headless"));

export type PasteWindow = { isOpen(): boolean; /** Falso si Google aún está guardando y la ventana sigue abierta. */ close(): Promise<boolean> };

/** Abre la hoja con la sesión de la persona para que ella pegue. TikZen no escribe ni controla la ventana. */
export function openForPaste(url: string, profileDir: string, extraArgs: string[] = []): PasteWindow {
  const exe = findBrowser();
  if (!exe) throw new AppError("No encontré Chrome ni Edge.");
  const child = spawn(exe, ["--user-data-dir=" + profileDir, "--no-first-run", "--no-default-browser-check", ...extraArgs, "--new-window", url], { stdio: "ignore", windowsHide: false });
  child.unref(); // si queda abierta, no impide cerrar TikZen
  let open = true;
  child.once("error", () => (open = false));
  child.once("exit", () => (open = false));
  return {
    isOpen: () => open,
    async close() {
      if (open) await askToClose(child);
      const force = headless(extraArgs);
      for (let i = 0; i < (force ? 10 : 80) && open; i++) await wait(100);
      if (open && force) {
        child.kill();
        for (let i = 0; i < 50 && open; i++) await wait(100);
      }
      return !open; // con ventana real nunca se fuerza: se perdería lo que acaba de pegar
    },
  };
}

/** Las descargas de este perfil van a la carpeta de TikZen, sin preguntar. */
async function prepare(profileDir: string, downloads: string) {
  await rm(downloads, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await mkdir(downloads, { recursive: true, mode: 0o700 });
  const file = path.join(profileDir, "Default", "Preferences");
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const old = await readFile(file, "utf8").then((t) => JSON.parse(t) as Record<string, object>, () => ({}) as Record<string, object>);
  const next = { ...old, download: { ...old.download, default_directory: downloads, prompt_for_download: false, directory_upgrade: true }, savefile: { ...old.savefile, default_directory: downloads } };
  await writeFile(file, JSON.stringify(next));
}

/** El Excel ya completo, o null si todavía no está. */
async function finished(downloads: string, maxBytes: number): Promise<Buffer | null> {
  const name = (await readdir(downloads)).find((f) => /\.xlsx$/i.test(f));
  if (!name) return null;
  const file = path.join(downloads, name);
  const { size } = await stat(file);
  if (size > maxBytes) throw new AppError("La hoja es demasiado grande.");
  const data = await readFile(file).catch(() => null); // el navegador todavía puede tenerlo abierto
  return data && data.length === size && data.subarray(0, 2).toString("latin1") === "PK" ? data : null;
}

export async function downloadWithWindow(o: SheetWindowOptions): Promise<Buffer> {
  const exe = findBrowser();
  if (!exe) throw new AppError("No encontré Chrome ni Edge. Descarga la hoja como Excel e impórtala.");
  const downloads = path.join(o.profileDir, "descargas");
  await prepare(o.profileDir, downloads);
  const child = spawn(exe, ["--user-data-dir=" + o.profileDir, "--no-first-run", "--no-default-browser-check", ...(o.extraArgs ?? []), "--new-window", o.url], { stdio: "ignore", windowsHide: false });
  let closed = false;
  let failed = false;
  child.once("error", () => (closed = failed = true));
  child.once("exit", () => (closed = true));
  const kill = () => void child.kill();
  process.once("exit", kill);
  const deadline = Date.now() + (o.timeoutMs ?? 5 * 60_000);
  try {
    for (;;) {
      const data = await finished(downloads, o.maxBytes);
      if (data) return data;
      if (o.signal.aborted) throw new AppError("Cancelaste la lectura de la hoja.", 409);
      if (failed) throw new AppError("No se pudo abrir el navegador.");
      if (closed) throw new AppError("La ventana se cerró antes de descargar la hoja. Si dejaste abierta otra ventana de Google de TikZen, ciérrala e inténtalo de nuevo.", 409);
      if (Date.now() > deadline) throw new AppError("La hoja no se descargó a tiempo. Revisa que tu cuenta pueda abrirla y que tu empresa permita descargarla.", 409);
      await wait(400);
    }
  } finally {
    // Cierre normal, para que el navegador alcance a guardar la sesión en su perfil.
    if (!closed) await askToClose(child);
    for (let i = 0; i < (headless(o.extraArgs) ? 10 : 50) && !closed; i++) await wait(100);
    if (!closed) kill();
    process.off("exit", kill);
    await rm(downloads, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);
  }
}
