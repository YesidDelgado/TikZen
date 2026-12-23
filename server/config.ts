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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.DOCUM_PORT || 4860);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("DOCUM_PORT debe ser un número de puerto válido.");
  return {
    dataDir: path.resolve(env.DOCUM_DATA_DIR?.trim() || path.join(os.homedir(), ".docum")),
    port,
    portTries: 20,
    demo: false,
    zendeskUrl: DEFAULT_ZENDESK_URL,
    google: GOOGLE,
    openBrowser: env.DOCUM_OPEN_BROWSER !== "0",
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
