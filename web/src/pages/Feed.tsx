/** Alimentar la base: buscar lo que hice en Zendesk, revisarlo, guardarlo y llevarlo a mi hoja. Cada paso lo inicia la persona. */
import { AppWindow, ClipboardCopy, ExternalLink, FileSpreadsheet, RefreshCw, Search, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { logTone } from "../../../shared/logstats.ts";
import type { AppState, FeedDraft, FeedResult, LinkedSheet, LogEntry, LogInput, SheetGap, SheetRows } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { logDate, today } from "../format.ts";
import { ActionButton, Banner, Button, Dialog, errText, Field, Loading } from "../ui.tsx";
import { cancelSheet, SheetWait } from "./Import.tsx";

export type Row = FeedDraft & { on: boolean };
export const records = (n: number) => n + (n === 1 ? " registro" : " registros");
const dayBefore = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString("sv-SE");

export function FeedDialog({ state, entries, onClose }: { state: AppState; entries: LogEntry[]; onClose(): void }) {
  const { data: linked } = useApi<{ sheet: LinkedSheet | null }>("/api/bitacora/hoja", "bitacora");
  const lastDay = entries.reduce((d, e) => (e.fechaGestion > d ? e.fechaGestion : d), "");
  const [since, setSince] = useState(() => (!lastDay || lastDay > today() ? today() : lastDay < dayBefore(30) ? dayBefore(30) : lastDay));
  const [found, setFound] = useState<FeedResult | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [done, setDone] = useState<{ saved: number; updated: number } | null>(null);
  const [gap, setGap] = useState<SheetGap | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [copied, setCopied] = useState<(SheetRows & { ids: number[]; manual: boolean }) | null>(null);
  const [tab, setTab] = useState("");
  const [landed, setLanded] = useState<number | null>(null);
  const [busy, setBusy] = useState<"zendesk" | "hoja" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const windowOpen = useRef(false);
  // Cerrar este diálogo también cierra la ventana de Google.
  useEffect(
    () => () => {
      if (windowOpen.current) void cancelSheet().catch(() => undefined);
    },
    [],
  );

  const run = async (what: "zendesk" | "hoja", work: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    try {
      await work();
    } catch (e) {
      setProblem(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const search = () =>
    run("zendesk", async () => {
      const r = await api<FeedResult>("POST", "/api/bitacora/alimentar/buscar", { since });
      setFound(r);
      setRows(r.drafts.map((d) => ({ ...d, on: true })));
      setEdited(false);
    });
  const readSheet = (verify = false) =>
    run("hoja", async () => {
      windowOpen.current = true;
      try {
        const g = await api<SheetGap>("POST", "/api/bitacora/alimentar/hoja", { verify });
        if (verify && copied) setLanded(copied.ids.filter((id) => !g.missing.some((e) => e.id === id)).length);
        setGap(g);
        setChosen(g.missing.filter((e) => !e.old).map((e) => e.id));
        if (!verify) setCopied(null);
      } finally {
        windowOpen.current = false;
      }
    });
  const patch = (i: number, p: Partial<LogInput>) => {
    setEdited(true);
    setRows((list) => list.map((r, n) => (n === i ? { ...r, entry: { ...r.entry, ...p } } : r)));
  };
  const picked = rows.filter((r) => r.on);
  const noState = picked.filter((r) => !r.entry.estado.trim()).length;
  const reviewing = Boolean(found) && !done && !gap;
  const close = () => (reviewing && edited && !leaving ? setLeaving(true) : onClose());
  /** La hoja se abre con la sesión de Google que ya se inició en la ventana de TikZen. */
  const signedIn = Boolean(linked?.sheet?.window);
  const openSheet = () => api("POST", "/api/bitacora/alimentar/abrir");
  const copy = async () => {
    const r = await api<SheetRows>("POST", "/api/bitacora/alimentar/filas", { ids: chosen, tab: tab.trim() || null });
    const manual = await navigator.clipboard.writeText(r.text).then(
      () => false,
      () => true,
    );
    setLanded(null);
    setCopied({ ...r, ids: chosen, manual });
    if (signedIn && !manual) await openSheet();
  };
  const sheetButton = linked?.sheet ? (
    <Button kind={found ? "primary" : "plain"} icon={<FileSpreadsheet />} onClick={() => void readSheet()}>
      Ver qué le falta a mi hoja
    </Button>
  ) : (
    <p className="meta">Para llevarlos a tu hoja, conéctala primero en Importar.</p>
  );
  const trouble = problem && <Banner tone="bad">{problem}</Banner>;

  return (
    <Dialog title={gap ? "Llevar a mi hoja" : reviewing ? "Revisa antes de guardar" : "Alimentar base"} onClose={close} wide>
      {busy === "hoja" ? (
        linked?.sheet?.window ? <SheetWait /> : <Loading label="Leyendo tu hoja" />
      ) : busy ? (
        <Loading label="Revisando tu gestión en Zendesk" />
      ) : gap ? (
        <>
          <div className="dialog-body">
            {trouble}
            {gap.altered.length > 0 && (
              <Banner tone="bad">
                <b>Revisa tu hoja:</b> desde la lectura anterior cambiaron o ya no están {records(gap.altered.length)}: {gap.altered.slice(0, 8).map((a) => "#" + a.ticketId + " del " + logDate(a.fechaGestion)).join(", ")}
                {gap.altered.length > 8 && "…"}. Si no fuiste tú, usa Ctrl+Z en la hoja o Archivo → Historial de versiones.
              </Banner>
            )}
            {landed !== null && copied && (
              <Banner tone={landed === copied.count ? "good" : "warn"}>
                {landed === copied.count ? "Comprobado: " + (landed === 1 ? "el registro quedó" : "los " + landed + " registros quedaron") + " en tu hoja." : "En la hoja aparecen " + landed + " de " + copied.count + " registros copiados. Los que faltan siguen en la lista."}
                {landed === 0 && " Si al pegar Google dice “Solo lectura” o “Solo ver”, tu cuenta no puede editar esa hoja: pide permiso de editor a quien la administra."}
                {landed === copied.count && !gap.altered.length && " Lo que ya tenías sigue igual."}
              </Banner>
            )}
            {gap.problems.length > 0 && (
              <details className="import-list">
                <summary>Filas de tu hoja que no se pudieron leer: {gap.problems.length}</summary>
                <ul>
                  {gap.problems.map((p) => (
                    <li key={p.row}>
                      <b>Fila {p.row}</b> {p.text}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {gap.missing.length ? (
              <>
                <p>
                  A <b>{gap.sheet}</b> le faltan {records(gap.missing.length)}. TikZen no escribe en tu hoja: {signedIn ? "te la abre con tu cuenta, en la celda exacta, y ahí tú pulsas Ctrl + V." : "tú copias las filas y las pegas."}
                </p>
                <ul className="feed-missing">
                  {gap.missing.map((e) => (
                    <li key={e.id}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={chosen.includes(e.id)}
                          onChange={(x) => {
                            setChosen(x.target.checked ? [...chosen, e.id] : chosen.filter((id) => id !== e.id));
                            setCopied(null);
                          }}
                        />
                        <span>
                          <b>#{e.ticketId}</b> · {logDate(e.fechaGestion)} · {e.estado}
                          {e.old && <span className="meta"> · de una fecha anterior: quedaría al final</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              landed === null && <Banner tone="good">Tu hoja está al día con la bitácora.</Banner>
            )}
            {!gap.direct && !copied && gap.missing.length > 0 && (
              <Field label={"Enlace de la pestaña " + gap.sheet} hint="Solo la primera vez: abre tu hoja en esa pestaña y copia aquí la dirección completa. Sirve para abrirla en la celda exacta. Si lo dejas vacío, vas tú a la celda.">
                <input type="url" value={tab} placeholder="https://docs.google.com/spreadsheets/d/…/edit?gid=…" onChange={(e) => setTab(e.target.value)} />
              </Field>
            )}
            {gap.different > 0 && (
              <details className="import-list">
                <summary>{gap.different === 1 ? "1 registro dice" : gap.different + " registros dicen"} algo distinto en tu hoja</summary>
                <p className="meta">TikZen no cambia filas que ya existen. Si lo correcto es lo de TikZen, corrígelo en tu hoja; si es lo de la hoja, usa Importar → Traer cambios.</p>
                <ul>
                  {gap.changes.map((c, i) => (
                    <li key={i}>
                      <b>
                        #{c.ticketId} · {logDate(c.fechaGestion)}
                      </b>{" "}
                      {c.fields.map((f) => f.label + ": en la hoja “" + (f.before || "vacío") + "”, en TikZen “" + (f.after || "vacío") + "”").join(" · ")}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {copied && landed === null && (
              <div className="feed-steps">
                {copied.manual ? (
                  <Field label="El navegador no dejó copiar. Selecciona todo y copia tú:">
                    <textarea readOnly rows={5} value={copied.text} onFocus={(e) => e.target.select()} />
                  </Field>
                ) : (
                  <Banner tone="warn">
                    <b>Falta pegar.</b> {copied.count === 1 ? "La fila está lista" : "Las " + copied.count + " filas están listas"} en el portapapeles, pero todavía no {copied.count === 1 ? "está" : "están"} en tu hoja.
                  </Banner>
                )}
                <ol>
                  <li>
                    {signedIn ? (
                      copied.manual ? "Pulsa “Abrir mi hoja”" : "Ve a la ventana de Google que se abrió"
                    ) : (
                      <a href={copied.url} target="_blank" rel="noreferrer">
                        Abre tu hoja <ExternalLink />
                      </a>
                    )}
                    , en la pestaña {gap.sheet}.
                  </li>
                  {copied.shortOf !== null && (
                    <li>
                      Tu hoja solo llega hasta la fila {copied.shortOf}: baja al final y pulsa <b>Agregar</b> para crear más filas.
                    </li>
                  )}
                  <li>
                    El cuadro de arriba a la izquierda debe decir <b>{copied.cell}</b>. Si dice otra cosa, escríbelo ahí y pulsa <kbd>Intro</kbd>.
                  </li>
                  <li>
                    Con esa celda vacía, pega con <kbd>Ctrl</kbd> + <kbd>V</kbd> y espera a que diga “Guardado en Drive”.
                  </li>
                  <li>Vuelve aquí y pulsa Comprobar.</li>
                </ol>
              </div>
            )}
          </div>
          <footer className="dialog-foot">
            {copied && landed === null ? (
              <>
                {signedIn && (
                  <ActionButton icon={<AppWindow />} action={openSheet}>
                    Abrir mi hoja
                  </ActionButton>
                )}
                <ActionButton icon={<ClipboardCopy />} action={copy}>
                  Copiar otra vez
                </ActionButton>
                <Button kind="primary" icon={<RefreshCw />} onClick={() => void readSheet(true)}>
                  Comprobar
                </Button>
              </>
            ) : gap.missing.length ? (
              <>
                <Button onClick={onClose}>Cerrar</Button>
                <ActionButton kind="primary" icon={<ClipboardCopy />} disabled={!chosen.length} action={copy}>
                  {(chosen.length === 1 ? "Copiar 1 fila" : "Copiar " + chosen.length + " filas") + (signedIn ? " y abrir mi hoja" : "")}
                </ActionButton>
              </>
            ) : (
              <Button kind="primary" onClick={onClose}>
                Listo
              </Button>
            )}
          </footer>
        </>
      ) : done ? (
        <>
          <div className="dialog-body">
            {trouble}
            <Banner tone="good">
              Tu bitácora quedó al día: {[done.saved && done.saved + (done.saved === 1 ? " registro nuevo" : " registros nuevos"), done.updated && done.updated + (done.updated === 1 ? " actualizado" : " actualizados")].filter(Boolean).join(" y ")}.
            </Banner>
            {done.saved > 0 && <p>El siguiente paso es llevar los nuevos a tu hoja.</p>}
            {done.updated > 0 && <p>Si los actualizados ya estaban en tu hoja, corrígelos también allí: TikZen no cambia filas que ya existen. “Ver qué le falta a mi hoja” te dice cuáles son.</p>}
          </div>
          <footer className="dialog-foot">
            <Button onClick={onClose}>Más tarde</Button>
            {sheetButton}
          </footer>
        </>
      ) : found ? (
        <>
          <div className="dialog-body">
            {trouble}
            {found.unread > 0 && <Banner tone="warn">Zendesk no dejó leer el historial de {found.unread === 1 ? "1 ticket" : found.unread + " tickets"}.</Banner>}
            {found.truncated && <Banner tone="warn">Hay más tickets de los que se revisan de una vez. Se tomaron los {found.checked} más recientes; busca desde una fecha más cercana.</Banner>}
            {rows.length ? (
              <>
                <p>Días en que comentaste, cambiaste el estado o devolviste un ticket y que faltan en tu bitácora o quedaron atrasados en ella. Corrige lo que haga falta y quita los que no quieras.</p>
                {state.ai && <p className="meta">“Redactar con IA” envía la conversación de ese ticket a {state.ai.provider}. Solo pasa si lo pulsas.</p>}
                {rows.map((r, i) => (
                  <DraftCard key={r.entry.ticketId + "|" + i} row={r} states={found.states} ai={Boolean(state.ai)} onToggle={(on) => setRows((l) => l.map((x, n) => (n === i ? { ...x, on } : x)))} onChange={(p) => patch(i, p)} />
                ))}
              </>
            ) : (
              <Banner tone="good">No encontré gestión tuya sin registrar desde el {logDate(found.since)}.</Banner>
            )}
          </div>
          {leaving ? (
            <footer className="dialog-foot">
              <span className="grow">¿Descartar lo que corregiste?</span>
              <Button onClick={() => setLeaving(false)}>Seguir revisando</Button>
              <Button kind="danger" onClick={onClose}>
                Descartar
              </Button>
            </footer>
          ) : rows.length ? (
            <footer className="dialog-foot">
              {noState > 0 && <span className="grow meta">Falta elegir el estado en {noState}.</span>}
              <Button onClick={() => setFound(null)}>Volver</Button>
              <ActionButton
                kind="primary"
                disabled={!picked.length || noState > 0}
                action={async () =>
                  setDone(
                    await api<{ saved: number; updated: number }>("POST", "/api/bitacora/alimentar/guardar", {
                      entries: picked.filter((r) => !r.replaces).map((r) => r.entry),
                      updates: picked.flatMap((r) => (r.replaces ? [{ id: r.replaces.id, entry: r.entry }] : [])),
                    }),
                  )
                }
              >
                {"Guardar " + records(picked.length)}
              </ActionButton>
            </footer>
          ) : (
            <footer className="dialog-foot">
              <Button onClick={() => setFound(null)}>Volver</Button>
              {sheetButton}
            </footer>
          )}
        </>
      ) : (
        <>
          <div className="dialog-body">
            {trouble}
            <p>Busco en Zendesk lo que hiciste y te lo muestro como borradores. Nada se guarda ni se envía hasta que tú lo apruebes, y los tickets no se tocan.</p>
            {state.zendesk.state !== "conectado" && <Banner tone="warn">Conecta Zendesk primero, en Conexiones.</Banner>}
            <Field label="Desde" hint={lastDay ? "Tu último registro es del " + logDate(lastDay) + ". Se puede buscar hasta 31 días atrás." : "Se puede buscar hasta 31 días atrás."}>
              <input type="date" value={since} max={today()} min={dayBefore(30)} onChange={(e) => setSince(e.target.value)} />
            </Field>
          </div>
          <footer className="dialog-foot">
            {sheetButton}
            <Button kind="primary" icon={<Search />} disabled={!since || state.zendesk.state !== "conectado"} onClick={() => void search()}>
              Buscar mi gestión
            </Button>
          </footer>
        </>
      )}
    </Dialog>
  );
}

/** Un borrador para revisar. Sin marcar solo se ve su encabezado. */
export function DraftCard({ row: { entry: e, ...r }, states, ai, onToggle, onChange }: { row: Row; states: string[]; ai: boolean; onToggle(on: boolean): void; onChange(p: Partial<LogInput>): void }) {
  const line = (key: "sprint" | "area" | "responsable", label: string) => (
    <Field label={label}>
      <input value={e[key]} onChange={(x) => onChange({ [key]: x.target.value })} />
    </Field>
  );
  const date = (key: "fechaInicio" | "fechaFin", label: string) => (
    <Field label={label}>
      <input type="date" value={e[key]} onChange={(x) => onChange({ [key]: x.target.value })} />
    </Field>
  );
  return (
    <section className={"feed-card" + (r.on ? "" : " off")}>
      <div className="feed-head">
        <label className="check grow">
          <input type="checkbox" checked={r.on} onChange={(x) => onToggle(x.target.checked)} />
          <span>
            <b>#{e.ticketId}</b> · {logDate(e.fechaGestion)} · {r.subject}
          </span>
        </label>
        {ai && r.on && (
          <ActionButton
            icon={<Sparkles />}
            action={async () => {
              const t = await api<{ requerimiento: string; observacion: string }>("POST", "/api/bitacora/alimentar/redactar", { ticketId: e.ticketId, day: e.fechaGestion });
              onChange(r.known ? { observacion: t.observacion } : t);
            }}
          >
            Redactar con IA
          </ActionButton>
        )}
        <a href={r.url} target="_blank" rel="noreferrer" aria-label={"Abrir el ticket " + e.ticketId + " en Zendesk"}>
          <ExternalLink />
        </a>
      </div>
      {r.on && (
        <>
          {r.replaces && (
            <p className="meta">
              Ya está en tu bitácora como “{r.replaces.estado}”{{ devuelto: ", pero ese día se devolvió", resuelto: ", pero ese día se resolvió" }[logTone(e.estado) as string]}. Se actualiza ese registro, no se crea otro.
            </p>
          )}
          <Field label="Requerimiento" hint={r.known ? "El mismo que ya usaste para este ticket." : undefined}>
            <textarea rows={2} value={e.requerimiento} onChange={(x) => onChange({ requerimiento: x.target.value })} />
          </Field>
          <Field label="Observación">
            <textarea rows={3} value={e.observacion} placeholder="Qué hiciste ese día" onChange={(x) => onChange({ observacion: x.target.value })} />
          </Field>
          <div className="grid2">
            <Field label="Estado" hint={r.zendeskStatus ? "Ese día quedó en Zendesk como “" + r.zendeskStatus + "”." : undefined}>
              {states.length ? (
                <select value={e.estado} onChange={(x) => onChange({ estado: x.target.value })}>
                  <option value="">Elige el estado</option>
                  {states.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              ) : (
                <input value={e.estado} onChange={(x) => onChange({ estado: x.target.value })} />
              )}
            </Field>
            {line("responsable", "Responsable")}
          </div>
          <details className="import-list">
            <summary>
              Sprint {e.sprint || "sin definir"} · {e.area || "sin área"} · fechas
            </summary>
            <div className="grid3 feed-more">
              {line("sprint", "Sprint")}
              {line("area", "Área")}
              {date("fechaInicio", "Inicio")}
              {date("fechaFin", "Fin")}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
