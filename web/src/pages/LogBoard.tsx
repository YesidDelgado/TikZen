/** Tablero de la bitácora. Todos los filtros y gráficos actúan sobre los mismos registros. */
import { useMemo, type ReactNode } from "react";
import { byRecent, countBy, filterLog, logStats, tally, type LogField, type LogFilter } from "../../../shared/logstats.ts";
import type { LogEntry } from "../../../shared/types.ts";
import { Bars, Trend } from "../charts.tsx";
import { go } from "../nav.ts";
import { Button, Empty } from "../ui.tsx";
import { Kpi } from "./Board.tsx";
import { LogFilterBar, LogResult, LogTable, useLogFilter } from "./LogTable.tsx";

const TOP = 7;
const SPRINT = "Sprint ";
const byCount = (a: [string, number], b: [string, number]) => b[1] - a[1] || a[0].localeCompare(b[0], "es", { numeric: true });
const rows = (list: [string, number][]) => list.map(([label, count]) => ({ label, count }));
const decimal = (n: number) => n.toLocaleString("es", { maximumFractionDigits: 1 });

export function LogBoard({ all, tabs }: { all: LogEntry[]; tabs: ReactNode }) {
  const [filter, setFilter] = useLogFilter();
  const list = useMemo(() => filterLog(all, filter).sort(byRecent), [all, filter]);
  const s = useMemo(() => logStats(list, all), [list, all]);
  // Los filtros valen para todos los gráficos: ninguno muestra algo que no esté filtrado.
  const by = (key: LogField) => countBy(list, all, key);
  const toggle = (key: keyof LogFilter, value: string) => setFilter({ ...filter, [key]: filter[key] === value ? "" : value });
  const oneTicket = /^#\d+$/.test(filter.text);
  const busiest = tally(list, (e) => "#" + e.ticketId).sort(byCount).slice(0, TOP);
  const people = by("responsable").sort(byCount);
  const areas = by("area").sort(byCount);
  const extra = people.length > 1 || filter.responsable ? { key: "responsable" as const, title: "Gestiones por responsable", list: people } : areas.length > 1 || filter.area ? { key: "area" as const, title: "Gestiones por área", list: areas } : null;
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Tablero</h1>
          <p className="sub">Lo registrado en tu bitácora</p>
        </div>
        {tabs}
      </header>
      {!all.length ? (
        <Empty
          title="Tu bitácora está vacía"
          action={
            <Button kind="primary" onClick={() => go("bitacora")}>
              Ir a la bitácora
            </Button>
          }
        >
          Importa tu Excel o registra tu gestión para ver aquí los indicadores.
        </Empty>
      ) : (
        <>
          <LogFilterBar all={all} value={filter} onChange={setFilter} />
          <LogResult list={list} all={all} value={filter} onChange={setFilter} />
          <div className="tiles">
            <Kpi label="Gestiones" value={s.entries} note={s.entries === 1 ? "registro" : "registros"} />
            <Kpi label="Tickets" value={s.tickets} note={!s.tickets ? "sin tickets" : decimal(s.entries / s.tickets) === "1" ? "una gestión por ticket" : decimal(s.entries / s.tickets) + " gestiones por ticket"} />
            <Kpi label="Resueltos" value={s.solved} note={s.tickets ? Math.round((s.solved / s.tickets) * 100) + " % de los tickets" : "sin tickets"} />
            <Kpi label="Sin resolver" value={s.open} note="según su último registro" tone={s.open ? "warn" : undefined} />
            <Kpi label="Devueltos" value={s.returned} note="tickets con alguna devolución" />
            <Kpi label="Tiempo de gestión" value={s.days === null ? "—" : s.days === 0 ? "Mismo día" : decimal(s.days) + (s.days === 1 ? " día" : " días")} note="de inicio a fin, en resueltos" />
          </div>
          <div className="columns wide-left log-bars">
            {s.series.length ? (
              <Trend title={s.weekly ? "Gestiones por semana" : "Gestiones por día"} labels={{ created: "Gestiones", solved: filter.estado ? undefined : "Resueltas" }} weekly={s.weekly} series={s.series} created={s.entries} solved={s.series.reduce((n, d) => n + d.solved, 0)} />
            ) : (
              <section className="card">
                <h2>Gestiones por día</h2>
                <p className="meta">Sin datos.</p>
              </section>
            )}
            <Bars title="Gestiones por estado" rows={rows(by("estado").sort(byCount))} selected={filter.estado || null} onPick={(l) => toggle("estado", l)} />
          </div>
          <div className="thirds">
            <Bars title="Gestiones por sprint" rows={by("sprint").sort(([a], [b]) => b.localeCompare(a, "es", { numeric: true })).map(([label, count]) => ({ label: SPRINT + label, count }))} selected={filter.sprint ? SPRINT + filter.sprint : null} onPick={(l) => toggle("sprint", l.slice(SPRINT.length))} />
            <Bars title="Tickets con más gestiones" rows={rows(busiest)} selected={oneTicket ? filter.text : null} onPick={(l) => toggle("text", l)} />
            {extra && <Bars title={extra.title} rows={rows(extra.list.slice(0, TOP))} selected={filter[extra.key] || null} onPick={(l) => toggle(extra.key, l)} />}
          </div>
          <section className="stack" aria-live="polite">
            <h2>
              Registros <span className="meta">({list.length})</span>
            </h2>
            <LogTable key={JSON.stringify(filter)} list={list} all={all} />
          </section>
          <p className="meta">Resueltos y sin resolver se cuentan por ticket, según su último registro. En el gráfico no se muestran los fines de semana sin gestión.</p>
        </>
      )}
    </>
  );
}
