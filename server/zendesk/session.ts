/**
 * Sesión de Zendesk de la propia persona: las cookies de su navegador o un token OAuth.
 * Se guarda cifrada; su valor nunca se registra ni se devuelve a la interfaz.
 */
export type Cookie = { name: string; value: string };
export type ZendeskSession =
  | { kind: "cookies"; baseUrl: string; cookies: Cookie[]; method: "ventana" | "pegado"; savedAt: string }
  | { kind: "oauth"; baseUrl: string; token: string; savedAt: string };

/** Cookies que Zendesk usa para la sesión y su protección; el resto (analítica) no hace falta. */
const SESSION_COOKIE = /^(_zendesk|_help_center|_zdshared|__cf|_cf|cf_|__host-|__secure-)/i;

export const cookieHeader = (cookies: Cookie[]) => cookies.map((c) => c.name + "=" + c.value).join("; ");

export function sessionCookies(all: Cookie[]): Cookie[] {
  return all.filter((c) => SESSION_COOKIE.test(c.name));
}

/** ¿Una cookie de este dominio se envía a este servidor? */
export function domainMatches(cookieDomain: string, host: string): boolean {
  const d = cookieDomain.replace(/^\./, "").toLowerCase();
  const h = host.toLowerCase();
  return d.length > 0 && (h === d || (cookieDomain.startsWith(".") && h.endsWith("." + d)));
}

function parseHeader(header: string): Cookie[] {
  const out: Cookie[] = [];
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out.push({ name: part.slice(0, i).trim(), value: part.slice(i + 1).trim() });
  }
  return out.filter((c) => /^[\w!#$%&'*+.^`|~-]+$/.test(c.name) && !/[\r\n\0;]/.test(c.value));
}

/** Acepta "Copiar como cURL" (bash o cmd), "Copiar como PowerShell" o el encabezado Cookie. */
export function parsePastedSession(raw: string, baseUrl: string): Cookie[] {
  let text = raw.trim();
  if (!text) throw new Error("No pegaste nada.");
  const host = new URL(baseUrl).hostname;
  const urls = [...text.matchAll(/https?:\/\/[^\s"'^`]+/g)].map((m) => m[0]);
  const command = /^(curl|invoke-webrequest|\$session)/i.test(text);
  if (command && urls.length && !urls.some((u) => URL.canParse(u) && new URL(u).hostname === host)) {
    throw new Error("Lo pegado es de otro sitio. Copia una petición hecha a " + host + ".");
  }
  let cookies: Cookie[] = [];
  const ps = [...text.matchAll(/System\.Net\.Cookie\(\s*"((?:[^"`]|`.)*)"\s*,\s*"((?:[^"`]|`.)*)"/g)];
  if (ps.length) {
    const clean = (s: string) => s.replace(/`(.)/g, "$1");
    cookies = parseHeader(ps.map((m) => clean(m[1]) + "=" + clean(m[2])).join(";"));
  } else {
    if (/\^"/.test(text)) text = text.replace(/\^([\s\S])/g, "$1");
    text = text.replace(/\\\r?\n/g, " ");
    const flag = /(?:^|\s)(?:-b|--cookie)\s+(["'])([\s\S]*?)\1/.exec(text) ?? /(?:-H|--header)\s+(["'])cookie:\s*([\s\S]*?)\1/i.exec(text);
    if (flag) cookies = parseHeader(flag[2]);
    else if (!command) cookies = parseHeader(text.replace(/^cookie:\s*/i, ""));
  }
  const kept = sessionCookies(cookies);
  if (!kept.length) throw new Error("Lo pegado no trae la sesión de Zendesk. Copia como cURL una petición a " + host + " con tu sesión abierta.");
  return kept;
}

/** Aplica Set-Cookie del servidor (Zendesk renueva la sesión al usarla). Devuelve null si nada cambió. */
export function mergeSetCookie(cookies: Cookie[], setCookies: string[], now = Date.now()): Cookie[] | null {
  const jar = new Map(cookies.map((c) => [c.name, c.value]));
  let changed = false;
  for (const line of setCookies) {
    const [pair, ...attrs] = line.split(";");
    const [c] = parseHeader(pair);
    if (!c || (!jar.has(c.name) && !SESSION_COOKIE.test(c.name))) continue;
    const expired = attrs.some((a) => {
      const [k, ...v] = a.trim().split("=");
      if (/^max-age$/i.test(k)) return Number(v.join("=")) <= 0;
      return /^expires$/i.test(k) && Date.parse(v.join("=")) <= now;
    });
    if (expired || !c.value) changed = jar.delete(c.name) || changed;
    else if (jar.get(c.name) !== c.value) {
      jar.set(c.name, c.value);
      changed = true;
    }
  }
  return changed ? [...jar].map(([name, value]) => ({ name, value })) : null;
}
