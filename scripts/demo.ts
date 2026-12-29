/** Demostración con datos ficticios: no usa tu Zendesk, tu IA ni tus datos. Se borra al cerrar. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFakeAi } from "./demo/fake-ai.ts";
import { FAKE_CLIENT, startFakeGoogle } from "./demo/fake-google.ts";
import { startFakeZendesk } from "./demo/fake-zendesk.ts";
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
// Quién está en cada ticket: uno que se edita, uno que se mira y uno que quedó abierto en otra pestaña.
zendesk.radar.viewers.set(90107, { 2: { name: "Otra Agente", edited: true }, 3: { name: "Nora Segundo Nivel" } });
zendesk.radar.viewers.set(90115, { 2: { name: "Otra Agente" } });
zendesk.radar.viewers.set(90102, { 4: { name: "Diego Desarrollo", focused: false } });
// Bitácora de ejemplo: casos parecidos a otros abiertos, uno que se devolvió y volvió, uno que hoy tiene otro grupo, uno resuelto y uno en curso.
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toLocaleDateString("sv-SE");
for (const [ticketId, back, requerimiento, observacion, estado] of [
  [90112, 20, "Oficio devuelto por falta de anexos", "Se revisa el oficio.", "NO SE RESOLVIÓ ESE DÍA"],
  [90112, 15, "Oficio devuelto por falta de anexos", "Se devuelve a Soporte para completar los anexos.", "DEVUELTO"],
  [90060, 12, "Reporte de radicados con tildes dañadas", "Se corrigió la codificación del archivo antes de descargarlo.", "RESUELTO"],
  [90070, 3, "El reporte semanal no descarga: Error 504", "Se amplió el tiempo de espera y se dividió la consulta por semanas. Ya descarga.", "RESUELTO"],
  [90050, 9, "Certificado con fecha equivocada", "Se corrigió la fecha y se generó de nuevo.", "RESUELTO"],
  [90048, 6, "Permiso para otra dependencia", "No corresponde al grupo. Se devuelve a Soporte.", "DEVUELTO"],
  [90112, 2, "Oficio devuelto por falta de anexos", "Volvió con los anexos completos.", "NO SE RESOLVIÓ ESE DÍA"],
  [90112, 1, "Oficio devuelto por falta de anexos", "Se valida el anexo 2.", "NO SE RESOLVIÓ ESE DÍA"],
  [90112, 0, "Oficio devuelto por falta de anexos", "En revisión final.", "EN CURSO"],
  [90116, 1, "Cambio de clave de un usuario externo", "Se valida quién puede hacer el cambio.", "NO SE RESOLVIÓ ESE DÍA"],
  [90118, 1, "Anexo que no abre en el visor", "Se revisa el formato del anexo.", "NO SE RESOLVIÓ ESE DÍA"],
  [90118, 0, "Anexo que no abre en el visor", "Se prueba en otro equipo.", "EN CURSO"],
  [90107, 0, "Radicado de salida aparece duplicado", "Se compara el radicado con su copia.", "EN CURSO"],
] as const) docum.logbook.add({ ticketId, sprint: "12", fechaGestion: day(back), fechaInicio: day(back), fechaFin: day(back), responsable: "Persona Demo", requerimiento, area: "DATOS", observacion, estado });
await docum.connection.connectPasted("_zendesk_session=" + zendesk.state.session);
docum.reminders.set(90102, new Date(Date.now() + 90_000).toISOString(), "Ver si llegó la aprobación del líder");
docum.reminders.set(90088, new Date(Date.now() + 3 * 86_400_000).toISOString(), "Preguntar al proveedor por el validador");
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
