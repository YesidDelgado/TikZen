/** Informe de un sprint o unas fechas, listo para copiar. Sale de la bitácora: no usa IA ni envía nada. */
import { ClipboardCopy, Download } from "lucide-react";
import { useMemo, useState } from "react";
import { filterLog, NO_FILTER } from "../../../shared/logstats.ts";
import { buildReport, daysNote, daysText, reportFigures, reportGroups, reportHtml, reportText } from "../../../shared/report.ts";
import type { LogEntry, Managed } from "../../../shared/types.ts";
import { useApi } from "../api.ts";
import { logDate, today } from "../format.ts";
import { ActionButton, Button, Dialog, Field, useToast } from "../ui.tsx";

const DATES = "fechas";

export function ReportDialog({ all, sprint, onClose }: { all: LogEntry[]; /** El que ya estaba filtrado, o el de Ajustes. */ sprint: string; onClose(): void }) {
  const toast = useToast();
  const managed = useApi<Managed>("/api/gestion", "gestion").data;
  // Vienen del más reciente al más viejo.
  const sprints = useMemo(() => [...new Set(all.map((e) => e.sprint).filter(Boolean))], [all]);
  const [scope, setScope] = useState(sprints.includes(sprint) ? "s:" + sprint : sprints.length ? "s:" + sprints[0] : DATES);
  const [from, setFrom] = useState(today().slice(0, 8) + "01");
  const [to, setTo] = useState(today());
  const [manual, setManual] = useState(false);
  const report = useMemo(() => {
    const bySprint = scope !== DATES;
    const list = filterLog(all, bySprint ? { ...NO_FILTER, sprint: scope.slice(2) } : { ...NO_FILTER, from, to });
    const days = list.map((e) => e.fechaGestion).sort();
    const range = bySprint ? (days.length ? " (" + logDate(days[0]) + " a " + logDate(days.at(-1)!) + ")" : "") : "";
    return buildReport("Informe de gestión · " + (bySprint ? "Sprint " + scope.slice(2) + range : logDate(from) + " a " + logDate(to)), list, managed);
  }, [all, scope, from, to, managed]);
  const text = reportText(report);

  const copy = async () => {
    const as = (type: string, body: string) => new Blob([body], { type });
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": as("text/html", reportHtml(report)), "text/plain": as("text/plain", text) })]);
    } catch {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return setManual(true);
      }
    }
    toast("Informe copiado. Pégalo en un correo, un chat o un documento.");
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + text.replaceAll("\n", "\r\n")], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "informe-" + (scope === DATES ? from + "-a-" + to : "sprint-" + scope.slice(2).replace(/[^\w-]+/g, "_")) + ".txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog title="Informe" onClose={onClose} wide>
      <div className="dialog-body">
        <div className="grid3">
          <Field label="De qué">
            <select value={scope} onChange={(e) => setScope(e.target.value)}>
              {sprints.map((s) => (
                <option key={s} value={"s:" + s}>
                  Sprint {s}
                </option>
              ))}
              <option value={DATES}>Unas fechas</option>
            </select>
          </Field>
          {scope === DATES && (
            <>
              <Field label="Desde">
                <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              </Field>
              <Field label="Hasta">
                <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
              </Field>
            </>
          )}
        </div>
        <h3>{report.title}</h3>
        <dl className="figures">
          {reportFigures(report).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="meta">Cada ticket cuenta una vez, según su último registro. {daysNote(report)}</p>
        {manual && (
          <Field label="El navegador no dejó copiar. Selecciona todo y copia tú:">
            <textarea readOnly rows={6} value={text} onFocus={(e) => e.target.select()} />
          </Field>
        )}
        {reportGroups(report).map(([name, rows]) => (
          <details key={name} className="import-list" open={rows.length <= 8}>
            <summary>
              {name} ({rows.length})
            </summary>
            <ul className="report-rows">
              {rows.map((r) => (
                <li key={r.ticketId}>
                  <b>#{r.ticketId}</b> {r.requerimiento || r.observacion || "Sin requerimiento"} <span className="meta">{[logDate(r.fecha), r.estado, r.days !== null && daysText(r.days)].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      <footer className="dialog-foot">
        <Button icon={<Download />} disabled={!report.tickets} onClick={download}>
          Descargar
        </Button>
        <ActionButton kind="primary" icon={<ClipboardCopy />} disabled={!report.tickets} action={copy}>
          Copiar informe
        </ActionButton>
      </footer>
    </Dialog>
  );
}
