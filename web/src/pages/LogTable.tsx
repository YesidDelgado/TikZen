/** Registros de la bitácora: filtros, tabla compacta y detalle con el historial del ticket. */
import { Pencil, Ticket as TicketIcon, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { byRecent, countBy, filterLog, logTone, NO_FILTER, type LogField, type LogFilter, type LogTone } from "../../../shared/logstats.ts";
import type { LogEntry, LogInput, Managed } from "../../../shared/types.ts";
import { loggedDays } from "../../../shared/workdays.ts";
import { api, useApi } from "../api.ts";
import { go } from "../nav.ts";
import { ActionButton, Button, Dialog } from "../ui.tsx";
import { LogForm } from "./LogForm.tsx";
import { DaysCount } from "./Tickets.tsx";

const PAGE = 25;
const DATE = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", year: "numeric" });
export const logDate = (day: string) => (day ? DATE.format(new Date(day + "T12:00:00")).replaceAll(" de ", " ") : "—");

const TONE_CLASS: Record<LogTone, string> = { resuelto: "st-solved", devuelto: "st-new", espera: "st-pending", pendiente: "st-hold", curso: "st-open" };
const LogPill = ({ estado }: { estado: string }) => <span className={"pill log-pill " + TONE_CLASS[logTone(estado)]}>{estado}</span>;

const FILTER_KEY = "docum.bitacora.filtro";
/** El filtro es el mismo en la Bitácora y el Tablero, y sigue puesto al abrir un ticket y volver. Se olvida al cerrar la ventana. */
export function useLogFilter(): [LogFilter, (f: LogFilter) => void] {
  const [filter, setFilter] = useState<LogFilter>(() => {
    try {
      return { ...NO_FILTER, ...(JSON.parse(sessionStorage.getItem(FILTER_KEY) ?? "{}") as Partial<LogFilter>) };
    } catch {
      return NO_FILTER;
    }
  });
  return [
    filter,
    (f) => {
      sessionStorage.setItem(FILTER_KEY, JSON.stringify(f));
      setFilter(f);
    },
  ];
}

export function LogFilterBar({ all, value, onChange }: { all: LogEntry[]; value: LogFilter; onChange(f: LogFilter): void }) {
  const set = (patch: Partial<LogFilter>) => onChange({ ...value, ...patch });
  const select = (key: LogField, label: string, everything: string, always = false) => {
    // El número dice cuántos registros quedarían con los demás filtros puestos.
    const counts = new Map(countBy(filterLog(all, { ...value, [key]: "" }), all, key));
    const list = countBy(all, all, key).map(([name]) => name);
    if (value[key] && !list.includes(value[key])) list.push(value[key]);
    list.sort((a, b) => (key === "sprint" ? b.localeCompare(a, "es", { numeric: true }) : a.localeCompare(b, "es")));
    if (!always && list.length < 2 && !value[key]) return null;
    return (
      <select className={value[key] ? "on" : undefined} value={value[key]} aria-label={label} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="">{everything}</option>
        {list.map((o) => (
          <option key={o} value={o}>
            {(key === "sprint" ? "Sprint " + o : o) + " (" + (counts.get(o) ?? 0) + ")"}
          </option>
        ))}
      </select>
    );
  };
  return (
    <div className="toolbar">
      <input type="search" className={value.text ? "on" : undefined} value={value.text} onChange={(e) => set({ text: e.target.value })} placeholder="Ticket o texto" aria-label="Buscar en la bitácora" />
      {select("sprint", "Sprint", "Todos los sprints", true)}
      {select("estado", "Estado", "Todos los estados", true)}
      {select("area", "Área", "Todas las áreas")}
      {select("responsable", "Responsable", "Todos los responsables")}
      <span className="dates">
        <label>
          Desde <input type="date" className={value.from ? "on" : undefined} value={value.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label>
          Hasta <input type="date" className={value.to ? "on" : undefined} value={value.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
      </span>
      {value.from && value.to && value.from > value.to && <span className="meta">“Desde” es posterior a “Hasta”: cambia una de las dos.</span>}
    </div>
  );
}

/** Dice con claridad qué se está viendo: cuántos registros de cuántos y por qué filtros. */
export function LogResult({ list, all, value, onChange }: { list: LogEntry[]; all: LogEntry[]; value: LogFilter; onChange(f: LogFilter): void }) {
  const tickets = new Set(list.map((e) => e.ticketId)).size;
  const names: Record<keyof LogFilter, string> = { text: "“" + value.text + "”", sprint: "Sprint " + value.sprint, estado: value.estado, area: value.area, responsable: value.responsable, from: "Desde " + logDate(value.from), to: "Hasta " + logDate(value.to) };
  const active = (Object.keys(NO_FILTER) as (keyof LogFilter)[]).filter((k) => value[k]);
  const count = list.length + (active.length ? " de " + all.length : "") + (all.length === 1 ? " registro" : " registros");
  return (
    <div key={JSON.stringify(value)} className={"log-result" + (active.length ? " on" : "")} role="status">
      <span>
        <strong>{active.length ? "Mostrando " + count : count}</strong>
        <span className="meta">{" · " + tickets + (tickets === 1 ? " ticket" : " tickets")}</span>
      </span>
      {active.map((k) => (
        <button key={k} type="button" className="log-chip" aria-label={"Quitar filtro: " + names[k]} title="Quitar este filtro" onClick={() => onChange({ ...value, [k]: "" })}>
          {names[k]} <X />
        </button>
      ))}
      {active.length > 0 && (
        <Button kind="ghost" onClick={() => onChange(NO_FILTER)}>
          Quitar filtros
        </Button>
      )}
    </div>
  );
}

/** En qué día de gestión iba el ticket en cada registro. No se guarda en la bitácora: sale del historial de Zendesk. */
function useLogDays() {
  const ready = useApi<boolean>("/api/bitacora/gestion", "bitacora", "tickets");
  const managed = useApi<Managed>("/api/gestion", "gestion").data;
  const note = ready.error
    ? "No se pudieron traer de Zendesk los días en gestión. Tus registros están completos."
    : ready.data === false
      ? "Para ver los días en gestión, conecta Zendesk con una cuenta de agente."
      : "Días en gestión: cuántos días hábiles llevaba el ticket en tu grupo el día de ese registro, según Zendesk. Con “—”, ese día aún no había llegado a tu grupo o su historial no se ha leído.";
  return {
    note,
    of(e: LogEntry): ReactNode {
      const days = loggedDays(e, managed);
      return days === null ? "—" : <DaysCount days={days} title={"Días hábiles en tu grupo hasta el " + logDate(e.fechaGestion)} />;
    },
  };
}

function LogDetail({ entry: e, all, days, onOpen, onEdit, onDrop, onClose }: { entry: LogEntry; all: LogEntry[]; days: ReactNode; onOpen(e: LogEntry): void; onEdit(): void; onDrop(): void; onClose(): void }) {
  const history = all.filter((x) => x.ticketId === e.ticketId).sort(byRecent);
  const facts: [string, ReactNode][] = [
    ["Gestión", logDate(e.fechaGestion)],
    ["Inicio", logDate(e.fechaInicio)],
    ["Fin", logDate(e.fechaFin)],
    ["Sprint", e.sprint || "—"],
    ["Área", e.area || "—"],
    ["Responsable", e.responsable || "—"],
    ["Días en gestión", days],
  ];
  return (
    <Dialog
      title={"Ticket " + e.ticketId}
      onClose={onClose}
      wide
      header={
        <h2 className="log-title">
          Ticket #{e.ticketId} <LogPill estado={e.estado} />
        </h2>
      }
    >
      <div className="dialog-body">
        <dl className="log-facts">
          {facts.map(([label, text]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <section>
          <h3>Requerimiento</h3>
          <p className="log-full">{e.requerimiento || "Sin texto."}</p>
        </section>
        <section>
          <h3>Observación</h3>
          <p className="log-full">{e.observacion || "Sin observación."}</p>
        </section>
        {history.length > 1 && (
          <section>
            <h3>Historial del ticket ({history.length})</h3>
            <ol className="log-history">
              {history.map((h) => (
                <li key={h.id}>
                  <button type="button" aria-current={h.id === e.id || undefined} onClick={() => onOpen(h)}>
                    <span className="num">{logDate(h.fechaGestion)}</span>
                    <LogPill estado={h.estado} />
                    <span className="clamp one">{h.observacion || "Sin observación"}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
      <footer className="dialog-foot">
        <Button kind="ghost" icon={<Trash2 />} onClick={onDrop}>
          Borrar
        </Button>
        <Button icon={<TicketIcon />} onClick={() => go("tickets", e.ticketId)}>
          Abrir ticket
        </Button>
        <Button kind="primary" icon={<Pencil />} onClick={onEdit}>
          Editar
        </Button>
      </footer>
    </Dialog>
  );
}

export function LogTable({ list, all }: { list: LogEntry[]; all: LogEntry[] }) {
  const days = useLogDays();
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<LogEntry | null>(null);
  const [edit, setEdit] = useState<{ value: LogInput; id: number } | null>(null);
  const [drop, setDrop] = useState<LogEntry | null>(null);
  return (
    <>
      {!list.length ? (
        <p className="meta">Ningún registro coincide con los filtros.</p>
      ) : (
        <div className="table-wrap">
          <table className="table log-table">
            <thead>
              <tr>
                <th>Gestión</th>
                <th>Ticket</th>
                <th>Requerimiento</th>
                <th>Observación</th>
                <th>Estado</th>
                <th title="Días hábiles que llevaba en tu grupo el día del registro">Días en gestión</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, limit).map((e) => (
                <tr key={e.id} onClick={() => setOpen(e)}>
                  <td className="num">
                    {logDate(e.fechaGestion)}
                    {e.sprint && <span className="meta log-sub">Sprint {e.sprint}</span>}
                  </td>
                  <td>
                    <button type="button" className="link" aria-label={"Ver el registro del ticket " + e.ticketId + " del " + logDate(e.fechaGestion)}>
                      #{e.ticketId}
                    </button>
                  </td>
                  <td>
                    <span className="clamp">{e.requerimiento || "—"}</span>
                  </td>
                  <td>
                    <span className="clamp">{e.observacion || "—"}</span>
                  </td>
                  <td>
                    <LogPill estado={e.estado} />
                  </td>
                  <td className="num">{days.of(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > 0 && <p className="meta">{days.note}</p>}
      {list.length > 0 && list.length <= limit && list.length < all.length && <p className="meta log-end">No hay más registros con estos filtros.</p>}
      {list.length > limit && (
        <div className="row">
          <Button onClick={() => setLimit(limit + PAGE)}>Ver {Math.min(PAGE, list.length - limit)} más</Button>
          <span className="meta">
            {limit} de {list.length}
          </span>
        </div>
      )}
      {open && (
        <LogDetail
          entry={open}
          all={all}
          days={days.of(open)}
          onOpen={setOpen}
          onClose={() => setOpen(null)}
          onEdit={() => {
            const { id, ...value } = open;
            setOpen(null);
            setEdit({ value, id });
          }}
          onDrop={() => {
            setDrop(open);
            setOpen(null);
          }}
        />
      )}
      {edit && <LogForm {...edit} onClose={() => setEdit(null)} />}
      {drop && (
        <Dialog title="¿Borrar este registro?" onClose={() => setDrop(null)}>
          <div className="dialog-body">
            <p>
              Ticket #{drop.ticketId}, {logDate(drop.fechaGestion)}: {drop.estado}. No se puede recuperar.
            </p>
          </div>
          <footer className="dialog-foot">
            <Button onClick={() => setDrop(null)}>Cancelar</Button>
            <ActionButton
              kind="danger"
              action={async () => {
                await api("DELETE", "/api/bitacora/" + drop.id);
                setDrop(null);
              }}
            >
              Borrar
            </ActionButton>
          </footer>
        </Dialog>
      )}
    </>
  );
}
