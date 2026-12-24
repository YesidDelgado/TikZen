import { Bookmark, Columns3, ExternalLink, Eye, Rows3, Search, Undo2, User, Users } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { isOpen, solvedOn } from "../../../shared/metrics.ts";
import { PRIORITY_LABEL, STATUS_ORDER, type AppState, type Managed, type Priority, type Ticket, type TicketScope } from "../../../shared/types.ts";
import { BOUNCES, comebacks, daysOn, managedDays, returnedOn } from "../../../shared/workdays.ts";
import { api, useApi } from "../api.ts";
import { ago, full } from "../format.ts";
import { go } from "../nav.ts";
import { ActionButton, Banner, Button, Empty, errText, Loading, PriorityTag, Segmented, StatusPill } from "../ui.tsx";
import { TicketPanel } from "./TicketPanel.tsx";

/** Aquí solo interesan los resueltos recientes; el resto del historial es para el tablero. */
const SOLVED_DAYS = 14;

export function Deadline({ ticket: t }: { ticket: Ticket }) {
  const at = [t.slaAt, t.dueAt].filter((x) => x !== null).sort()[0];
  if (!at || t.status === "solved" || t.status === "closed") return null;
  const late = Date.parse(at) <= Date.now();
  const near = !late && Date.parse(at) - Date.now() < 4 * 3_600_000;
  return (
    <span className={"deadline" + (late ? " late" : near ? " near" : "")} title={full(at)}>
      {late ? "Venció " : "Vence "}
      {ago(at)}
    </span>
  );
}

export const DaysCount = ({ days, title, label = false, long = false }: { days: number; title: string; label?: boolean; /** Llegó a los días desde los que se avisa. */ long?: boolean }) => (
  <span className={"managed" + (long ? " long" : "")} title={title}>
    {days} {days === 1 ? "día" : "días"}
    {label && " en gestión"}
  </span>
);

/** Días hábiles desde que el ticket llegó al grupo. No muestra nada si no está en un grupo de la persona. */
export function ManagedDays({ ticket: t, all, label }: { ticket: Ticket; all: Managed | undefined; label?: boolean }) {
  const limit = useApi<AppState>("/api/estado", "estado", "avisos", "propuestas").data?.settings.managedDays;
  const days = managedDays(t, all);
  return days === null ? null : <DaysCount days={days} long={Boolean(limit) && days >= limit! && isOpen(t)} title={"Días hábiles en " + (t.group ?? "tu grupo") + ". Llegó el " + full(all![t.id]!.at(-1)!.from)} label={label} />;
}

/** Marca pequeña de los que han vuelto varias veces. */
function Bounces({ stays }: { stays: Managed[number] | undefined }) {
  const n = comebacks(stays);
  return n < BOUNCES ? null : (
    <span className="bounces" title={"Ha vuelto " + n + " veces a tu grupo"}>
      <Undo2 aria-label="Volvió" /> {n}
    </span>
  );
}

/** Quién tiene el ticket. */
const holder = (t: Ticket) => (t.assigneeId === null ? "Sin asignar" : (t.assignee ?? "Otra persona"));
type View = "mios" | "grupos" | "vista" | "siguiendo";
const VIEW_TEXT: Record<View, string> = { mios: "Asignados a ti", grupos: "De tus grupos, los tenga quien los tenga", vista: "De la vista elegida en Ajustes", siguiendo: "Los que marcaste con Seguir" };

function Card({ t, who, managed }: { t: Ticket; who: boolean; managed: Managed | undefined }) {
  return (
    <button type="button" className="ticket" onClick={() => go("tickets", t.id)}>
      <span className="ticket-top">
        <span className="meta">#{t.id}</span>
        <PriorityTag priority={t.priority} />
      </span>
      <span className="ticket-subject">{t.subject}</span>
      <span className="meta">
        {t.requester} · {ago(t.updatedAt)}
      </span>
      {who && <span className={"holder" + (t.assigneeId === null ? " none" : "")}>{holder(t)}</span>}
      <span className="row days-line">
        <ManagedDays ticket={t} all={managed} label />
        <Bounces stays={managed?.[t.id]} />
      </span>
      <Deadline ticket={t} />
    </button>
  );
}

/** Con `day`, los días en gestión son los que el ticket llevaba ese día. */
export function Table({ list, who = false, day = "" }: { list: Ticket[]; who?: boolean; day?: string }) {
  const managed = useApi<Managed>("/api/gestion", "gestion").data;
  const returned = (t: Ticket) => Boolean(day) && returnedOn(managed?.[t.id] ?? [], day);
  const daysCell = (t: Ticket) => {
    if (!day) return managedDays(t, managed) === null ? "—" : <ManagedDays ticket={t} all={managed} />;
    const days = daysOn(managed?.[t.id], day, returned(t));
    return days === null ? "—" : <DaysCount days={days} title="Días hábiles que llevaba ese día" />;
  };
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Ticket</th>
            <th>Asunto</th>
            <th>Solicitante</th>
            {who && <th>Responsable</th>}
            <th>Estado</th>
            <th>Prioridad</th>
            <th title="Días hábiles desde la última vez que llegó a tu grupo">Días en gestión</th>
            <th>Vence</th>
            <th>Actualizado</th>
          </tr>
        </thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.id} onClick={() => go("tickets", t.id)}>
              <td className="num">#{t.id}</td>
              <td>
                <button type="button" className="link strong" onClick={() => go("tickets", t.id)}>
                  {t.subject}
                </button>
              </td>
              <td>{t.requester}</td>
              {who && <td>{holder(t)}</td>}
              <td>
                <StatusPill ticket={t} />{" "}
                {returned(t) && (
                  <span className="pill st-new" title={"Ese día salió de tu grupo" + (t.group ? ". Hoy está en " + t.group : "")}>
                    Devuelto
                  </span>
                )}
              </td>
              <td>{t.priority ? PRIORITY_LABEL[t.priority] : "—"}</td>
              <td className="num">
                {daysCell(t)} <Bounces stays={managed?.[t.id]} />
              </td>
              <td>
                <Deadline ticket={t} />
              </td>
              <td title={full(t.updatedAt)}>{ago(t.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Tickets({ state, openId }: { state: AppState; openId: number | null }) {
  const own = state.settings.scope;
  const me = state.zendesk.user?.id;
  const agent = Boolean(state.zendesk.user) && state.zendesk.user?.role !== "end-user";
  const views: View[] = own === "vista" ? ["mios", "grupos", "siguiendo", "vista"] : ["mios", "grupos", "siguiendo"];
  const [picked, setPicked] = useState(() => localStorage.getItem("docum.tickets") as View | null);
  const view: View = agent && picked && views.includes(picked) ? picked : own;
  // Lo que ya se sigue sale de la copia local; lo demás se pide a Zendesk al abrir la pestaña.
  const local = view === own || (view === "mios" && own === "grupos");
  const followed = useApi<Ticket[]>(local ? "/api/tickets" : null, "tickets");
  const other = useApi<TicketScope>(local ? null : view === "siguiendo" ? "/api/tickets/siguiendo/lista" : "/api/tickets/alcance?ver=" + view, "tickets");
  const marked = useApi<number[]>(agent ? "/api/tickets/siguiendo" : null, "tickets");
  const managed = useApi<Managed>("/api/gestion", "gestion").data;
  // En estas dos hay tickets de varias personas y grupos.
  const mixed = view === "grupos" || view === "siguiendo";
  const missing = (view === "siguiendo" && other.data?.missing) || [];
  const error = local ? followed.error : other.error;
  const data = useMemo(() => (!local ? other.data?.list : view === "mios" && agent ? followed.data?.filter((t) => t.assigneeId === me) : followed.data), [local, view, agent, me, followed.data, other.data]);
  const [person, setPerson] = useState("");
  const [group, setGroup] = useState("");
  const [mode, setMode] = useState<"tablero" | "lista">(localStorage.getItem("docum.vista") === "lista" ? "lista" : "tablero");
  const [text, setText] = useState("");
  const [priority, setPriority] = useState<Priority | "">("");
  const [remote, setRemote] = useState<{ q: string; list: Ticket[] | null; error: string | null } | null>(null);
  const shown = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return (data ?? []).filter((t) => {
      if (view !== "siguiendo" && !isOpen(t) && Date.now() - solvedOn(t)! > SOLVED_DAYS * 86_400_000) return false;
      const hay = ["#" + t.id, t.subject, t.requester, t.statusLabel, t.group, t.organization, ...t.tags].join(" ").toLowerCase();
      return (!priority || t.priority === priority) && (!mixed || ((!person || holder(t) === person) && (!group || t.group === group))) && words.every((w) => hay.includes(w));
    });
  }, [data, text, priority, view, mixed, person, group]);
  const options = (list: (string | null)[]) => [...new Set(list.filter((x) => x !== null))].sort((a, b) => Number(b === "Sin asignar") - Number(a === "Sin asignar") || a.localeCompare(b, "es"));
  const people = mixed ? options([...(data ?? []).map(holder), person || null]) : [];
  const groups = mixed ? options([...(data ?? []).map((t) => t.group), group || null]) : [];
  // Una columna por cada estado de la cuenta que tenga tickets.
  const rank = new Map(state.zendesk.statuses.map((s, i) => [s.label, i]));
  const columns = [...new Map(shown.map((t) => [t.statusLabel, t.status]))].sort(([a, x], [b, y]) => STATUS_ORDER.indexOf(x) - STATUS_ORDER.indexOf(y) || (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
  const q = text.trim();
  const searchAll = () => {
    if (q.length < 2) return;
    if (/^#?\d{3,}$/.test(q)) return go("tickets", Number(q.replace("#", "")));
    setRemote({ q, list: null, error: null });
    api<Ticket[]>("GET", "/api/tickets/buscar?q=" + encodeURIComponent(q)).then(
      (list) => setRemote({ q, list, error: null }),
      (e: unknown) => setRemote({ q, list: [], error: errText(e) }),
    );
  };

  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Tickets</h1>
          <p className="sub">
            {VIEW_TEXT[view]}
            {data && !remote && " · " + shown.length + (shown.length === 1 ? " ticket" : " tickets")}
          </p>
        </div>
        <a className="btn btn-plain" href={state.zendesk.baseUrl + "/agent"} target="_blank" rel="noreferrer">
          <ExternalLink /> <span>Abrir Zendesk</span>
        </a>
      </header>
      {agent && (
        <Segmented
          label="Qué tickets ver"
          value={view}
          onChange={(v: View) => {
            setPicked(v);
            setPerson("");
            setGroup("");
            setRemote(null);
            localStorage.setItem("docum.tickets", v);
          }}
          options={views.map((v): [View, ReactNode] => [v, { mios: <><User /> Asignados a mí</>, grupos: <><Users /> De mis grupos</>, siguiendo: <><Bookmark /> Siguiendo{marked.data?.length ? " (" + marked.data.length + ")" : ""}</>, vista: <><Eye /> De mi vista</> }[v]])}
        />
      )}
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          searchAll();
        }}
      >
        <label className="search">
          <Search aria-hidden />
          <input
            type="search"
            value={text}
            placeholder="Filtra aquí, o Enter para buscar en todo Zendesk"
            aria-label="Buscar tickets"
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setRemote(null);
            }}
          />
        </label>
        <select value={priority} onChange={(e) => setPriority(e.target.value as Priority | "")} aria-label="Prioridad">
          <option value="">Toda prioridad</option>
          {(["urgent", "high", "normal", "low"] as const).map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        {people.length > 1 && (
          <select value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Responsable">
            <option value="">Todo responsable</option>
            {people.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        )}
        {groups.length > 1 && (
          <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Grupo">
            <option value="">{view === "grupos" ? "Todos mis grupos" : "Todo grupo"}</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        )}
        <Segmented
          label="Forma de ver"
          value={mode}
          onChange={(v) => {
            setMode(v);
            localStorage.setItem("docum.vista", v);
          }}
          options={[
            ["tablero", <><Columns3 /> Columnas</>],
            ["lista", <><Rows3 /> Lista</>],
          ]}
        />
      </form>
      {remote && (
        <section className="card">
          <div className="card-head">
            <h2>En todo Zendesk: “{remote.q}”</h2>
            <Button kind="ghost" onClick={() => setRemote(null)}>
              Cerrar búsqueda
            </Button>
          </div>
          {remote.error ? <Banner tone="bad">{remote.error}</Banner> : !remote.list ? <Loading label="Buscando" /> : remote.list.length ? <Table list={remote.list} who /> : <Empty title="Sin resultados">Prueba con otras palabras.</Empty>}
        </section>
      )}
      {error && <Banner tone="bad">{error}</Banner>}
      {!local && other.data?.truncated && !remote && <Banner tone="warn">Tus grupos tienen más de 1.000 tickets activos: Zendesk solo entrega los más recientes. Usa la búsqueda para encontrar los demás.</Banner>}
      {!remote && missing.length > 0 && (
        <Banner
          tone="warn"
          action={
            <ActionButton
              action={async () => {
                for (const id of missing) await api("PUT", "/api/tickets/" + id + "/seguir", { seguir: false });
              }}
            >
              Dejar de seguirlos
            </ActionButton>
          }
        >
          Zendesk ya no muestra {missing.map((id) => "#" + id).join(", ")}: se borró o no tienes permiso para verlo.
        </Banner>
      )}
      {remote ? null : !data ? (
        !error && <Loading label={local ? "Cargando" : "Trayendo los tickets de Zendesk"} />
      ) : !local && other.data?.noGroups ? (
        <Empty title="No estás en ningún grupo">Zendesk no tiene grupos asociados a tu cuenta.</Empty>
      ) : view === "siguiendo" && !data.length ? (
        <Empty title="No sigues ningún ticket">Abre un ticket y pulsa Seguir para tenerlo aquí, sea de quien sea. No cambia nada en Zendesk.</Empty>
      ) : !data.length ? (
        <Empty title={state.zendesk.user ? "No hay tickets por seguir" : "Zendesk no está conectado"} action={!state.zendesk.user && <Button kind="primary" onClick={() => go("conexiones")}>Conectar Zendesk</Button>}>
          {state.zendesk.user ? "Si esperabas verlos, revisa en Ajustes qué tickets se siguen." : "Conéctalo para traer tus tickets."}
        </Empty>
      ) : !shown.length ? (
        <Empty title="Ningún ticket coincide">Pulsa Enter para buscar en todo Zendesk.</Empty>
      ) : mode === "lista" ? (
        <Table list={shown} who={view !== "mios"} />
      ) : (
        <div className="board">
          {columns.map(([label, status]) => {
            const list = shown.filter((t) => t.statusLabel === label);
            return (
              <section key={label} className="column" aria-label={label}>
                <header>
                  <span className={"dot st-dot-" + status} />
                  <h2>{label}</h2>
                  <span className="meta">{list.length}</span>
                </header>
                {list.map((t) => (
                  <Card key={t.id} t={t} who={view !== "mios"} managed={managed} />
                ))}
              </section>
            );
          })}
        </div>
      )}
      {openId && <TicketPanel key={openId} id={openId} state={state} onClose={() => go("tickets")} />}
    </>
  );
}
