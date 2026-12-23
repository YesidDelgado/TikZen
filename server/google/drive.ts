/**
 * Google Drive con la cuenta de la persona, por la vía oficial: OAuth para aplicaciones de escritorio con PKCE.
 * La contraseña se escribe solo en la página de Google. Permisos: leer archivos y crear o actualizar los que crea TikZen.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DriveFile, DriveStatus } from "../../shared/types.ts";
import type { Bus } from "../bus.ts";
import type { Config } from "../config.ts";
import type { Db, Secrets } from "../db.ts";
import { AppError, errorText } from "../errors.ts";
import type { Logbook } from "../logbook.ts";
import type { Notices } from "../notices.ts";

const SCOPES = ["https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/drive.file"];
const FIELDS = "id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName)";
const LOGIN_MS = 5 * 60_000;
const MAX_BYTES = 5_000_000;
const MAX_TEXT = 40_000;
const FOLDER = "application/vnd.google-apps.folder";
const SHEET = "application/vnd.google-apps.spreadsheet";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Los archivos propios de Google se exportan; de una hoja de cálculo sale solo la primera pestaña. */
const EXPORT: Record<string, string> = { "application/vnd.google-apps.document": "text/plain", [SHEET]: "text/csv", "application/vnd.google-apps.presentation": "text/plain" };

type Client = { id: string; secret: string };
type Tokens = { refresh: string; access: string; expiresAt: number };
type Raw = Record<string, unknown>;
type Login = { server: Server; url: string; timer: NodeJS.Timeout };

const base64url = (b: Buffer) => b.toString("base64url");
const toFile = (f: Raw): DriveFile => ({
  id: String(f.id),
  name: String(f.name ?? ""),
  mimeType: String(f.mimeType ?? ""),
  modifiedAt: String(f.modifiedTime ?? ""),
  owner: ((f.owners as { displayName?: string }[] | undefined) ?? [])[0]?.displayName ?? null,
  url: /^https:\/\//.test(String(f.webViewLink)) ? String(f.webViewLink) : null,
  readable: canRead(String(f.mimeType ?? "")),
});
const canRead = (mime: string) => mime in EXPORT || /^text\//.test(mime) || mime === "application/json";
const page = (title: string, text: string) => "<!doctype html><html lang=es><meta charset=utf-8><title>" + title + "</title><h1>" + title + "</h1><p>" + text + "</p></html>";

export function createDrive(deps: { config: Config; db: Db; secrets: Secrets; bus: Bus; notices: Notices; logbook: Logbook; openUrl?(url: string): void }) {
  const { config, db, secrets, bus, notices, logbook } = deps;
  const google = config.google;
  let login: Login | null = null;
  let message: string | null = null;
  let expired = false;
  let refreshing: Promise<string> | null = null;
  /** Nombres ya vistos: el permiso muestra el nombre real, no el que diga la IA. */
  const names = new Map<string, string>();

  const read = <T>(name: string): T | null => {
    const s = secrets.get(name);
    return s ? (JSON.parse(s) as T) : null;
  };
  const client = () => read<Client>("google.cliente");
  const tokens = () => read<Tokens>("google.sesion");
  const changed = () => bus.emit({ type: "cambio", what: "estado" });

  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      throw new AppError(e instanceof Error && e.name === "TimeoutError" ? "Google tardó demasiado en responder." : "No se pudo llegar a Google. Revisa tu conexión.", 502);
    }
  }

  async function exchange(body: Record<string, string>): Promise<Raw> {
    const res = await call(google.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
    const json = (await res.json().catch(() => ({}))) as Raw;
    if (res.ok) return json;
    if (json.error === "invalid_grant") {
      // El permiso venció o se retiró desde la cuenta de Google.
      if (body.grant_type === "refresh_token" && !expired) {
        expired = true;
        notices.add({ kind: "sesion", level: "aviso", title: "Google Drive pide conectarse de nuevo", body: "Vuelve a conectarlo en Conexiones.", dedupe: "drive-vencido" });
        changed();
      }
      throw new AppError("El permiso de Google venció. Vuelve a conectar Drive en Conexiones.", 502);
    }
    if (json.error === "invalid_client" || json.error === "unauthorized_client") throw new AppError("Google no reconoce el ID o el secreto de cliente. Revísalos.", 502);
    throw new AppError("Google rechazó la conexión" + (json.error ? " (" + String(json.error).slice(0, 80) + ")." : "."), 502);
  }

  function access(force = false): Promise<string> {
    const t = tokens();
    const c = client();
    if (!t || !c) throw new AppError("Conecta Google Drive primero, en Conexiones.", 409);
    if (!force && t.access && t.expiresAt - Date.now() > 60_000) return Promise.resolve(t.access);
    return (refreshing ??= exchange({ grant_type: "refresh_token", refresh_token: t.refresh, client_id: c.id, client_secret: c.secret })
      .then((r) => {
        // Se pudo desconectar mientras respondía.
        if (tokens()?.refresh === t.refresh) secrets.set("google.sesion", JSON.stringify({ refresh: t.refresh, access: String(r.access_token), expiresAt: Date.now() + Number(r.expires_in) * 1000 } satisfies Tokens));
        return String(r.access_token);
      })
      .finally(() => {
        refreshing = null;
      }));
  }

  async function request(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}, token?: string): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      const key = token ?? (await access(attempt > 1));
      const res = await call(google.api + path, { ...init, headers: { ...init.headers, authorization: "Bearer " + key } });
      if (res.ok) return res;
      if (res.status === 401 && attempt === 1 && !token) continue;
      const body = JSON.stringify(await res.json().catch(() => ({})));
      if (/accessNotConfigured|SERVICE_DISABLED/.test(body)) throw new AppError("Falta activar la API de Google Drive en tu proyecto de Google Cloud.", 502);
      if (/exportSizeLimitExceeded/.test(body)) throw new AppError("Ese archivo es demasiado grande para leerlo aquí.", 502);
      if (res.status === 404) throw new AppError("Ese archivo no existe o no tienes acceso.", 404);
      if (res.status === 429 || /[rR]ateLimitExceeded/.test(body)) throw new AppError("Google pidió bajar el ritmo. Intenta en un minuto.", 502);
      if (res.status === 401 || res.status === 403) throw new AppError("Google no permite esta acción con tu cuenta.", 502);
      throw new AppError("Google Drive respondió con un error (" + res.status + ").", 502);
    }
  }
  const json = async (path: string, init?: Parameters<typeof request>[1], token?: string) => (await (await request(path, init, token)).json()) as Raw;

  function endLogin(text: string | null) {
    if (!login) return;
    clearTimeout(login.timer);
    login.server.close();
    login = null;
    message = text;
    changed();
  }

  async function finish(code: string, verifier: string, redirect: string, c: Client) {
    const r = await exchange({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect, client_id: c.id, client_secret: c.secret });
    const granted = String(r.scope ?? "").split(" ");
    if (!SCOPES.every((s) => granted.includes(s))) throw new AppError("Faltó marcar los permisos de Drive en la página de Google. Conéctalo otra vez y acéptalos.");
    if (!r.refresh_token) throw new AppError("Google no entregó un permiso duradero. Inténtalo otra vez.");
    const who = (await json("/drive/v3/about?fields=user(displayName,emailAddress)", {}, String(r.access_token))).user as Raw | undefined;
    secrets.set("google.sesion", JSON.stringify({ refresh: String(r.refresh_token), access: String(r.access_token), expiresAt: Date.now() + Number(r.expires_in) * 1000 } satisfies Tokens));
    const account = { name: String(who?.displayName ?? ""), email: String(who?.emailAddress ?? "") };
    if (db.getSetting<{ email: string }>("google.cuenta")?.email !== account.email) db.setSetting("google.bitacoras", null);
    db.setSetting("google.cuenta", account);
    expired = false;
    notices.forget("drive-vencido");
    db.audit("yo", "Conectó Google Drive");
  }

  async function forget() {
    const t = tokens();
    secrets.delete("google.sesion");
    db.setSetting("google.cuenta", null);
    expired = false;
    // Retira el permiso también en Google; si no hay red, la persona puede hacerlo desde su cuenta.
    if (t) await call(google.revoke, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: t.refresh }).toString() }).catch(() => undefined);
  }

  return {
    status: (): DriveStatus => ({
      configured: client() !== null,
      state: !tokens() ? "sin-conectar" : expired ? "vencida" : "conectado",
      account: tokens() ? db.getSetting<DriveStatus["account"]>("google.cuenta") : null,
      login: { running: login !== null, url: login?.url ?? null, message },
    }),

    /** Acepta el archivo JSON que descarga Google Cloud, o el ID y el secreto por separado. */
    async saveClient(input: { json?: string; id?: string; secret?: string }) {
      let next: Client = { id: (input.id ?? "").trim(), secret: (input.secret ?? "").trim() };
      if (input.json?.trim()) {
        let parsed: { installed?: Raw; web?: Raw };
        try {
          parsed = JSON.parse(input.json) as typeof parsed;
        } catch {
          throw new AppError("Ese texto no es el archivo JSON de Google.");
        }
        if (!parsed.installed) throw new AppError(parsed.web ? "Ese cliente es de tipo web. Crea uno de tipo “App de escritorio”." : "Ese archivo no trae un cliente de Google.");
        next = { id: String(parsed.installed.client_id ?? ""), secret: String(parsed.installed.client_secret ?? "") };
      }
      if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(next.id)) throw new AppError("El ID de cliente debe terminar en .apps.googleusercontent.com");
      if (!/^[\w-]{10,200}$/.test(next.secret)) throw new AppError("Falta el secreto del cliente o no es válido.");
      endLogin(null);
      await forget();
      secrets.set("google.cliente", JSON.stringify(next));
      message = null;
      db.audit("yo", "Guardó el cliente de Google Drive");
      changed();
    },

    /** Abre la página de Google y espera la respuesta en un puerto temporal de este equipo. */
    async startLogin(): Promise<{ url: string }> {
      const c = client();
      if (!c) throw new AppError("Guarda primero el cliente de Google.", 409);
      if (login) return { url: login.url };
      const verifier = base64url(randomBytes(48));
      const state = base64url(randomBytes(24));
      let redirect = "";
      let used = false;
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const reply = (status: number, title: string, text: string) => {
          res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'", "referrer-policy": "no-referrer", connection: "close" });
          res.end(page(title, text));
        };
        if (url.pathname !== "/" || used || url.searchParams.get("state") !== state) return reply(404, "Página no encontrada", "Vuelve a TikZen.");
        used = true;
        const code = url.searchParams.get("code");
        if (!code) {
          reply(200, "No se conectó", "No diste permiso. Puedes cerrar esta pestaña.");
          return endLogin("No se conectó: Google no dio permiso.");
        }
        finish(code, verifier, redirect, c).then(
          () => {
            reply(200, "Google Drive quedó conectado", "Puedes cerrar esta pestaña y volver a TikZen.");
            endLogin(null);
          },
          (e: unknown) => {
            reply(200, "No se conectó", "Vuelve a TikZen para ver qué pasó.");
            endLogin(errorText(e));
          },
        );
      });
      await new Promise<void>((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
      redirect = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
      const url =
        google.auth +
        "?" +
        new URLSearchParams({
          client_id: c.id,
          redirect_uri: redirect,
          response_type: "code",
          scope: SCOPES.join(" "),
          state,
          code_challenge: base64url(createHash("sha256").update(verifier).digest()),
          code_challenge_method: "S256",
          access_type: "offline",
          prompt: "consent",
        });
      const timer = setTimeout(() => endLogin("Se agotó el tiempo. Inténtalo otra vez."), LOGIN_MS);
      timer.unref();
      login = { server, url, timer };
      message = null;
      changed();
      deps.openUrl?.(url);
      return { url };
    },
    cancelLogin: () => endLogin(null),

    async disconnect() {
      endLogin(null);
      await forget();
      message = null;
      notices.forget("drive-vencido");
      db.audit("yo", "Desconectó Google Drive");
      changed();
    },

    /** Sin texto, los archivos más recientes. */
    async search(text = ""): Promise<DriveFile[]> {
      const q = text.trim().replace(/[\\']/g, "\\$&");
      const params = new URLSearchParams({ pageSize: "30", fields: "files(" + FIELDS + ")", supportsAllDrives: "true", includeItemsFromAllDrives: "true" });
      params.set("q", "trashed=false and mimeType!='" + FOLDER + "'" + (q ? " and (name contains '" + q + "' or fullText contains '" + q + "')" : ""));
      if (!q) params.set("orderBy", "modifiedTime desc"); // Google no permite ordenar al buscar dentro del texto
      const list = (((await json("/drive/v3/files?" + params)).files as Raw[] | undefined) ?? []).map(toFile);
      for (const f of list) names.set(f.id, f.name);
      return list;
    },
    nameOf: (id: string): string | null => names.get(id) ?? null,

    async readText(id: string): Promise<{ file: DriveFile; text: string; truncated: boolean }> {
      if (!/^[\w-]{5,200}$/.test(id)) throw new AppError("El identificador del archivo no es válido.");
      const raw = await json("/drive/v3/files/" + id + "?supportsAllDrives=true&fields=" + FIELDS);
      const file = toFile(raw);
      if (!file.readable) throw new AppError("Todavía no se puede leer ese tipo de archivo. Sirven documentos, hojas y presentaciones de Google, y archivos de texto.");
      if (Number(raw.size ?? 0) > MAX_BYTES) throw new AppError("Ese archivo es demasiado grande para leerlo aquí.");
      const format = EXPORT[file.mimeType];
      const text = await (await request("/drive/v3/files/" + id + (format ? "/export?mimeType=" + encodeURIComponent(format) : "?alt=media&supportsAllDrives=true"))).text();
      return { file, text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT };
    },

    /** Una hoja completa en formato de Excel, con todas sus pestañas. También sirve un .xlsx abierto en Google Sheets. */
    async exportSheet(id: string, maxBytes: number): Promise<Buffer> {
      const raw = await json("/drive/v3/files/" + id + "?supportsAllDrives=true&fields=mimeType,size");
      if (raw.mimeType !== SHEET && raw.mimeType !== XLSX) throw new AppError("Ese enlace no es de una hoja de cálculo.");
      if (Number(raw.size ?? 0) > maxBytes) throw new AppError("La hoja es demasiado grande.");
      const res = await request("/drive/v3/files/" + id + (raw.mimeType === SHEET ? "/export?mimeType=" + encodeURIComponent(XLSX) : "?alt=media&supportsAllDrives=true"));
      return Buffer.from(await res.arrayBuffer());
    },

    /** Guarda la bitácora como hoja de cálculo; la siguiente vez actualiza la misma hoja. Solo a pedido de la persona. */
    async saveLogbook(sprint?: string): Promise<{ file: DriveFile; created: boolean }> {
      if (!logbook.list().some((e) => !sprint || e.sprint === sprint)) throw new AppError("No hay registros para guardar.");
      const key = sprint ?? "todo";
      const known = db.getSetting<Record<string, string>>("google.bitacoras") ?? {};
      const boundary = "docum-" + randomBytes(12).toString("hex");
      const upload = (fileId: string | null) => {
        const meta = fileId ? {} : { name: "Bitácora TikZen" + (sprint ? " - Sprint " + sprint : ""), mimeType: SHEET };
        const body = ["--" + boundary, "content-type: application/json; charset=UTF-8", "", JSON.stringify(meta), "--" + boundary, "content-type: text/csv; charset=UTF-8", "", logbook.csv({ sprint: sprint ?? "" }, ","), "--" + boundary + "--", ""].join("\r\n");
        return json("/upload/drive/v3/files" + (fileId ? "/" + fileId : "") + "?uploadType=multipart&fields=" + FIELDS, { method: fileId ? "PATCH" : "POST", headers: { "content-type": "multipart/related; boundary=" + boundary }, body });
      };
      let id: string | null = known[key] ?? null;
      if (id) {
        // Si la hoja se borró o está en la papelera, se crea otra.
        const old = await json("/drive/v3/files/" + id + "?fields=trashed").catch((e: unknown) => {
          if (e instanceof AppError && e.status === 404) return { trashed: true };
          throw e;
        });
        if (old.trashed) id = null;
      }
      const file = toFile(await upload(id));
      db.setSetting("google.bitacoras", { ...known, [key]: file.id });
      db.audit("yo", id ? "Actualizó la bitácora en Drive" : "Guardó la bitácora en Drive", file.name);
      return { file, created: !id };
    },

    close: () => endLogin(null),
  };
}
export type Drive = ReturnType<typeof createDrive>;
