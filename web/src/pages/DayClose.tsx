/** Cierre del día: lo que quedó por anotar, para revisarlo y guardarlo junto. No cambia los tickets. */
import { useEffect, useState } from "react";
import type { AppState, DayClose, FeedDraft, LogInput } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { ActionButton, Banner, Button, Dialog, errText, Loading } from "../ui.tsx";
import { DraftCard, records, type Row } from "./Feed.tsx";

type Part = "drafts" | "open" | "idle";
const PARTS: [Part, string, string][] = [
  ["drafts", "Trabajaste hoy y falta anotarlos", "Ya vienen marcados. Corrige lo que haga falta."],
  ["open", "Quedaron “en curso”", "Marca los que no se resolvieron hoy: su registro pasa al estado que elijas."],
  ["idle", "Siguen abiertos y hoy no los tocaste", "Marca solo los que quieras dejar anotados."],
];

export function DayCloseDialog({ state, onClose }: { state: AppState; onClose(): void }) {
  const [day, setDay] = useState<DayClose | null>(null);
  const [rows, setRows] = useState<(Row & { part: Part })[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  useEffect(() => {
    let gone = false;
    api<DayClose>("POST", "/api/bitacora/cierre").then(
      (r) => {
        if (gone) return;
        const of = (part: Part, list: FeedDraft[]) => list.map((d) => ({ ...d, part, on: part === "drafts" }));
        setRows(PARTS.flatMap(([part]) => of(part, r[part])));
        setDay(r);
      },
      (e: unknown) => !gone && setProblem(errText(e)),
    );
    return () => void (gone = true);
  }, []);
  const change = (i: number, next: (r: Row & { part: Part }) => Row & { part: Part }) => {
    setEdited(true);
    setRows((list) => list.map((r, n) => (n === i ? next(r) : r)));
  };
  const picked = rows.filter((r) => r.on);
  const noState = picked.filter((r) => !r.entry.estado.trim()).length;
  return (
    <Dialog title="Cierre del día" onClose={() => (edited && saved === null && !leaving ? setLeaving(true) : onClose())} wide>
      {!day ? (
        problem ? <Banner tone="bad">{problem}</Banner> : <Loading label="Revisando tu día" />
      ) : saved !== null ? (
        <>
          <div className="dialog-body">
            <Banner tone="good">Día cerrado: {saved === 1 ? "se guardó 1 registro" : "se guardaron " + saved + " registros"} en tu bitácora.</Banner>
            <p className="meta">Para llevarlos a tu hoja usa Alimentar base, en Bitácora.</p>
          </div>
          <footer className="dialog-foot">
            <Button kind="primary" onClick={onClose}>
              Listo
            </Button>
          </footer>
        </>
      ) : (
        <>
          <div className="dialog-body">
            {day.unread > 0 && <Banner tone="warn">Zendesk no dejó leer el historial de {day.unread === 1 ? "1 ticket" : day.unread + " tickets"}.</Banner>}
            {day.truncated && <Banner tone="warn">Hoy hay más tickets de los que se revisan de una vez: podría faltar alguno.</Banner>}
            <p>
              {day.done.length ? "Hoy ya anotaste " + records(day.done.length) + "." : "Hoy todavía no has anotado nada."} {rows.length ? "Nada se guarda hasta que lo apruebes, y los tickets no se tocan." : ""}
            </p>
            {!rows.length && <Banner tone="good">No queda nada pendiente por anotar hoy.</Banner>}
            {PARTS.map(([part, title, hint]) => {
              const mine = rows.flatMap((r, i) => (r.part === part ? [{ r, i }] : []));
              const every = mine.every(({ r }) => r.on);
              return (
                mine.length > 0 && (
                  <section key={part} className="stack close-part">
                    <div className="card-head">
                      <h3>
                        {title} <span className="meta">({mine.length})</span>
                      </h3>
                      {mine.length > 1 && (
                        <Button kind="ghost" onClick={() => setRows(rows.map((r) => (r.part === part ? { ...r, on: !every } : r)))}>
                          {every ? "Quitar todos" : "Marcar todos"}
                        </Button>
                      )}
                    </div>
                    <p className="meta">{hint}</p>
                    {mine.map(({ r, i }) => (
                      <DraftCard key={i} row={r} states={day.states} ai={Boolean(state.ai) && part === "drafts"} onToggle={(on) => change(i, (x) => ({ ...x, on }))} onChange={(p: Partial<LogInput>) => change(i, (x) => ({ ...x, entry: { ...x.entry, ...p } }))} />
                    ))}
                  </section>
                )
              );
            })}
          </div>
          <footer className="dialog-foot">
            {leaving ? (
              <>
                <span className="grow">¿Cerrar sin guardar lo que marcaste?</span>
                <Button onClick={() => setLeaving(false)}>Seguir revisando</Button>
                <Button kind="danger" onClick={onClose}>
                  Descartar
                </Button>
              </>
            ) : rows.length ? (
              <>
                {noState > 0 && <span className="grow meta">Falta elegir el estado en {noState}.</span>}
                <ActionButton
                  kind="primary"
                  disabled={!picked.length || noState > 0}
                  action={async () => {
                    const r = await api<{ saved: number; updated: number }>("POST", "/api/bitacora/alimentar/guardar", {
                      entries: picked.filter((x) => !x.replaces).map((x) => x.entry),
                      updates: picked.flatMap((x) => (x.replaces ? [{ id: x.replaces.id, entry: x.entry }] : [])),
                    });
                    setSaved(r.saved + r.updated);
                  }}
                >
                  {picked.length ? "Guardar " + records(picked.length) : "Marca lo que quieras guardar"}
                </ActionButton>
              </>
            ) : (
              <Button kind="primary" onClick={onClose}>
                Listo
              </Button>
            )}
          </footer>
        </>
      )}
    </Dialog>
  );
}
