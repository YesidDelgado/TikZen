import { ArrowRightLeft, BookPlus, Check, ChevronUp, ExternalLink, Eye, Lock, Paperclip, Sparkles } from "lucide-react";
import { useId, useRef, useState } from "react";
import { STATUS_LABEL, statusesFor, type AppState, type AssignAgent, type AssignGroup, type LogInput, type Proposal, type TicketChanges, type TicketDetail, type TicketStatus } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { ago, full, size, today } from "../format.ts";
import { askAssistant, go } from "../nav.ts";
import { LiveProposal, ProposalCard } from "../Proposal.tsx";
import { Banner, Button, Dialog, errText, Field, Loading, PriorityTag, Segmented, StatusPill, useToast } from "../ui.tsx";
import { LogForm } from "./LogForm.tsx";
import { Deadline } from "./Tickets.tsx";

type Shown = "todo" | "publicas" | "internas";
const ROLE = { yo: "Tú", agente: "Agente", solicitante: "Solicitante" };

export function TicketPanel({ id, state, onClose }: { id: number; state: AppState; onClose(): void }) {
  const { data: d, error, reload } = useApi<TicketDetail>("/api/tickets/" + id, "tickets");
  const { data: open } = useApi<Proposal[]>("/api/propuestas?ver=pendientes", "propuestas");
  const [review, setReview] = useState<number | null>(null);
  const [shown, setShown] = useState<Shown>(() => (localStorage.getItem("docum.notas") as Shown | null) ?? "todo");
  const [log, setLog] = useState<LogInput | null>(null);
  const waiting = (open ?? []).filter((p) => p.ticketId === id && p.id !== review);
  const t = d?.ticket;
  const comments = d?.comments ?? [];
  const publicCount = comments.filter((c) => c.public).length;
  const visible = comments.filter((c) => shown === "todo" || c.public === (shown === "publicas"));

  return (
    <Dialog
      side
      title={"Ticket " + id}
      onClose={onClose}
      header={
        <>
          <p className="meta">
            Ticket #{id}
            {t && " · creado " + ago(t.createdAt)}
          </p>
          <h2>{t?.subject ?? "Cargando…"}</h2>
        </>
      }
    >
      {error && !d && (
        <Banner tone="bad" action={<Button onClick={reload}>Reintentar</Button>}>
          {error}
        </Banner>
      )}
      {!d && !error && <Loading label="Leyendo de Zendesk" />}
      {d && t && (
        <>
          <div className="dialog-body">
            <div className="facts">
              <StatusPill ticket={t} />
              <PriorityTag priority={t.priority} />
              <Deadline ticket={t} />
              <span>
                <span className="meta">Solicitante</span> {t.requester}
              </span>
              <span>
                <span className="meta">Asignado</span> {t.assignee ?? "Nadie"}
              </span>
              {t.group && (
                <span>
                  <span className="meta">Grupo</span> {t.group}
                </span>
              )}
              {t.tags.map((x) => (
                <span key={x} className="tag">
                  {x}
                </span>
              ))}
            </div>
            <div className="row wrap">
              {t.status !== "closed" && state.zendesk.user?.role !== "end-user" && (
                <Button icon={<ArrowRightLeft />} onClick={() => document.getElementById("asignar-grupo")?.focus()}>
                  Asignar o devolver
                </Button>
              )}
              <Button icon={<Sparkles />} disabled={!state.ai} title={state.ai ? undefined : "Conecta una IA primero"} onClick={() => askAssistant("Revisa el ticket #" + id + ", explícame qué necesita y propón una respuesta.")}>
                Pedir una respuesta a la IA
              </Button>
              <Button
                icon={<BookPlus />}
                onClick={() =>
                  setLog({
                    ticketId: id,
                    sprint: state.settings.sprint,
                    area: state.settings.area,
                    responsable: state.zendesk.user?.name ?? "",
                    requerimiento: t.subject,
                    observacion: "",
                    estado: t.status === "solved" ? "RESUELTO – POR NOTIFICAR" : "EN CURSO",
                    fechaGestion: today(),
                    fechaInicio: new Date(t.createdAt).toLocaleDateString("sv-SE"),
                    fechaFin: t.status === "solved" ? today() : "",
                  })
                }
              >
                Registrar en bitácora
              </Button>
              <a className="btn btn-ghost" href={t.url} target="_blank" rel="noreferrer">
                <ExternalLink /> <span>Ver en Zendesk</span>
              </a>
            </div>
            {waiting.map((p) => (
              <ProposalCard key={p.id} proposal={p} onDone={reload} />
            ))}
            <div className="notes-head">
              <h3>Conversación</h3>
              <Segmented
                label="Qué notas ver"
                value={shown}
                onChange={(v) => {
                  setShown(v);
                  localStorage.setItem("docum.notas", v);
                }}
                options={[
                  ["todo", "Ver todo (" + comments.length + ")"],
                  ["publicas", <><Eye /> Públicas ({publicCount})</>],
                  ["internas", <><Lock /> Internas ({comments.length - publicCount})</>],
                ]}
              />
            </div>
            {d.truncated && <Banner>Se muestran los últimos {comments.length} comentarios. Los anteriores están en Zendesk.</Banner>}
            {!visible.length && <p className="meta">{shown === "publicas" ? "Este ticket no tiene respuestas públicas." : shown === "internas" ? "Este ticket no tiene notas internas." : "Este ticket no tiene comentarios."}</p>}
            <ol className="thread">
              {visible.map((c) => (
                <li key={c.id} className={"comment from-" + c.role + (c.public ? "" : " internal")}>
                  <header>
                    <strong>{c.author}</strong>
                    <span className="meta">
                      {ROLE[c.role]} · <time title={full(c.createdAt)}>{ago(c.createdAt)}</time>
                    </span>
                    <span className={"tag note-kind" + (c.public ? " is-public" : "")}>
                      {c.public ? <Eye /> : <Lock />} {c.public ? "Pública" : "Interna"}
                    </span>
                  </header>
                  <p>{c.body || "(sin texto)"}</p>
                  {c.attachments.length > 0 && (
                    <ul className="files">
                      {c.attachments.map((a, i) => (
                        <li key={i}>
                          <Paperclip /> {a.name} <span className="meta">{size(a.size)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </div>
          {t.status === "closed" ? <Banner>Este ticket está cerrado: Zendesk ya no permite cambiarlo.</Banner> : <Composer key={t.updatedAt} detail={d} state={state} onReview={setReview} />}
        </>
      )}
      {review && (
        <Dialog title="Revisa antes de aplicar" onClose={() => setReview(null)}>
          <div className="dialog-body">
            <LiveProposal
              id={review}
              onDone={(p) => {
                if (p.status === "aplicada" || p.status === "rechazada") {
                  setReview(null);
                  if (p.status === "aplicada") sessionStorage.removeItem("docum.borrador." + id);
                  reload();
                }
              }}
            />
            <p className="meta">
              Si cierras sin decidir, queda en{" "}
              <button type="button" className="link" onClick={() => go("aprobaciones")}>
                Aprobaciones
              </button>
              .
            </p>
          </div>
        </Dialog>
      )}
      {log && <LogForm value={log} onClose={() => setLog(null)} />}
    </Dialog>
  );
}

function Composer({ detail, state, onReview }: { detail: TicketDetail; state: AppState; onReview(id: number): void }) {
  const t = detail.ticket;
  const key = "docum.borrador." + t.id;
  const endUser = state.zendesk.user?.role === "end-user";
  const [body, setBody] = useState(sessionStorage.getItem(key) ?? "");
  const [isPublic, setPublic] = useState(true);
  const [mine, setMine] = useState(false);
  const [group, setGroup] = useState<number | null>(null);
  const [agent, setAgent] = useState<number | "nadie" | null>(null);
  const groups = useApi<AssignGroup[]>(endUser ? null : "/api/zendesk/grupos");
  const target = group ?? t.groupId;
  const agents = useApi<AssignAgent[]>(endUser || !target ? null : "/api/zendesk/grupos/" + target + "/agentes");
  const moving = target !== null && (group !== null || agent !== null);
  const changes: TicketChanges = {
    ...(body.trim() ? { comment: { body, public: isPublic } } : {}),
    ...(moving ? { assign: { groupId: target, userId: typeof agent === "number" ? agent : null } } : mine ? { assignToMe: true } : {}),
  };
  return (
    <section className={"composer" + (isPublic ? "" : " internal")} aria-label="Responder">
      {!endUser && (
        <Segmented
          label="Tipo de comentario"
          value={isPublic ? "publica" : "interna"}
          onChange={(v) => setPublic(v === "publica")}
          options={[
            ["publica", "Respuesta pública"],
            ["interna", "Nota interna"],
          ]}
        />
      )}
      <textarea
        rows={4}
        value={body}
        aria-label={isPublic ? "Respuesta pública" : "Nota interna"}
        placeholder={isPublic ? "Escribe la respuesta para " + t.requester : "Escribe una nota que solo verá el equipo"}
        onChange={(e) => {
          setBody(e.target.value);
          sessionStorage.setItem(key, e.target.value);
        }}
      />
      {!endUser && (
        <>
          <div className="assign">
            <Field label="Asignar a grupo">
              <select
                id="asignar-grupo"
                value={group ?? ""}
                disabled={!groups.data}
                onChange={(e) => {
                  setGroup(Number(e.target.value) || null);
                  setAgent(null);
                }}
              >
                <option value="">{groups.data || groups.error ? (t.group ?? "Sin grupo") + " (igual)" : "Cargando…"}</option>
                {groups.data
                  ?.filter((g) => g.id !== t.groupId)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Agente">
              <select value={agent ?? ""} disabled={!agents.data} onChange={(e) => setAgent(e.target.value === "nadie" ? "nadie" : Number(e.target.value) || null)}>
                <option value="">{group !== null ? "Nadie: lo toma el grupo" : (t.assignee ?? (t.assigneeId === null ? "Nadie" : "Otra persona")) + " (igual)"}</option>
                {group === null && t.assigneeId !== null && <option value="nadie">Nadie: lo toma el grupo</option>}
                {agents.data
                  ?.filter((a) => group !== null || a.id !== t.assigneeId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.id === state.zendesk.user?.id && " (tú)"}
                    </option>
                  ))}
              </select>
            </Field>
          </div>
          {(groups.error ?? agents.error) && <Banner tone="warn">No se pudieron traer los grupos o agentes: {groups.error ?? agents.error}</Banner>}
        </>
      )}
      <div className="row wrap end">
        {!endUser && !moving && t.assigneeId !== state.zendesk.user?.id && (
          <label className="check">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Asignarme el ticket
          </label>
        )}
        <span className="grow" />
        <SendAs
          ticket={t}
          state={state}
          endUser={endUser}
          ready={Object.keys(changes).length > 0}
          send={async (patch) => {
            const p = await api<Proposal>("POST", "/api/propuestas", { ticketId: t.id, changes: { ...changes, ...patch } });
            onReview(p.id);
          }}
        />
      </div>
    </section>
  );
}

type Choice = { key: string; label: string; category: TicketStatus; current: boolean; patch: TicketChanges };

/** Como el botón "Enviar como" de Zendesk, pero antes de enviar muestra lo que va a cambiar y pide aprobarlo. */
function SendAs({ ticket: t, state, endUser, ready, send }: { ticket: TicketDetail["ticket"]; state: AppState; endUser: boolean; ready: boolean; send(patch: TicketChanges): Promise<unknown> }) {
  const menu = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const own = statusesFor(t, state.zendesk.statuses);
  const choices: Choice[] = own.length
    ? own.map((s) => ({ key: String(s.id), label: s.label, category: s.category, current: s.id === t.customStatusId, patch: s.id === t.customStatusId ? {} : { customStatusId: s.id } }))
    : (["open", "pending", "hold", "solved"] as const).map((s) => ({ key: s, label: STATUS_LABEL[s], category: s, current: s === t.status, patch: s === t.status ? {} : { status: s } }));
  const run = (patch: TicketChanges) => {
    menu.current?.hidePopover();
    setBusy(true);
    send(patch)
      .catch((e: unknown) => toast(errText(e), "error"))
      .finally(() => setBusy(false));
  };
  if (endUser)
    return (
      <Button kind="primary" busy={busy} disabled={!ready} onClick={() => run({})}>
        Revisar y enviar
      </Button>
    );
  return (
    <div className="send" ref={bar}>
      <Button kind="primary" busy={busy} disabled={!ready} title={ready ? "Primero verás un resumen para aprobar" : "Escribe un comentario, asigna el ticket o elige otro estado"} onClick={() => run({})}>
        Enviar como {t.statusLabel}
      </Button>
      <Button kind="primary" className="send-more" icon={<ChevronUp />} disabled={busy} aria-haspopup="menu" popoverTarget={id}>
        Otro estado
      </Button>
      <div
        id={id}
        ref={menu}
        popover="auto"
        role="menu"
        aria-label="Enviar como"
        className="send-menu"
        onBeforeToggle={(e) => {
          if (e.newState !== "open") return;
          const r = bar.current!.getBoundingClientRect();
          e.currentTarget.style.right = innerWidth - r.right + "px";
          e.currentTarget.style.bottom = innerHeight - r.top + 6 + "px";
          e.currentTarget.style.maxHeight = r.top - 20 + "px";
        }}
        onToggle={(e) => {
          if (e.newState === "open") menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
        }}
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
          items[(items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length]?.focus();
        }}
      >
        <p className="meta">Enviar como</p>
        {choices.map((c) => (
          <button key={c.key} type="button" role="menuitem" disabled={c.current && !ready} onClick={() => run(c.patch)}>
            <span className={"dot st-dot-" + c.category} />
            <span className="grow">{c.label}</span>
            {c.current && <Check aria-label="Estado actual" />}
          </button>
        ))}
      </div>
    </div>
  );
}
