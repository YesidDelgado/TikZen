import { CalendarCheck, ChartColumn, CloudUpload, DatabaseZap, Download, ExternalLink, FileText, FileUp, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { byRecent, filterLog } from "../../../shared/logstats.ts";
import type { AppState, DriveFile, LogEntry, LogInput } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { today } from "../format.ts";
import { ActionButton, Banner, Button, Dialog, Empty, Loading } from "../ui.tsx";
import { openLogBoard } from "./Board.tsx";
import { DayCloseDialog } from "./DayClose.tsx";
import { FeedDialog } from "./Feed.tsx";
import { ImportDialog } from "./Import.tsx";
import { LogForm } from "./LogForm.tsx";
import { LogFilterBar, LogResult, LogTable, useLogFilter } from "./LogTable.tsx";
import { ReportDialog } from "./Report.tsx";

export function Logbook({ state }: { state: AppState }) {
  const { data, error } = useApi<LogEntry[]>("/api/bitacora", "bitacora");
  const [filter, setFilter] = useLogFilter();
  const [adding, setAdding] = useState(false);
  const [toDrive, setToDrive] = useState<"preguntar" | DriveFile | null>(null);
  const [importing, setImporting] = useState(false);
  const [feeding, setFeeding] = useState(false);
  const [closing, setClosing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const all = data ?? [];
  const list = useMemo(() => filterLog(data ?? [], filter).sort(byRecent), [data, filter]);
  const { sprint } = filter;
  const active = Object.entries(filter).filter(([, v]) => v);
  const blank: LogInput = { ticketId: 0, sprint: state.settings.sprint, area: state.settings.area, responsable: state.zendesk.user?.name ?? "", requerimiento: "", observacion: "", estado: "EN CURSO", fechaGestion: today(), fechaInicio: "", fechaFin: "" };
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Bitácora</h1>
          <p className="sub">Lo que gestionas en cada ticket. Pulsa un registro para verlo completo.</p>
        </div>
        <Button icon={<FileUp />} onClick={() => setImporting(true)}>
          Importar
        </Button>
        <a className={"btn btn-plain" + (data?.length ? "" : " off")} href={"/api/bitacora/exportar.csv" + (active.length ? "?" + active.map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&") : "")} download>
          <Download /> <span>{active.length ? "Exportar filtrados (" + list.length + ")" : "Exportar CSV"}</span>
        </a>
        {state.drive.state === "conectado" && (
          <Button icon={<CloudUpload />} disabled={!data?.length} onClick={() => setToDrive("preguntar")}>
            Guardar en Drive
          </Button>
        )}
        <Button icon={<Plus />} onClick={() => setAdding(true)}>
          Registrar
        </Button>
        <Button kind="primary" icon={<DatabaseZap />} disabled={!data} onClick={() => setFeeding(true)}>
          Alimentar base
        </Button>
      </header>
      {toDrive && (
        <Dialog title="Guardar en Google Drive" onClose={() => setToDrive(null)}>
          {toDrive === "preguntar" ? (
            <>
              <div className="dialog-body">
                <p>
                  Se guarda {sprint ? "el sprint " + sprint : "toda la bitácora"} como hoja de cálculo en el Drive de <b>{state.drive.account?.email}</b>.
                </p>
                <p className="meta">Si ya la habías guardado, se actualiza la misma hoja y se reemplaza lo que hayas escrito en ella.</p>
              </div>
              <footer className="dialog-foot">
                <Button onClick={() => setToDrive(null)}>Cancelar</Button>
                <ActionButton kind="primary" action={async () => setToDrive((await api<{ file: DriveFile }>("POST", "/api/drive/bitacora", { sprint })).file)}>
                  Guardar en Drive
                </ActionButton>
              </footer>
            </>
          ) : (
            <div className="dialog-body">
              <Banner tone="good">Quedó guardada como “{toDrive.name}”.</Banner>
              {toDrive.url && (
                <a className="btn btn-plain" href={toDrive.url} target="_blank" rel="noreferrer">
                  <ExternalLink /> <span>Abrir la hoja</span>
                </a>
              )}
            </div>
          )}
        </Dialog>
      )}
      {error && <Banner tone="bad">{error}</Banner>}
      {!data ? (
        !error && <Loading />
      ) : !data.length ? (
        <Empty
          title="Tu bitácora está vacía"
          action={
            <Button kind="primary" icon={<FileUp />} onClick={() => setImporting(true)}>
              Importar mi Excel
            </Button>
          }
        >
          Trae tu base de tickets desde Excel o Google Sheets, registra aquí lo que haces en cada ticket, o hazlo desde el propio ticket con los datos ya puestos.
        </Empty>
      ) : (
        <>
          <LogFilterBar all={all} value={filter} onChange={setFilter} />
          <div className="card-head">
            <LogResult list={list} all={all} value={filter} onChange={setFilter} />
            <div className="row wrap end">
              {state.zendesk.state === "conectado" && state.zendesk.user?.role !== "end-user" && (
                <Button kind="ghost" icon={<CalendarCheck />} onClick={() => setClosing(true)}>
                  Cerrar el día
                </Button>
              )}
              <Button kind="ghost" icon={<FileText />} onClick={() => setReporting(true)}>
                Informe
              </Button>
              <Button kind="ghost" icon={<ChartColumn />} onClick={openLogBoard}>
                Ver en el tablero
              </Button>
            </div>
          </div>
          <LogTable key={JSON.stringify(filter)} list={list} all={all} />
        </>
      )}
      {feeding && data && <FeedDialog state={state} entries={data} onClose={() => setFeeding(false)} />}
      {closing && <DayCloseDialog state={state} onClose={() => setClosing(false)} />}
      {reporting && data && <ReportDialog all={data} sprint={sprint || state.settings.sprint} onClose={() => setReporting(false)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      {adding && <LogForm value={blank} onClose={() => setAdding(false)} />}
    </>
  );
}
