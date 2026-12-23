import { Filter, RefreshCw, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { AGES, ageLabel, boardMetrics, deadlineOf, isOpen } from "../../../shared/metrics.ts";
import { PRIORITY_LABEL, STATUS_ORDER, type AppState, type LogEntry, type Priority, type Ticket } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { Bars, Trend } from "../charts.tsx";
import { ago, duration } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Empty, Loading, Segmented } from "../ui.tsx";
import { LogBoard } from "./LogBoard.tsx";
import { Table } from "./Tickets.tsx";

type Days = "7" | "14" | "30";
const NO_PRIORITY = "Sin prioridad";
const OTHERS = "Otros";
const TOP = 7;
const PAGE = 25;
const priorityOf = (t: Ticket) => (t.priority ? PRIORITY_LABEL[t.priority] : NO_PRIORITY);
const names = (list: (string | null)[]) => [...new Set(list.filter((x) => x !== null))].sort((a, b) => a.localeCompare(b, "es"));

export function Kpi({ label, value, note, tone, active, onClick }: { label: string; value: string | number; note: string; tone?: "bad" | "warn"; active?: boolean; onClick?(): void }) {
  const body = (
    <>
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
      <span className="meta">{note}</span>
    </>
  );
  const cls = "tile" + (tone ? " tile-" + tone : "") + (active ? " on" : "");
  return onClick ? (
    <button type="button" className={cls} aria-pressed={active} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls + " flat"}>{body}</div>
  );
}

type Source = "zendesk" | "bitacora";
const SOURCE_KEY = "docum.tablero";
/** Abre el tablero en la bitácora. */
export function openLogBoard() {
  localStorage.setItem(SOURCE_KEY, "bitacora");
  go("tablero");
}

/** Dos fuentes: los tickets de Zendesk y la bitácora. Si no se ha elegido, abre la que tenga datos. */
export function Board({ state }: { state: AppState }) {
  const { data: log, error } = useApi<LogEntry[]>("/api/bitacora", "bitacora");
  const [chosen, setChosen] = useState(() => localStorage.getItem(SOURCE_KEY) as Source | null);
  if (!log && !error) return <Loading />;
  const source: Source = chosen ?? (log?.length && !state.zendesk.user ? "bitacora" : "zendesk");
  const tabs = (
    <Segmented
      label="Fuente"
      value={source}
      onChange={(v) => {
        localStorage.setItem(SOURCE_KEY, v);
        setChosen(v);
      }}
      options={[
        ["zendesk", "Zendesk"],
        ["bitacora", "Bitácora"],
      ]}
    />
  );
  return source === "bitacora" ? <LogBoard all={log ?? []} tabs={tabs} /> : <ZendeskBoard state={state} tabs={tabs} />;
}

function ZendeskBoard({ state, tabs }: { state: AppState; tabs: ReactNode }) {
  const { data, error } = useApi<Ticket[]>("/api/tickets", "tickets");
  const [days, setDays] = useState<Days>("30");
  const [group, setGroup] = useState("");
  const [organization, setOrganization] = useState("");
  const [priority, setPriority] = useState<Priority | "">("");
  /** Lo elegido en un gráfico o indicador, como "estado:En curso". Filtra la tabla de abajo. */
  const [pick, setPick] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const all = data ?? [];
  const slice = useMemo(() => (data ?? []).filter((t) => (!group || t.group === group) && (!organization || t.organization === organization) && (!priority || t.priority === priority)), [data, group, organization, priority]);

  const now = Date.now();
  const n = Number(days);
  const m = useMemo(() => boardMetrics(slice, n), [slice, n]);
  const active = slice.filter(isOpen);
  const late = active.filter((t) => deadlineOf(t) <= now);
  const near = active.filter((t) => deadlineOf(t) > now && deadlineOf(t) - now <= state.settings.slaMinutes * 60_000);
  const stale = active.filter((t) => (t.status === "new" || t.status === "open") && now - Date.parse(t.updatedAt) > state.settings.staleDays * 86_400_000);

  const tally = (list: Ticket[], of: (t: Ticket) => string) => {
    const c = new Map<string, number>();
    for (const t of list) c.set(of(t), (c.get(of(t)) ?? 0) + 1);
    return c;
  };
  const statusRank = new Map(state.zendesk.statuses.map((s, i) => [s.label, i]));
  const categoryOf = new Map(active.map((t) => [t.statusLabel, STATUS_ORDER.indexOf(t.status)]));
  const byStatus = [...tally(active, (t) => t.statusLabel)].sort(([a], [b]) => categoryOf.get(a)! - categoryOf.get(b)! || (statusRank.get(a) ?? 0) - (statusRank.get(b) ?? 0));
  const ages = tally(active, (t) => ageLabel(t, now));
  const priorities = tally(active, priorityOf);
  const inPeriod = slice.filter((t) => new Date(t.createdAt).toLocaleDateString("sv-SE") >= m.series[0].day);
  const requesters = [...tally(inPeriod, (t) => t.requester)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"));
  const leaders = requesters.slice(0, TOP);
  const rest = requesters.slice(TOP).reduce((sum, [, count]) => sum + count, 0);

  const [kind, value] = pick ? [pick.slice(0, pick.indexOf(":")), pick.slice(pick.indexOf(":") + 1)] : ["", ""];
  const byDeadline = (a: Ticket, b: Ticket) => (deadlineOf(a) === deadlineOf(b) ? a.updatedAt.localeCompare(b.updatedAt) : deadlineOf(a) - deadlineOf(b));
  const views: Record<string, [title: string, list: Ticket[]]> = {
    estado: ["Activos en estado “" + value + "”", active.filter((t) => t.statusLabel === value)],
    antiguedad: ["Activos con antigüedad: " + value.toLowerCase(), active.filter((t) => ageLabel(t, now) === value)],
    prioridad: ["Activos con prioridad: " + value.toLowerCase(), active.filter((t) => priorityOf(t) === value)],
    solicitante: ["Creados en el período por " + (value === OTHERS ? "otras personas" : value), inPeriod.filter((t) => (value === OTHERS ? !leaders.some(([name]) => name === t.requester) : t.requester === value))],
    vencimiento: ["Vencidos o por vencer", [...late, ...near]],
    quietos: ["Sin movimiento", stale],
  };
  const [title, unsorted] = views[kind] ?? ["Tickets activos, primero lo que vence antes", active];
  const detail = [...unsorted].sort(byDeadline);
  const toggle = (next: string) => {
    setPick(pick === next ? null : next);
    setLimit(PAGE);
  };
  const compare = (a: number, b: number) => (a === b ? "Igual que" : Math.abs(a - b) + (a > b ? " más que" : " menos que")) + " los " + n + " días anteriores";
  const before = (v: number | null) => (v === null ? "Sin datos del período anterior" : "Antes: " + duration(v));
  const filtered = Boolean(group || organization || priority || pick);
  const select = (label: string, everything: string, v: string, set: (v: string) => void, options: [string, string][]) => (
    <select value={v} aria-label={label} onChange={(e) => set(e.target.value)}>
      <option value="">{everything}</option>
      {options.map(([k, text]) => (
        <option key={k} value={k}>
          {text}
        </option>
      ))}
    </select>
  );

  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Tablero</h1>
          <p className="sub">
            {{ mios: "Tickets asignados a ti", grupos: "Tickets de tus grupos", vista: "Tickets de la vista elegida" }[state.settings.scope]}
            {state.sync.lastOkAt && " · actualizado " + ago(state.sync.lastOkAt)}
          </p>
        </div>
        {tabs}
        {state.zendesk.user && (
          <ActionButton icon={<RefreshCw />} action={() => api("POST", "/api/sincronizar")}>
            Actualizar
          </ActionButton>
        )}
      </header>
      {error && <Banner tone="bad">{error}</Banner>}
      {!data ? (
        !error && <Loading />
      ) : !all.length ? (
        <Empty title={state.zendesk.user ? "Todavía no hay tickets" : "Zendesk no está conectado"} action={!state.zendesk.user && <Button kind="primary" onClick={() => go("conexiones")}>Conectar Zendesk</Button>}>
          {state.zendesk.user ? "El tablero se llena al traer tus tickets." : "Conéctalo para ver tus indicadores."}
        </Empty>
      ) : (
        <>
          <div className="toolbar">
            <Segmented
              label="Período"
              value={days}
              onChange={setDays}
              options={[
                ["7", "7 días"],
                ["14", "14 días"],
                ["30", "30 días"],
              ]}
            />
            {select("Grupo", "Todos los grupos", group, setGroup, names(all.map((t) => t.group)).map((g) => [g, g]))}
            {select("Organización", "Todas las organizaciones", organization, setOrganization, names(all.map((t) => t.organization)).map((o) => [o, o]))}
            {select("Prioridad", "Toda prioridad", priority, (v) => setPriority(v as Priority | ""), (["urgent", "high", "normal", "low"] as const).map((p) => [p, PRIORITY_LABEL[p]]))}
            {filtered && (
              <Button
                kind="ghost"
                icon={<X />}
                onClick={() => {
                  setGroup("");
                  setOrganization("");
                  setPriority("");
                  setPick(null);
                }}
              >
                Quitar filtros
              </Button>
            )}
          </div>
          <div className="tiles">
            <Kpi label="Activos ahora" value={active.length} note={active.length === 1 ? "ticket por resolver" : "tickets por resolver"} active={!pick} onClick={() => setPick(null)} />
            <Kpi label="Vencidos o por vencer" value={late.length + near.length} note={late.length + (late.length === 1 ? " vencido, " : " vencidos, ") + near.length + " por vencer"} tone={late.length ? "bad" : near.length ? "warn" : undefined} active={kind === "vencimiento"} onClick={() => toggle("vencimiento:")} />
            <Kpi label="Sin movimiento" value={stale.length} note={"más de " + state.settings.staleDays + " días"} tone={stale.length ? "warn" : undefined} active={kind === "quietos"} onClick={() => toggle("quietos:")} />
            <Kpi label="Creados" value={m.created} note={compare(m.created, m.createdBefore)} />
            <Kpi label="Resueltos" value={m.solved} note={compare(m.solved, m.solvedBefore)} />
            <Kpi label="Primera respuesta" value={duration(m.firstReply)} note={before(m.firstReplyBefore)} />
            <Kpi label="Tiempo de solución" value={duration(m.resolution)} note={before(m.resolutionBefore)} />
          </div>
          <div className="columns wide-left">
            <Trend series={m.series} created={m.created} solved={m.solved} />
            <Bars title="Activos por estado" rows={byStatus.map(([label, count]) => ({ label, count }))} selected={kind === "estado" ? value : null} onPick={(l) => toggle("estado:" + l)} />
          </div>
          <div className="thirds">
            <Bars title="Activos por antigüedad" rows={AGES.map(([label]) => ({ label, count: ages.get(label) ?? 0 }))} selected={kind === "antiguedad" ? value : null} onPick={(l) => toggle("antiguedad:" + l)} />
            <Bars title="Activos por prioridad" rows={[...["urgent", "high", "normal", "low"].map((p) => PRIORITY_LABEL[p as Priority]), ...(priorities.has(NO_PRIORITY) ? [NO_PRIORITY] : [])].map((label) => ({ label, count: priorities.get(label) ?? 0 }))} selected={kind === "prioridad" ? value : null} onPick={(l) => toggle("prioridad:" + l)} />
            <Bars title="Quién más solicita" note={"Creados en los últimos " + n + " días"} rows={[...leaders, ...(rest ? [[OTHERS, rest] as const] : [])].map(([label, count]) => ({ label, count }))} selected={kind === "solicitante" ? value : null} onPick={(l) => toggle("solicitante:" + l)} />
          </div>
          <section className="stack" aria-live="polite">
            <div className="card-head">
              <h2>
                {pick && <Filter />} {title} <span className="meta">({detail.length})</span>
              </h2>
              {pick && (
                <Button kind="ghost" icon={<X />} onClick={() => setPick(null)}>
                  Ver todos los activos
                </Button>
              )}
            </div>
            {detail.length ? <Table list={detail.slice(0, limit)} /> : <p className="meta">No hay tickets aquí.</p>}
            {detail.length > limit && (
              <div className="row">
                <Button onClick={() => setLimit(limit + PAGE)}>Ver {Math.min(PAGE, detail.length - limit)} más</Button>
              </div>
            )}
          </section>
          <p className="meta">Los tiempos son medianas en horas corridas. El tablero cuenta los tickets que sigues hoy: los que se reasignaron a otra persona no aparecen.</p>
        </>
      )}
    </>
  );
}
