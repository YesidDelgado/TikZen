/** Importar a la bitácora: elegir el origen, revisar lo que cambia y confirmar. */
import { AppWindow, FileSpreadsheet, Link2, RefreshCw, Unlink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ImportPreview, LinkedSheet } from "../../../shared/types.ts";
import { api, ApiError, useApi } from "../api.ts";
import { ago } from "../format.ts";
import { ActionButton, Banner, Button, Dialog, errText, Field, Loading } from "../ui.tsx";

const count = (n: number, one: string, many: string) => n.toLocaleString("es") + " " + (n === 1 ? one : many);
const toBase64 = (file: File) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => fail(new Error("No se pudo abrir el archivo."));
    r.readAsDataURL(file);
  });

export const cancelSheet = () => api("POST", "/api/bitacora/importar/hoja/cancelar");
/** Mientras la ventana de Google descarga la hoja. */
export const SheetWait = () => (
  <>
    <div className="dialog-body">
      <Loading label="Esperando la hoja" />
      <p>Se abrió una ventana de Google. Si lo pide, entra con la cuenta que tiene acceso a la hoja; al descargarse, la ventana se cierra sola.</p>
      <p className="meta">Si ves la hoja abierta y no pasa nada, usa Archivo → Descargar → Microsoft Excel en esa misma ventana.</p>
    </div>
    <footer className="dialog-foot">
      <ActionButton action={cancelSheet}>Cancelar</ActionButton>
    </footer>
  </>
);

export function ImportDialog({ onClose }: { onClose(): void }) {
  const { data: linked } = useApi<{ sheet: LinkedSheet | null }>("/api/bitacora/hoja", "bitacora");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [review, setReview] = useState<ImportPreview | null>(null);
  const [changes, setChanges] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** La hoja es privada: se ofrece abrirla con la cuenta de la persona. */
  const [locked, setLocked] = useState(false);
  const [inWindow, setInWindow] = useState(false);
  const waiting = useRef(false);
  // Cerrar este diálogo también cierra la ventana de Google.
  useEffect(
    () => () => {
      if (waiting.current) void cancelSheet().catch(() => undefined);
    },
    [],
  );
  const [done, setDone] = useState<{ added: number; updated: number } | null>(null);

  const load = async (work: () => Promise<ImportPreview>) => {
    setBusy(true);
    setProblem(null);
    setLocked(false);
    try {
      setReview(await work());
    } catch (e) {
      if (e instanceof ApiError && e.status === 423) setLocked(true);
      else setProblem(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const readFile = (f: File, sheet: string | null = null) =>
    load(async () => {
      if (f.size > 8_000_000) throw new Error("El archivo es demasiado grande. El máximo es 8 MB.");
      return api<ImportPreview>("POST", "/api/bitacora/importar/archivo", { name: f.name, data: await toBase64(f), sheet });
    });
  const readSheet = (link: string | null, sheet: string | null = null, window = false) =>
    load(async () => {
      const opens = !sheet && (window || (!link && Boolean(linked?.sheet?.window)));
      waiting.current = opens;
      setInWindow(opens);
      try {
        return await api<ImportPreview>("POST", "/api/bitacora/importar/hoja", { url: link, sheet, window });
      } finally {
        waiting.current = false;
        setInWindow(false);
      }
    });
  const back = () => {
    setReview(null);
    setFile(null);
    setProblem(null);
  };
  const sheet = linked?.sheet;
  const updates = review && changes ? review.change.length : 0;
  const skipped = review?.problems.filter((p) => p.skipped).length ?? 0;

  return (
    <Dialog title={review && !done ? "Revisa antes de importar" : "Importar a la bitácora"} onClose={onClose} wide>
      {done ? (
        <>
          <div className="dialog-body">
            <Banner tone="good">
              Listo: {count(done.added, "registro nuevo", "registros nuevos")}
              {done.updated > 0 && " y " + count(done.updated, "actualizado", "actualizados")}.
            </Banner>
          </div>
          <footer className="dialog-foot">
            <Button kind="primary" onClick={onClose}>
              Ver la bitácora
            </Button>
          </footer>
        </>
      ) : busy && inWindow ? (
        <SheetWait />
      ) : busy ? (
        <Loading label="Leyendo" />
      ) : review ? (
        <>
          <div className="dialog-body">
            {review.sheets.length > 1 && (
              <Field label="Pestaña">
                <select value={review.sheet} onChange={(e) => void (file ? readFile(file, e.target.value) : readSheet(null, e.target.value))}>
                  {review.sheets.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Field>
            )}
            <dl className="import-counts">
              <div>
                <dt>Nuevos</dt>
                <dd>{review.add}</dd>
              </div>
              <div>
                <dt>Con cambios</dt>
                <dd>{review.change.length}</dd>
              </div>
              <div>
                <dt>Ya estaban</dt>
                <dd>{review.same}</dd>
              </div>
              <div>
                <dt>Se omiten</dt>
                <dd>{skipped}</dd>
              </div>
            </dl>
            <p className="meta">
              {review.source} · {review.sheet} · {count(review.total, "fila", "filas")}. No se borra nada de tu bitácora ni se modifica el origen.
            </p>
            {review.problems.length > 0 && (
              <details className="import-list" open={skipped > 0}>
                <summary>{count(review.problems.length, "fila con observaciones", "filas con observaciones")}</summary>
                <ul>
                  {review.problems.map((p, i) => (
                    <li key={i}>
                      <b>Fila {p.row}</b> {p.text} {p.skipped ? "No se importa." : "Se importa tal como está."}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {review.change.length > 0 && (
              <>
                <label className="check">
                  <input type="checkbox" checked={changes} onChange={(e) => setChanges(e.target.checked)} />
                  Actualizar en TikZen los que cambiaron
                </label>
                <details className="import-list" open>
                  <summary>Qué cambia</summary>
                  <ul>
                    {review.change.map((c, i) => (
                      <li key={i}>
                        <b>
                          #{c.ticketId} · {c.fechaGestion}
                        </b>
                        {c.fields.map((x) => (
                          <span key={x.label} className="import-change">
                            {x.label}: <s>{x.before || "vacío"}</s> → {x.after || "vacío"}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            )}
            {review.sample.length > 0 && (
              <div className="table-wrap">
                <table className="table still">
                  <caption className="meta">Primeros registros nuevos</caption>
                  <thead>
                    <tr>
                      <th>Gestión</th>
                      <th>Ticket</th>
                      <th>Requerimiento</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {review.sample.map((e, i) => (
                      <tr key={i}>
                        <td className="num">{e.fechaGestion}</td>
                        <td>#{e.ticketId}</td>
                        <td className="import-text">{e.requerimiento}</td>
                        <td>{e.estado}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <footer className="dialog-foot">
            <Button onClick={back}>Volver</Button>
            <ActionButton kind="primary" disabled={!review.add && !updates} action={async () => setDone(await api("POST", "/api/bitacora/importar", { id: review.id, changes }))}>
              {review.add || updates ? "Importar " + count(review.add + updates, "registro", "registros") : "No hay nada nuevo"}
            </ActionButton>
          </footer>
        </>
      ) : (
        <div className="dialog-body">
          {problem && <Banner tone="bad">{problem}</Banner>}
          <section className="import-source">
            <h3>
              <FileSpreadsheet /> Desde un archivo
            </h3>
            <Field label="Excel (.xlsx) o CSV" hint="Con las columnas de tu hoja: # Ticket, Fecha gestión, Estado y las demás. Antes de guardar ves qué entra.">
              <input
                type="file"
                accept=".xlsx,.csv,.txt"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setFile(f);
                  void readFile(f);
                }}
              />
            </Field>
          </section>
          <section className="import-source">
            <h3>
              <Link2 /> Desde una hoja de Google
            </h3>
            {sheet ? (
              <>
                <p>
                  <a href={sheet.url} target="_blank" rel="noreferrer">
                    Tu hoja conectada
                  </a>
                  {sheet.sheet && " · " + sheet.sheet} · {sheet.readAt ? "importada " + ago(sheet.readAt) : "sin importar todavía"}
                </p>
                <div className="row wrap">
                  <Button kind="primary" icon={<RefreshCw />} onClick={() => void readSheet(null)}>
                    Traer cambios
                  </Button>
                  <ActionButton kind="ghost" icon={<Unlink />} action={() => api("DELETE", "/api/bitacora/hoja")}>
                    Desconectar la hoja
                  </ActionButton>
                </div>
                {sheet.window && <p className="meta">Se abre un momento la ventana de Google para descargarla. Al desconectar se borra esa sesión de este equipo.</p>}
              </>
            ) : (
              <>
                <Field label="Enlace de la hoja" hint="No hace falta hacerla pública. TikZen solo la lee, nunca escribe en ella.">
                  <input type="url" value={url} placeholder="https://docs.google.com/spreadsheets/d/…" onChange={(e) => setUrl(e.target.value)} />
                </Field>
                <div className="row">
                  <Button kind={locked ? "plain" : "primary"} disabled={!url.trim()} onClick={() => void readSheet(url)}>
                    Conectar hoja
                  </Button>
                </div>
                {locked && (
                  <Banner
                    tone="warn"
                    action={
                      <Button kind="primary" icon={<AppWindow />} onClick={() => void readSheet(url, null, true)}>
                        Entrar con Google
                      </Button>
                    }
                  >
                    <b>Esa hoja es privada.</b> Ábrela con tu cuenta: se descarga con tus permisos, sin hacerla pública. TikZen no lee tu contraseña; la sesión queda en un perfil de navegador aparte, solo en este equipo.
                  </Banner>
                )}
              </>
            )}
          </section>
        </div>
      )}
      {review && problem && !busy && <Banner tone="bad">{problem}</Banner>}
    </Dialog>
  );
}
