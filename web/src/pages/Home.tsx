import { ArrowRight, CalendarCheck, ChartColumn, Check, MessageSquareText } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AppState, Dashboard, Notice, Reminder } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { Bars } from "../charts.tsx";
import { openNotice } from "../App.tsx";
import { ago, full, shortTime } from "../format.ts";
import { askAssistant, go } from "../nav.ts";
import { ActionButton, Banner, Button, Empty, Loading, PriorityTag, StatusPill } from "../ui.tsx";
import { DayCloseDialog } from "./DayClose.tsx";
import { enableDesktopNotices, noticePermission } from "./Notices.tsx";

function Tile({ label, value, note, tone, onClick }: { label: string; value: number; note?: string; tone?: "bad" | "warn"; onClick(): void }) {
  return (
    <button type="button" className={"tile" + (tone && value ? " tile-" + tone : "")} onClick={onClick}>
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
      {note && <span className="meta">{note}</span>}
    </button>
  );
}

function Setup({ state }: { state: AppState }) {
  const [perm, setPerm] = useState(noticePermission());
  const steps: [boolean, string, string, ReactNode][] = [
    [
      Boolean(state.zendesk.user),
      "Conecta Zendesk",
      "Inicias sesión en una ventana y TikZen usa esa misma sesión.",
      <Button kind="primary" onClick={() => go("conexiones")}>
        Conectar
      </Button>,
    ],
    [Boolean(state.ai), "Elige tu IA", "Claude, ChatGPT, Gemini, DeepSeek, una local u otra. Puedes cambiarla cuando quieras.", <Button onClick={() => go("conexiones")}>Elegir</Button>],
    [perm !== "default", "Activa las notificaciones", "Para enterarte de tickets nuevos y vencimientos aunque estés en otra ventana.", <Button onClick={() => void enableDesktopNotices().then(setPerm)}>Activar</Button>],
  ];
  if (steps.every(([done]) => done)) return null;
  return (
    <section className="card setup">
      <h2>Primeros pasos</h2>
      <ol>
        {steps.map(([done, title, text, action]) => (
          <li key={title} className={done ? "done" : ""}>
            <span className="step">{done && <Check aria-label="Listo" />}</span>
            <div className="grow">
              <strong>{title}</strong>
              <p className="meta">{text}</p>
            </div>
            {!done && action}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Los que ya se avisaron van primero y se quedan hasta que la persona los da por atendidos. */
function Reminders() {
  const { data } = useApi<Reminder[]>("/api/recordatorios", "recordatorios", "tickets");
  if (!data?.length) return null;
  return (
    <section className="card">
      <h2>Recordatorios</h2>
      <ul className="rows">
        {[...data].sort((a, b) => Number(b.due) - Number(a.due)).map((r) => (
          <li key={r.ticketId} className="row">
            <button type="button" className="row-link" onClick={() => go("tickets", r.ticketId)}>
              {r.due && <span className="level level-aviso" />}
              <span className="grow">
                <span className="row-title">{r.note || r.subject || "Ticket #" + r.ticketId}</span>
                <span className="meta" title={full(r.at)}>
                  #{r.ticketId} · {r.due ? ago(r.at) : shortTime(r.at)}
                  {r.note && r.subject && " · " + r.subject}
                </span>
              </span>
            </button>
            {r.due && <ActionButton kind="ghost" icon={<Check />} aria-label={"Ya atendí el ticket " + r.ticketId} title="Ya lo atendí" action={() => api("DELETE", "/api/tickets/" + r.ticketId + "/recordatorio")} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Home({ state }: { state: AppState }) {
  const { data: d, error } = useApi<Dashboard>("/api/tablero", "tickets", "estado");
  const { data: notices } = useApi<Notice[]>("/api/avisos", "avisos");
  const [closing, setClosing] = useState(false);
  const agent = state.zendesk.state === "conectado" && state.zendesk.user?.role !== "end-user";
  const name = state.zendesk.user?.name.split(" ")[0];
  const recent = (notices ?? []).filter((n) => !n.read).slice(0, 6);
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>{name ? "Hola, " + name : "Te damos la bienvenida"}</h1>
          <p className="sub">{new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" }).format(new Date())}</p>
        </div>
        {state.zendesk.user && (
          <Button icon={<ChartColumn />} onClick={() => go("tablero")}>
            Ver tablero
          </Button>
        )}
        {agent && (
          <Button icon={<CalendarCheck />} onClick={() => setClosing(true)}>
            Cerrar el día
          </Button>
        )}
        {state.zendesk.user && state.ai && (
          <Button icon={<MessageSquareText />} onClick={() => askAssistant("¿Qué debería atender primero hoy y por qué?")}>
            Preguntar qué atender
          </Button>
        )}
      </header>
      <Setup state={state} />
      {error && <Banner tone="bad">{error}</Banner>}
      {!d ? (
        !error && <Loading />
      ) : state.zendesk.user ? (
        <>
          <div className="tiles">
            <Tile label="Activos" value={d.active} onClick={() => go("tickets")} />
            <Tile label="Vencidos o por vencer" value={d.slaBreached + d.slaAtRisk} note={d.slaBreached ? d.slaBreached + (d.slaBreached === 1 ? " ya venció" : " ya vencieron") : undefined} tone={d.slaBreached ? "bad" : "warn"} onClick={() => go("tickets")} />
            <Tile label="Sin movimiento" value={d.stale} note={"más de " + state.settings.staleDays + " días"} onClick={() => go("tickets")} />
            <Tile label="Por aprobar" value={state.counts.pendingProposals} tone="warn" onClick={() => go("aprobaciones")} />
            <Tile label="Resueltos" value={d.solved7d} note="últimos 7 días" onClick={() => go("tickets")} />
          </div>
          <div className="columns">
            <section className="card">
              <h2>Atiende primero</h2>
              {d.attention.length ? (
                <ul className="rows">
                  {d.attention.map(({ ticket: t, reasons }) => (
                    <li key={t.id}>
                      <button type="button" className="row-link" onClick={() => go("tickets", t.id)}>
                        <span className="grow">
                          <span className="row-title">{t.subject}</span>
                          <span className="meta">
                            #{t.id} · {t.requester} · {reasons.join(", ").toLowerCase()}
                          </span>
                        </span>
                        <PriorityTag priority={t.priority} />
                        <StatusPill ticket={t} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty title="Nada urgente">No hay tickets vencidos, urgentes ni sin atender.</Empty>
              )}
            </section>
            <div className="stack">
              <Reminders />
              <Bars title="Activos por estado" rows={d.byStatus.map((s) => ({ label: s.label, count: s.count }))} />
              <Bars title="Activos por antigüedad" rows={d.byAge} />
              <section className="card">
                <div className="card-head">
                  <h2>Avisos sin leer</h2>
                  <Button kind="ghost" icon={<ArrowRight />} aria-label="Ver todos los avisos" onClick={() => go("avisos")} />
                </div>
                {recent.length ? (
                  <ul className="rows">
                    {recent.map((n) => (
                      <li key={n.id}>
                        <button type="button" className="row-link" onClick={() => openNotice(n)}>
                          <span className={"level level-" + n.level} />
                          <span className="grow">
                            <span className="row-title">{n.title}</span>
                            <span className="meta">
                              {ago(n.createdAt)}
                              {n.body && " · " + n.body}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="meta">Estás al día.</p>
                )}
                {recent.length > 1 && (
                  <Button kind="ghost" onClick={() => void api("POST", "/api/avisos/leidos")}>
                    Marcar todos como leídos
                  </Button>
                )}
              </section>
            </div>
          </div>
        </>
      ) : null}
      {closing && <DayCloseDialog state={state} onClose={() => setClosing(false)} />}
    </>
  );
}
