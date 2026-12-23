/**
 * Secretos cifrados con AES-256-GCM. La clave maestra vive en el llavero del sistema (Administrador de credenciales
 * de Windows, llavero de macOS o Secret Service); en el disco solo queda texto cifrado.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Entry } from "@napi-rs/keyring";
import { option } from "./config.ts";

export type Sealer = { seal(name: string, plain: string): string; open(name: string, sealed: string): string };

export function createSealer(key: Buffer): Sealer {
  if (key.length !== 32) throw new Error("La clave maestra debe tener 32 bytes.");
  return {
    seal(name, plain) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      c.setAAD(Buffer.from(name));
      const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
    },
    open(name, sealed) {
      const raw = Buffer.from(sealed, "base64");
      const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(Buffer.from(name));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    },
  };
}

/** Lee la clave maestra del llavero; la crea solo si la base no tiene nada cifrado con otra anterior. */
export function masterKeyFromKeyring(hasSealedData: boolean): Buffer {
  const fromEnv = option("MASTER_KEY")?.trim();
  if (fromEnv) return Buffer.from(fromEnv, "base64");
  let entry: Entry;
  let saved: string | null;
  try {
    entry = new Entry("docum", "clave-maestra");
    saved = entry.getPassword();
  } catch (e) {
    throw new Error(
      "No se pudo usar el llavero del sistema (" + (e instanceof Error ? e.message : String(e)) + "). Puedes definir TIKZEN_MASTER_KEY con 32 bytes en base64.",
    );
  }
  if (saved) return Buffer.from(saved, "base64");
  if (hasSealedData) {
    throw new Error("Falta la clave maestra en el llavero y ya hay datos cifrados. Restaura la clave o mueve la carpeta de datos para empezar de cero.");
  }
  const key = randomBytes(32);
  entry.setPassword(key.toString("base64"));
  return key;
}
