import { Bookmark, BookmarkCheck, BookPlus, Check, ChevronUp, ExternalLink, Eye, Lightbulb, Lock, MessageCircle, Paperclip, ScrollText, Sparkles, Tags, Timer, Undo2 } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { similarCases } from "../../../shared/similar.ts";
import { STATUS_LABEL, statusesFor, type AppState, type AssignAgent, type AssignGroup, type LogEntry, type Managed, type Proposal, type Reminder, type Stay, type TicketChanges, type TicketDetail, type TicketEvent, type TicketFile, type TicketStatus } from "../../../shared/types.ts";
import { BOUNCES, comebacks } from "../../../shared/workdays.ts";
import { api, imageProblem, useApi } from "../api.ts";
import { ago, full, logDate, shortTime, size } from "../format.ts";
import { askAssistant, go } from "../nav.ts";
import { LiveProposal, ProposalCard } from "../Proposal.tsx";
import { ActionButton, Banner, Button, Dialog, errText, Field, Loading, PriorityTag, Segmented, StatusPill, useToast } from "../ui.tsx";
import { TicketLogForm } from "./LogForm.tsx";
import { RemindDialog } from "./Remind.tsx";
import { Deadline, ManagedDays } from "./Tickets.tsx";
import { Viewers } from "./Viewers.tsx";

type Shown = "todo" | "publicas" | "internas";
const ROLE = { yo: "Tú", agente: "Agente", solicitante: "Solicitante", bot: "Respuesta automática" };

/** Las imágenes se ven aquí mismo y se abren en grande; los demás archivos se abren en Zendesk. */
function File({ file: f }: { file: TicketFile }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [large, setLarge] = useState(false);
  const src = "/api/adjuntos/" + f.id + (tries ? "?intento=" + tries : "");
  if (f.image && problem === null)
    return (
      <li className="picture">
        <button type="button" title={"Ver " + f.name + " en grande"} onClick={() => setLarge(true)}>
          <img
            src={src}
            alt={f.name}
            loading="lazy"
            onError={() => {
              setProblem("");
              void imageProblem(src).then(setProblem);
            }}
          />
        </button>
        {large && (
          <Dialog title={f.name} onClose={() => setLarge(false)} full>
            <div className="dialog-body">
              <img className="picture-full" src={src} alt={f.name} />
            </div>
            {f.url && (
              <footer className="dialog-foot">
                <a className="btn btn-plain" href={f.url} target="_blank" rel="noreferrer">
                  <ExternalLink /> <span>Abrir en Zendesk</span>
                </a>
              </footer>
            )}
          </Dialog>
        )}
      </li>
    );
  const body = (
    <>
      <Paperclip /> {f.name} <span className="meta">{size(f.size)}</span>
    </>
  );
  return (
    <li className={f.image ? "picture failed" : undefined}>
      {f.url ? (
        <a href={f.url} target="_blank" rel="noreferrer" title={"Abrir " + f.name}>
          {body}
        </a>
      ) : (
        <span>{body}</span>
      )}
      {f.image && (
        <span className="meta">
          No se pudo mostrar aquí. {problem}{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              setProblem(null);
              setTries(tries + 1);
            }}
          >
            Reintentar
          </button>
        </span>
      )}
    </li>
  );
}

function EventLine({ event: e }: { event: TicketEvent }) {
  return (
    <li className="event">
      <span>
        <strong>{e.author}</strong> · <time title={full(e.at)}>{ago(e.at)}</time>
      </span>
      {e.changes.map((c, i) => (
        <span key={i}>
          {c.what}: {c.from !== null && <>{c.from} → </>}
          <b>{c.to}</b>
        </span>
      ))}
    </li>
  );
}

/** Pocas etiquetas se ven; muchas se guardan detrás de un botón para dejarle el espacio a la conversación. */
const FEW_TAGS = 2;
function TagList({ tags }: { tags: string[] }) {
  const [open, setOpen] = useState(false);
  const all = open || tags.length <= FEW_TAGS;
  return (
    <>
      {all &&
        tags.map((x) => (
          <span key={x} className="tag">
            {x}
          </span>
        ))}
      {tags.length > FEW_TAGS && (
        <button type="button" className="tag tag-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Tags /> {open ? "Ocultar etiquetas" : tags.length + " etiquetas"}
        </button>
      )}
    </>
  );
}

/** Cada vez que el ticket entró o salió del grupo, y quién lo movió. */
function Rounds({ stays, events }: { stays: Stay[]; events: TicketEvent[] }) {
  const lines = stays.flatMap((s, i) => {
    const before = stays[i - 1]?.end;
    const enter = before === "movido" ? [] : [{ at: s.from, text: !before ? "Llegó a tu grupo" : before === "resuelto" ? "Se volvió a abrir" : "Volvió a tu grupo" }];
    return s.to ? [...enter, { at: s.to, text: { resuelto: "Se resolvió", devuelto: "Se devolvió", movido: "Pasó a otro de tus grupos" }[s.end ?? "movido"] }] : enter;
  });
  return (
    <ul className="more-list">
      {lines.map(({ at, text }, i) => {
        const event = events.find((e) => e.at === at);
        const group = text === "Se devolvió" && event?.changes.find((c) => c.what === "Grupo")?.to;
        return (
          <li key={i}>
            <time className="meta">{full(at)}</time> {text}
            {group && " a " + group}
            {event && <span className="meta"> · {event.author}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Similar({ list }: { list: LogEntry[] }) {
  return (
    <ul className="more-list">
      {list.map((e) => (
        <li key={e.id}>
          <button type="button" className="link" onClick={() => go("tickets", e.ticketId)}>
            #{e.ticketId}
          </button>{" "}
          <b>{e.requerimiento}</b>{" "}
          <span className="meta">
            {logDate(e.fechaGestion)} · {e.estado}
          </span>
          <p>{e.observacion}</p>
        </li>
      ))}
    </ul>
  );
}

export function TicketPanel({ id, state, onClose }: { id: number; state: AppState; onClose(): void }) {
  const { data: d, error, reload } = useApi<TicketDetail>("/api/tickets/" + id, "tickets");
  const { data: open } = useApi<Proposal[]>("/api/propuestas?ver=pendientes", "propuestas");
  const agent = state.zendesk.user?.role !== "end-user";
  const events = useApi<TicketEvent[]>(agent ? "/api/tickets/" + id + "/eventos" : null, "tickets");
  const following = useApi<number[]>("/api/tickets/siguiendo", "tickets");
  const managed = useApi<Managed>("/api/gestion", "gestion").data;
  const followed = following.data?.includes(id) ?? false;
  const reminder = useApi<Reminder[]>("/api/recordatorios", "recordatorios", "tickets").data?.find((r) => r.ticketId === id);
  const log = useApi<LogEntry[]>("/api/bitacora", "bitacora").data;
  const [reminding, setReminding] = useState(false);
  /** Se abren aquí mismo al pulsarlos; cerrados no ocupan espacio. */
  const [more, setMore] = useState<"vueltas" | "parecidos" | null>(null);
  const [review, setReview] = useState<number | null>(null);
  const [shown, setShown] = useState<Shown>("todo");
  const [logging, setLogging] = useState(false);
  const waiting = (open ?? []).filter((p) => p.ticketId === id && p.id !== review);
  const t = d?.ticket;
  const subject = t?.subject;
  const similar = useMemo(() => (subject && log ? similarCases(subject, id, log) : []), [subject, id, log]);
  const stays = managed?.[id] ?? [];
  const returns = comebacks(stays);
  const comments = d?.comments ?? [];
  const chatCount = comments.filter((c) => c.chat).length;
  const publicCount = comments.filter((c) => c.public).length;
  const visible = comments.filter((c) => shown === "todo" || c.public === (shown === "publicas"));
  // "Ver todo" intercala los cambios del ticket con los comentarios, en orden, como Zendesk.
  const thread = [...visible.map((comment) => ({ at: comment.createdAt, comment, event: null })), ...(shown === "todo" ? (events.data ?? []) : []).map((event) => ({ at: event.at, comment: null, event }))].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <Dialog
      side
      title={"Ticket " + id}
      onClose={onClose}
      header={
        <>
          <div className="panel-top">
            <p className="meta">
              Ticket #{id}
              {t && " · creado " + ago(t.createdAt)}
              {t && (
                <>
                  {" · "}
                  <a href={t.url} target="_blank" rel="noreferrer">
                    Ver en Zendesk <ExternalLink />
                  </a>
                </>
              )}
            </p>
            {agent && <Viewers key={id} id={id} />}
          </div>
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
              <ManagedDays ticket={t} all={managed} label />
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
              <TagList tags={t.tags} />
              {reminder && (
                <button type="button" className="tag tag-more tag-hint" title={"Recordatorio: " + full(reminder.at) + (reminder.note ? " · " + reminder.note : "")} onClick={() => setReminding(true)}>
                  <Timer /> {reminder.due ? "Recordado " + ago(reminder.at) : shortTime(reminder.at)}
                </button>
              )}
              {returns >= BOUNCES && (
                <button type="button" className="tag tag-more tag-warn" aria-expanded={more === "vueltas"} title="Ver cuándo entró y salió de tu grupo" onClick={() => setMore(more === "vueltas" ? null : "vueltas")}>
                  <Undo2 /> Volvió {returns} veces
                </button>
              )}
              {similar.length > 0 && (
                <button type="button" className="tag tag-more tag-hint" aria-expanded={more === "parecidos"} title="Ver qué hiciste en casos parecidos de tu bitácora" onClick={() => setMore(more === "parecidos" ? null : "parecidos")}>
                  <Lightbulb /> {similar.length === 1 ? "1 caso parecido" : similar.length + " casos parecidos"}
                </button>
              )}
            </div>
            {more === "vueltas" && <Rounds stays={stays} events={events.data ?? []} />}
            {more === "parecidos" && <Similar list={similar} />}
            <div className="row wrap ticket-actions">
              <Button icon={<Sparkles />} disabled={!state.ai} title={state.ai ? undefined : "Conecta una IA primero"} onClick={() => askAssistant("Revisa el ticket #" + id + ", explícame qué necesita y propón una respuesta.")}>
                Pedir respuesta a la IA
              </Button>
              <Button icon={<ScrollText />} disabled={!state.ai} title={state.ai ? undefined : "Conecta una IA primero"} onClick={() => askAssistant("Resume el ticket #" + id + " en pocas líneas: qué pide, qué se ha hecho, en qué va y qué falta. Solo el resumen, sin proponer cambios.")}>
                Resumir ticket
              </Button>
              <Button
                icon={<BookPlus />}
                onClick={() => setLogging(true)}
              >
                Registrar en bitácora
              </Button>
              {agent && (
                <ActionButton
                  icon={followed ? <BookmarkCheck /> : <Bookmark />}
                  className={followed ? "followed" : ""}
                  disabled={!following.data}
                  title={followed ? "Quitarlo de Siguiendo" : "Tenerlo a mano en Tickets → Siguiendo. No cambia nada en Zendesk"}
                  action={() => api("PUT", "/api/tickets/" + id + "/seguir", { seguir: !followed })}
                >
                  {followed ? "Dejar de seguir" : "Seguir"}
                </ActionButton>
              )}
              <Button icon={<Timer />} className={reminder ? "followed" : ""} aria-label="Recordarme este ticket" title="Recordarme este ticket. No cambia nada en Zendesk" onClick={() => setReminding(true)} />
            </div>
            {waiting.map((p) => (
              <ProposalCard key={p.id} proposal={p} onDone={reload} />
            ))}
            <div className="notes-head">
              <h3>Conversación</h3>
              <Segmented
                label="Qué notas ver"
                value={shown}
                onChange={setShown}
                options={[
                  ["todo", "Ver todo (" + comments.length + ")"],
                  ["publicas", <><Eye /> Públicas ({publicCount})</>],
                  ["internas", <><Lock /> Internas ({comments.length - publicCount})</>],
                ]}
              />
            </div>
            {chatCount > 0 && (
              <p className="meta">
                {chatCount === 1 ? "Incluye 1 mensaje de chat" : "Incluye " + chatCount + " mensajes de chat"} y {comments.length - chatCount === 1 ? "1 comentario" : comments.length - chatCount + " comentarios"}.
              </p>
            )}
            {d.chatError && <Banner tone="warn">Zendesk no dejó leer los mensajes de chat de este ticket, así que podría faltar parte de la conversación. {d.chatError}</Banner>}
            {d.truncated && <Banner>Se muestran los últimos {comments.length} comentarios. Los anteriores están en Zendesk.</Banner>}
            {!visible.length && <p className="meta">{shown === "publicas" ? "Este ticket no tiene respuestas públicas." : shown === "internas" ? "Este ticket no tiene notas internas." : "Este ticket no tiene comentarios."}</p>}
            {shown === "todo" && events.error && <p className="meta">No se pudieron traer los cambios de estado, grupo y responsable.</p>}
            <ol className="thread">
              {thread.map(({ comment: c, event }) => event ? <EventLine key={"e" + event.id} event={event} /> : (
                <li key={c.chat ?? c.id} className={"comment from-" + c.role + (c.public ? "" : " internal")}>
                  <header>
                    <strong>{c.author}</strong>
                    <span className="meta">
                      {ROLE[c.role]} · <time title={full(c.createdAt)}>{ago(c.createdAt)}</time>
                    </span>
                    <span className={"tag note-kind" + (c.public ? " is-public" : "")}>
                      {c.chat ? <MessageCircle /> : c.public ? <Eye /> : <Lock />} {c.chat ? "Chat" : c.public ? "Pública" : "Interna"}
                    </span>
                  </header>
                  {(c.body || !c.attachments.length) && <p>{c.body || "(sin texto)"}</p>}
                  {c.attachments.length > 0 && (
                    <ul className="files">
                      {c.attachments.map((a) => (
                        <File key={a.id} file={a} />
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
      {reminding && <RemindDialog ticketId={id} current={reminder} onClose={() => setReminding(false)} />}
      {logging && <TicketLogForm ticketId={id} onClose={() => setLogging(false)} />}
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
      {isPublic && detail.comments.some((c) => c.chat) && <p className="meta">Este ticket llegó por chat. Lo que envíes aquí queda como comentario y podría no llegar al chat: para contestar ahí, usa Zendesk.</p>}
      <textarea
        rows={3}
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
