/** Demostración con datos ficticios: no usa tu Zendesk, tu IA ni tus datos. Se borra al cerrar. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFakeAi } from "../demo/fake-ai.ts";
import { FAKE_CLIENT, startFakeGoogle } from "../demo/fake-google.ts";
import { startFakeZendesk } from "../demo/fake-zendesk.ts";
import { loadConfig, option } from "../server/config.ts";
import { start } from "../server/main.ts";
import { ensureBuilt } from "./build.ts";

await ensureBuilt();
const dataDir = mkdtempSync(path.join(os.tmpdir(), "docum-demo-"));
const zendesk = await startFakeZendesk({ history: true });
const google = await startFakeGoogle();
const fakeAi = await startFakeAi(undefined, 25);
const { docum, url, stop } = await start({ ...loadConfig(), port: Number(option("PORT") || 4890), dataDir, demo: true, zendeskUrl: zendesk.url, google: google.endpoints }, { masterKey: randomBytes(32), openUrl: (u) => void fetch(u) });
docum.ai.save("otro", { url: fakeAi.url, model: "modelo-demo" });
docum.ai.activate("otro");
await docum.drive.saveClient(FAKE_CLIENT);
await docum.drive.startLogin();
zendesk.addChat();
await docum.connection.connectPasted("_zendesk_session=" + zendesk.state.session);
console.log("\n  Demostración de TikZen en " + url + " (datos ficticios)\n  Para cerrarla: Ctrl + C.\n");

// Novedades de ejemplo para ver los avisos en vivo.
const later = [
  setTimeout(() => {
    zendesk.comment(90102, 13, "Adjunto la aprobación de mi líder. Quedo atenta.");
    zendesk.add({ id: 90113, subject: "El buscador de expedientes no muestra resultados", status: "new", priority: "high", requester_id: 12, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    void docum.sync.run();
  }, 20_000),
];
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    later.forEach(clearTimeout);
    void Promise.all([stop(), zendesk.close(), fakeAi.close(), google.close()]).then(() => {
      rmSync(dataDir, { recursive: true, force: true });
      process.exit(0);
    });
  });
}
