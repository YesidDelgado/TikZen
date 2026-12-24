import { Filter, RefreshCw, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { AGES, ageLabel, boardMetrics, deadlineOf, isOpen } from "../../../shared/metrics.ts";
import { PRIORITY_LABEL, STATUS_ORDER, type AppState, type LogEntry, type Managed, type Priority, type Ticket } from "../../../shared/types.ts";
import { arrivedOn, BOUNCES, comebacks, managedDays, managedOn, returnedOn, solvedThatDay } from "../../../shared/workdays.ts";
import { api, useApi } from "../api.ts";
import { Bars, Trend } from "../charts.tsx";
import { ago, duration, today } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Empty, Loading, Segmented } from "../ui.tsx";
import { LogBoard } from "./LogBoard.tsx";
import { Table } from "./Tickets.tsx";

type Days = "7" | "14" | "30";
const NO_PRIORITY = "Sin prioridad";
const OTHERS = "Otros";
const TOP = 7;
const PAGE = 25;
/** Hasta dónde llegan los resueltos que se guardan. */
const MAX_DAYS_BACK = 59;
const LONG_DAY = new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" });
const dayOf = (at: string) => new Date(at).toLocaleDateString("sv-SE");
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
  const managed = useApi<Managed>("/api/gestion", "gestion").data;
  /** Un día en vez del período: qué tickets estaban en gestión y cuántos días llevaban. */
  const [typed, setTyped] = useState("");
  const firstDay = dayOf(new Date(Date.now() - MAX_DAYS_BACK * 86_400_000).toISOString());
  // Mientras se escribe una fecha a mano pasa por valores que aún no sirven.
  const day = typed >= firstDay && typed <= today() ? typed : "";
  /** Lo elegido en un gráfico o indicador, como "estado:En curso". Filtra la tabla de abajo. */
  const [pick, setPick] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const all = data ?? [];
  // Los devueltos ya no están entre los que se siguen, pero sí en la gestión del día en que salieron.
  const gone = useApi<Ticket[]>("/api/tickets/devueltos", "gestion", "tickets").data ?? [];
  const fits = (t: Ticket) => (!organization || t.organization === organization) && (!priority || t.priority === priority);
  const slice = useMemo(() => (data ?? []).filter((t) => (!group || t.group === group) && fits(t)), [data, group, organization, priority]);

  const now = Date.now();
  const n = Number(days);
  const m = useMemo(() => boardMetrics(slice, n), [slice, n]);
  const active = slice.filter(isOpen);
  const late = active.filter((t) => deadlineOf(t) <= now);
  const near = active.filter((t) => deadlineOf(t) > now && deadlineOf(t) - now <= state.settings.slaMinutes * 60_000);
  const stale = active.filter((t) => (t.status === "new" || t.status === "open") && now - Date.parse(t.updatedAt) > state.settings.staleDays * 86_400_000);

  const staysOf = (t: Ticket) => managed?.[t.id] ?? [];
  const longFrom = state.settings.managedDays;
  const long = longFrom ? active.filter((t) => (managedDays(t, managed) ?? 0) >= longFrom) : [];
  const bouncing = active.filter((t) => comebacks(managed?.[t.id]) >= BOUNCES);
  const here = new Set(all.map((t) => t.id));
  const groupNames = new Map([...gone, ...all].map((t) => [t.groupId, t.group]));
  /** Para el grupo vale dónde estuvo ese día, no dónde está hoy. */
  const inGroup = (t: Ticket) => !group || staysOf(t).some((s) => groupNames.get(s.groupId) === group && managedOn([s], day));
  const inDay = day ? [...all, ...gone.filter((t) => !here.has(t.id))].filter((t) => fits(t) && managedOn(staysOf(t), day) && inGroup(t)) : [];
  const arrived = inDay.filter((t) => arrivedOn(staysOf(t), day));
  const solvedThen = inDay.filter((t) => solvedThatDay(staysOf(t), day));
  const returnedThen = inDay.filter((t) => returnedOn(staysOf(t), day));
  const still = inDay.filter((t) => isOpen(t) && !staysOf(t).at(-1)?.to);
  const unread = day && managed ? slice.filter((t) => managed[t.id] === undefined).length : 0;
  // Sin un día elegido, los gráficos y la tabla parten de los activos de hoy.
  const base = day ? inDay : active;

  const tally = (list: Ticket[], of: (t: Ticket) => string) => {
    const c = new Map<string, number>();
    for (const t of list) c.set(of(t), (c.get(of(t)) ?? 0) + 1);
    return c;
  };
  const statusRank = new Map(state.zendesk.statuses.map((s, i) => [s.label, i]));
  const categoryOf = new Map(base.map((t) => [t.statusLabel, STATUS_ORDER.indexOf(t.status)]));
  const byStatus = [...tally(base, (t) => t.statusLabel)].sort(([a], [b]) => categoryOf.get(a)! - categoryOf.get(b)! || (statusRank.get(a) ?? 0) - (statusRank.get(b) ?? 0));
  const ages = tally(active, (t) => ageLabel(t, now));
  const priorities = tally(base, priorityOf);
  const inPeriod = slice.filter((t) => new Date(t.createdAt).toLocaleDateString("sv-SE") >= m.series[0].day);
  const asked = day ? inDay : inPeriod;
  const requesters = [...tally(asked, (t) => t.requester)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"));
  const leaders = requesters.slice(0, TOP);
  const rest = requesters.slice(TOP).reduce((sum, [, count]) => sum + count, 0);

  const [kind, value] = pick ? [pick.slice(0, pick.indexOf(":")), pick.slice(pick.indexOf(":") + 1)] : ["", ""];
  const byDeadline = (a: Ticket, b: Ticket) => (deadlineOf(a) === deadlineOf(b) ? a.updatedAt.localeCompare(b.updatedAt) : deadlineOf(a) - deadlineOf(b));
  const views: Record<string, [title: string, list: Ticket[]]> = {
    estado: [(day ? "Hoy en estado “" : "Activos en estado “") + value + "”", base.filter((t) => t.statusLabel === value)],
    antiguedad: ["Activos con antigüedad: " + value.toLowerCase(), active.filter((t) => ageLabel(t, now) === value)],
    prioridad: [(day ? "Con prioridad: " : "Activos con prioridad: ") + value.toLowerCase(), base.filter((t) => priorityOf(t) === value)],
    solicitante: [(day ? "Pedidos por " : "Creados en el período por ") + (value === OTHERS ? "otras personas" : value), asked.filter((t) => (value === OTHERS ? !leaders.some(([name]) => name === t.requester) : t.requester === value))],
    vencimiento: ["Vencidos o por vencer", [...late, ...near]],
    quietos: ["Sin movimiento", stale],
    largos: ["Con " + longFrom + (longFrom === 1 ? " día" : " días") + " en gestión o más", long],
    rebotan: ["Han vuelto a tu grupo " + BOUNCES + " veces o más", bouncing],
    llegaron: ["Llegaron ese día", arrived],
    resueltos: ["Resueltos ese día", solvedThen],
    devueltos: ["Devueltos ese día", returnedThen],
    siguen: ["Siguen en tu grupo sin resolver", still],
  };
  const [title, unsorted] = views[kind] ?? (day ? ["En gestión el " + LONG_DAY.format(new Date(day + "T12:00:00")), inDay] : ["Tickets activos, primero lo que vence antes", active]);
  const detail = [...unsorted].sort(byDeadline);
  const toggle = (next: string) => {
    setPick(pick === next ? null : next);
    setLimit(PAGE);
  };
  const pickDay = (next: string) => {
    setTyped(next);
    setPick(null);
    setLimit(PAGE);
  };
  const compare = (a: number, b: number) => (a === b ? "Igual que" : Math.abs(a - b) + (a > b ? " más que" : " menos que")) + " los " + n + " días anteriores";
  const before = (v: number | null) => (v === null ? "Sin datos del período anterior" : "Antes: " + duration(v));
  const filtered = Boolean(group || organization || priority || pick || day);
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
      ) : !all.length && !gone.length ? (
        <Empty title={state.zendesk.user ? "Todavía no hay tickets" : "Zendesk no está conectado"} action={!state.zendesk.user && <Button kind="primary" onClick={() => go("conexiones")}>Conectar Zendesk</Button>}>
          {state.zendesk.user ? "El tablero se llena al traer tus tickets." : "Conéctalo para ver tus indicadores."}
        </Empty>
      ) : (
        <>
          <div className="toolbar">
            <Segmented
              label="Período"
              value={day ? "" : days}
              onChange={(v) => {
                if (v) setDays(v);
                pickDay("");
              }}
              options={[
                ["7", "7 días"],
                ["14", "14 días"],
                ["30", "30 días"],
              ]}
            />
            <span className="dates">
              <label>
                Día <input type="date" className={day ? "on" : undefined} value={typed} min={firstDay} max={today()} onChange={(e) => pickDay(e.target.value)} />
              </label>
            </span>
            {select("Grupo", "Todos los grupos", group, setGroup, names(all.map((t) => t.group)).map((g) => [g, g]))}
            {select("Organización", "Todas las organizaciones", organization, setOrganization, names([...all, ...(day ? gone : [])].map((t) => t.organization)).map((o) => [o, o]))}
            {select("Prioridad", "Toda prioridad", priority, (v) => setPriority(v as Priority | ""), (["urgent", "high", "normal", "low"] as const).map((p) => [p, PRIORITY_LABEL[p]]))}
            {filtered && (
              <Button
                kind="ghost"
                icon={<X />}
                onClick={() => {
                  setGroup("");
                  setOrganization("");
                  setPriority("");
                  pickDay("");
                }}
              >
                Quitar filtros
              </Button>
            )}
          </div>
          {day ? (
            <>
              <div className="tiles">
                <Kpi label="En gestión ese día" value={inDay.length} note={inDay.length === 1 ? "ticket en tu grupo" : "tickets en tu grupo"} active={!pick} onClick={() => setPick(null)} />
                <Kpi label="Llegaron" value={arrived.length} note="ese día, nuevos o de vuelta" active={kind === "llegaron"} onClick={() => toggle("llegaron:")} />
                <Kpi label="Resueltos" value={solvedThen.length} note="ese día" active={kind === "resueltos"} onClick={() => toggle("resueltos:")} />
                <Kpi label="Devueltos" value={returnedThen.length} note="ese día, a otro grupo" active={kind === "devueltos"} onClick={() => toggle("devueltos:")} />
                <Kpi label="Siguen activos" value={still.length} note="hoy, en tu grupo" active={kind === "siguen"} onClick={() => toggle("siguen:")} />
              </div>
              {unread > 0 && <p className="meta">{unread === 1 ? "Falta leer el historial de 1 ticket" : "Falta leer el historial de " + unread + " tickets"}: aparecerán solos.</p>}
              <div className="thirds">
                <Bars title="Por estado actual" rows={byStatus.map(([label, count]) => ({ label, count }))} selected={kind === "estado" ? value : null} onPick={(l) => toggle("estado:" + l)} />
                <Bars title="Por prioridad" rows={[...["urgent", "high", "normal", "low"].map((p) => PRIORITY_LABEL[p as Priority]), ...(priorities.has(NO_PRIORITY) ? [NO_PRIORITY] : [])].map((label) => ({ label, count: priorities.get(label) ?? 0 }))} selected={kind === "prioridad" ? value : null} onPick={(l) => toggle("prioridad:" + l)} />
                <Bars title="Quién más solicita" note="Entre los de ese día" rows={[...leaders, ...(rest ? [[OTHERS, rest] as const] : [])].map(([label, count]) => ({ label, count }))} selected={kind === "solicitante" ? value : null} onPick={(l) => toggle("solicitante:" + l)} />
              </div>
            </>
          ) : (
            <>
              <div className="tiles">
                <Kpi label="Activos ahora" value={active.length} note={active.length === 1 ? "ticket por resolver" : "tickets por resolver"} active={!pick} onClick={() => setPick(null)} />
                <Kpi label="Vencidos o por vencer" value={late.length + near.length} note={late.length + (late.length === 1 ? " vencido, " : " vencidos, ") + near.length + " por vencer"} tone={late.length ? "bad" : near.length ? "warn" : undefined} active={kind === "vencimiento"} onClick={() => toggle("vencimiento:")} />
                <Kpi label="Sin movimiento" value={stale.length} note={"más de " + state.settings.staleDays + " días"} tone={stale.length ? "warn" : undefined} active={kind === "quietos"} onClick={() => toggle("quietos:")} />
                {longFrom > 0 && <Kpi label={"Con " + longFrom + (longFrom === 1 ? " día o más" : " días o más")} value={long.length} note="hábiles en gestión" tone={long.length ? "warn" : undefined} active={kind === "largos"} onClick={() => toggle("largos:")} />}
                <Kpi label="Rebotan" value={bouncing.length} note={"volvieron " + BOUNCES + " veces o más"} tone={bouncing.length ? "warn" : undefined} active={kind === "rebotan"} onClick={() => toggle("rebotan:")} />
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
            </>
          )}
          <section className="stack" aria-live="polite">
            <div className="card-head">
              <h2>
                {pick && <Filter />} {title} <span className="meta">({detail.length})</span>
              </h2>
              {pick && (
                <Button kind="ghost" icon={<X />} onClick={() => setPick(null)}>
                  {day ? "Ver todos los de ese día" : "Ver todos los activos"}
                </Button>
              )}
            </div>
            {detail.length ? <Table list={detail.slice(0, limit)} day={day} /> : <p className="meta">No hay tickets aquí.</p>}
            {detail.length > limit && (
              <div className="row">
                <Button onClick={() => setLimit(limit + PAGE)}>Ver {Math.min(PAGE, detail.length - limit)} más</Button>
              </div>
            )}
          </section>
          <p className="meta">Los días en gestión son hábiles, sin sábados, domingos ni festivos, desde la última vez que el ticket llegó a tu grupo. Los demás tiempos son medianas en horas corridas. {day && "Al elegir un día, los días en gestión son los que cada ticket llevaba ese día. "}{day ? "Los devueltos cuentan el día en que salieron de tu grupo, aunque ya los tenga otro. Los que pasaron a otra persona de tu mismo grupo no aparecen." : "El tablero cuenta los tickets que sigues hoy. Para ver los que devolviste, elige el día."}</p>
        </>
      )}
    </>
  );
}
