/** Google de mentira, en este equipo: autoriza solo, entrega permisos y guarda archivos en memoria. */
import { createHash } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fakeLog, fakeXlsx } from "./fake-xlsx.ts";

export const FAKE_CLIENT = { id: "123-demo.apps.googleusercontent.com", secret: "GOCSPX-secreto-demo" };
type FakeFile = { id: string; name: string; mimeType: string; modifiedTime: string; content: string; trashed: boolean };

/** `autoLogin`: la página de entrada pulsa sola el botón, para las pruebas con navegador. */
export async function startFakeGoogle(options: { autoLogin?: boolean } = {}) {
  const hour = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const files = new Map<string, FakeFile>();
  const add = (id: string, name: string, mimeType: string, content: string, h = 1) => files.set(id, { id, name, mimeType, content, modifiedTime: hour(h), trashed: false });
  add("doc-guia-01", "Guía de reportes de radicados", "application/vnd.google-apps.document", "Si el reporte mensual da Error 504, divide el rango en semanas. Contacto: ana@example.com", 5);
  add("hoja-indicadores", "Indicadores de diciembre", "application/vnd.google-apps.spreadsheet", "Mes,Casos\nDiciembre,42", 30);
  add("pdf-manual-01", "Manual de usuario.pdf", "application/pdf", "%PDF", 90);
  const state = { deny: false, partial: false, revoked: [] as string[], refreshes: 0, signIns: 0, access: "", refresh: "", opened: [] as string[], uploads: [] as { method: string; id: string; body: string }[] };
  /** Hojas por su identificador: las compartidas se descargan solo con el enlace. */
  const shared = "hoja-compartida-demo-0001";
  const locked = "hoja-privada-demo-000001";
  const sheets = new Map([
    [shared, { shared: true, data: fakeXlsx({ Resumen: [["Total", 3]], "Gestión de tickets": fakeLog() }) }],
    [locked, { shared: false, data: fakeXlsx({ "Gestión de tickets": fakeLog() }) }],
  ]);
  let challenge = "";
  let n = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => handle(req.method ?? "GET", new URL(req.url ?? "/", "http://x"), req.headers.authorization, Buffer.concat(chunks).toString("utf8"), res, req.headers.cookie ?? ""));
  });
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const view = (f: FakeFile) => ({ id: f.id, name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime, trashed: f.trashed, size: String(f.content.length), webViewLink: "https://drive.google.com/file/d/" + f.id, owners: [{ displayName: "Persona Demo" }] });

  function handle(method: string, url: URL, auth: string | undefined, raw: string, res: ServerResponse, cookie: string) {
    const signedIn = cookie.includes("persona=demo");
    if (url.pathname === "/ServiceLogin") {
      const next = url.searchParams.get("continue") ?? "/";
      if (signedIn) {
        res.writeHead(302, { location: next });
        return res.end();
      }
      state.signIns++;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end("<title>Entrar</title><h1>Google ficticio</h1><a href='/entrar?next=" + encodeURIComponent(next) + "'>Entrar como Persona Demo</a>" + (options.autoLogin ? "<script>setTimeout(()=>document.querySelector('a').click(),500)</script>" : ""));
    }
    if (url.pathname === "/entrar") {
      res.writeHead(302, { location: url.searchParams.get("next") ?? "/", "set-cookie": "persona=demo; Path=/; Max-Age=86400" });
      return res.end();
    }
    const sheet = /^\/spreadsheets\/d\/([\w-]+)\/export$/.exec(url.pathname);
    if (sheet) {
      const s = sheets.get(sheet[1]);
      const open = s && (s.shared || signedIn);
      res.writeHead(!s ? 404 : open ? 200 : 401, open ? { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": 'attachment; filename="Base de tickets.xlsx"' } : { "content-type": "text/html" });
      return res.end(open ? s.data : "<html></html>");
    }
    const page = /^\/spreadsheets\/d\/([\w-]+)\/edit$/.exec(url.pathname);
    if (page) {
      state.opened.push(url.pathname + url.search + (signedIn ? " con sesión" : " sin sesión"));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end("<!doctype html><title>Hoja de demostración</title><p>Hoja de demostración</p>");
    }
    if (url.pathname === "/auth") {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      challenge = url.searchParams.get("code_challenge") ?? "";
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      if (state.deny) back.searchParams.set("error", "access_denied");
      else back.searchParams.set("code", "codigo-demo");
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (url.pathname === "/token") {
      const b = new URLSearchParams(raw);
      if (b.get("client_id") !== FAKE_CLIENT.id || b.get("client_secret") !== FAKE_CLIENT.secret) return send(res, 401, { error: "invalid_client" });
      if (b.get("grant_type") === "refresh_token") {
        if (b.get("refresh_token") !== state.refresh) return send(res, 400, { error: "invalid_grant" });
        state.refreshes++;
      } else {
        const ok = b.get("code") === "codigo-demo" && createHash("sha256").update(b.get("code_verifier") ?? "").digest("base64url") === challenge;
        if (!ok) return send(res, 400, { error: "invalid_grant" });
        state.refresh = "refresh-demo-" + ++n;
      }
      state.access = "acceso-demo-" + ++n;
      const scope = "https://www.googleapis.com/auth/drive.file" + (state.partial ? "" : " https://www.googleapis.com/auth/drive.readonly");
      return send(res, 200, { access_token: state.access, expires_in: 3600, scope, token_type: "Bearer", ...(b.get("grant_type") === "refresh_token" ? {} : { refresh_token: state.refresh }) });
    }
    if (url.pathname === "/revoke") {
      state.revoked.push(new URLSearchParams(raw).get("token") ?? "");
      return send(res, 200, {});
    }
    if (auth !== "Bearer " + state.access) return send(res, 401, { error: { code: 401 } });
    if (url.pathname === "/drive/v3/about") return send(res, 200, { user: { displayName: "Persona Demo", emailAddress: "persona@example.com" } });
    if (url.pathname === "/drive/v3/files") {
      const q = url.searchParams.get("q") ?? "";
      if (q.includes("fullText") && url.searchParams.has("orderBy")) return send(res, 403, { error: { message: "Sorting is not supported for queries with fullText terms." } });
      const word = /name contains '((?:[^'\\]|\\.)*)'/.exec(q)?.[1].replace(/\\(.)/g, "$1").toLowerCase() ?? "";
      return send(res, 200, { files: [...files.values()].filter((f) => !f.trashed && (f.name + " " + f.content).toLowerCase().includes(word)).map(view) });
    }
    const up = /^\/upload\/drive\/v3\/files(?:\/([\w-]+))?$/.exec(url.pathname);
    if (up) {
      const parts = raw.split(/--docum-[0-9a-f]+(?:--)?\r\n/).filter(Boolean).map((p) => p.slice(p.indexOf("\r\n\r\n") + 4).replace(/\r\n$/, ""));
      const meta = JSON.parse(parts[0]) as { name?: string; mimeType?: string };
      const id = up[1] ?? "subido-" + ++n;
      const old = files.get(id);
      if (up[1] && !old) return send(res, 404, { error: { code: 404 } });
      files.set(id, { id, name: meta.name ?? old!.name, mimeType: meta.mimeType ?? old!.mimeType, content: parts[1], modifiedTime: new Date().toISOString(), trashed: false });
      state.uploads.push({ method, id, body: parts[1] });
      return send(res, 200, view(files.get(id)!));
    }
    const one = /^\/drive\/v3\/files\/([\w-]+)(\/export)?$/.exec(url.pathname);
    const book = one && sheets.get(one[1]);
    if (book) {
      if (!one[2]) return send(res, 200, { mimeType: "application/vnd.google-apps.spreadsheet" });
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return res.end(book.data);
    }
    const f = one && files.get(one[1]);
    if (!f) return send(res, 404, { error: { code: 404 } });
    if (one[2] || url.searchParams.get("alt") === "media") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      return res.end(f.content);
    }
    return send(res, 200, view(f));
  }
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return {
    endpoints: { auth: url + "/auth", token: url + "/token", revoke: url + "/revoke", api: url, docs: url, login: url + "/ServiceLogin" },
    sheets,
    sharedSheet: "https://docs.google.com/spreadsheets/d/" + shared + "/edit?gid=1#gid=1",
    privateSheet: "https://docs.google.com/spreadsheets/d/" + locked + "/edit",
    state,
    files,
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
export type FakeGoogle = Awaited<ReturnType<typeof startFakeGoogle>>;
