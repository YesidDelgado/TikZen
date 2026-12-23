import os from "node:os";
import path from "node:path";

export const VERSION = "1.0.0";
export const DEFAULT_ZENDESK_URL = "https://soportemesadeayuda.zendesk.com";

export const GOOGLE = {
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  api: "https://www.googleapis.com",
  docs: "https://docs.google.com",
  login: "https://accounts.google.com/ServiceLogin",
};

export type Config = {
  dataDir: string;
  port: number;
  /** Puertos siguientes que se prueban si el preferido está ocupado. */
  portTries: number;
  /** Solo en la demostración y en las pruebas: datos ficticios y servicios en este equipo. */
  demo: boolean;
  zendeskUrl: string;
  google: typeof GOOGLE;
  openBrowser: boolean;
};

/** Opción de inicio. También se acepta el prefijo anterior, DOCUM_, para no romper equipos ya configurados. */
export function option(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env["TIKZEN_" + name] ?? env["DOCUM_" + name];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(option("PORT", env) || 4860);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("TIKZEN_PORT debe ser un número de puerto válido.");
  return {
    // La carpeta, la base y la entrada del llavero conservan el nombre original: cambiarlo dejaría los datos sin abrir.
    dataDir: path.resolve(option("DATA_DIR", env)?.trim() || path.join(os.homedir(), ".docum")),
    port,
    portTries: 20,
    demo: false,
    zendeskUrl: DEFAULT_ZENDESK_URL,
    google: GOOGLE,
    openBrowser: option("OPEN_BROWSER", env) !== "0",
  };
}

/** Dirección de Zendesk aceptada: https en *.zendesk.com (o este equipo, solo en la demostración). */
export function checkZendeskUrl(raw: string, demo = false): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("La dirección de Zendesk no es válida.");
  }
  const local = url.hostname === "127.0.0.1" && demo;
  if (!local && (url.protocol !== "https:" || !/^[a-z0-9-]+\.zendesk\.com$/i.test(url.hostname) || url.port)) {
    throw new Error("La dirección debe ser como https://tuempresa.zendesk.com");
  }
  return url.origin;
}
