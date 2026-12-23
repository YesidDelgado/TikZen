import { ArrowUp, Check, CircleSlash, CircleX, LoaderCircle, Plus, ShieldQuestion, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, ChatEvent, ChatPart, ChatView, Conversation } from "../../../shared/types.ts";
import { api, chatStream, useApi } from "../api.ts";
import { ago } from "../format.ts";
import { go, takeDraft } from "../nav.ts";
import { LiveProposal } from "../Proposal.tsx";
import { Banner, Button, Empty, errText, Loading, Markdown, useToast } from "../ui.tsx";

const IDEAS = ["¿Qué debería atender primero hoy?", "Resume mis tickets pendientes de respuesta", "Busca casos parecidos ya resueltos sobre reportes que no descargan"];

type ToolPart = Extract<ChatPart, { type: "tool" }>;
function ToolLine({ part }: { part: ToolPart }) {
  const icon = { listo: <Check />, negado: <CircleSlash />, error: <CircleX />, permiso: <ShieldQuestion /> }[part.state];
  return (
    <div className={"tool tool-" + part.state}>
      {icon}
      <span className="grow">
        {part.label} {part.detail}
      </span>
      {part.note && <span className="meta">{part.note}</span>}
    </div>
  );
}

export function Assistant({ state, openId }: { state: AppState; openId: number | null }) {
  const { data: list } = useApi<Conversation[]>("/api/chat", "chat");
  const { data: saved, error } = useApi<ChatView>(openId ? "/api/chat/" + openId : null, "chat");
  const [live, setLive] = useState<{ id: number; view: ChatView | null; text: string; status: string | null; error: string | null; busy: boolean } | null>(null);
  const [text, setText] = useState("");
  const toast = useToast();
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const mine = live && live.id === openId ? live : null;
  // Mientras responde manda lo que llega en vivo; después, lo guardado.
  const view = mine?.busy ? mine.view : (saved ?? mine?.view ?? null);
  const busy = Boolean(mine?.busy || view?.running);

  const run = useCallback(async (id: number, path: string, body: object) => {
    setLive({ id, view: null, text: "", status: "Pensando", error: null, busy: true });
    const on = (e: ChatEvent) =>
      setLive((l) => {
        if (!l || l.id !== id) return l;
        if (e.t === "text") return { ...l, text: l.text + e.d, status: null };
        if (e.t === "status") return { ...l, status: e.d };
        if (e.t === "error") return { ...l, error: e.d };
        return { ...l, view: e.d, text: "" };
      });
    try {
      await chatStream("/api/chat/" + id + path, body, on);
    } catch (e) {
      on({ t: "error", d: errText(e) });
    } finally {
      setLive((l) => (l?.id === id ? { ...l, busy: false, status: null } : l));
    }
  }, []);

  const send = useCallback(
    async (message: string, id: number | null) => {
      const clean = message.trim();
      if (!clean) return;
      try {
        const chat = id ?? (await api<{ id: number }>("POST", "/api/chat", { text: clean })).id;
        if (!id) go("asistente", chat);
        setText("");
        await run(chat, "/mensaje", { text: clean });
      } catch (e) {
        toast(errText(e), "error");
      }
    },
    [run, toast],
  );

  useEffect(() => {
    const draft = takeDraft();
    if (!draft) return;
    if (state.ai) void send(draft, null);
    else setText(draft);
  }, []);
  useEffect(() => {
    input.current?.focus();
  }, [openId]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [view, mine?.text, mine?.status]);

  const pending = (view?.messages ?? []).flatMap((m) => m.parts).filter((p): p is ToolPart => p.type === "tool" && (view?.pending.includes(p.callId) ?? false));

  return (
    <div className="chat">
      <aside className="threads">
        <Button icon={<Plus />} onClick={() => go("asistente")}>
          Nueva conversación
        </Button>
        <ul>
          {(list ?? []).map((c) => (
            <li key={c.id} className={c.id === openId ? "on" : ""}>
              <a href={"#/asistente/" + c.id} aria-current={c.id === openId ? "page" : undefined}>
                <span>{c.title}</span>
                <span className="meta">{ago(c.updatedAt)}</span>
              </a>
              <Button
                kind="ghost"
                icon={<Trash2 />}
                aria-label={"Borrar la conversación " + c.title}
                onClick={() => {
                  if (!confirm("¿Borrar esta conversación? No se puede recuperar.")) return;
                  void api("DELETE", "/api/chat/" + c.id).then(() => c.id === openId && go("asistente"));
                }}
              />
            </li>
          ))}
        </ul>
      </aside>
      <section className="talk">
        <div className="talk-scroll">
          <div className="talk-in">
            {!state.ai && (
              <Banner tone="warn" action={<Button onClick={() => go("conexiones")}>Conectar una IA</Button>}>
                Todavía no hay una IA conectada.
              </Banner>
            )}
            {!openId && (
              <div className="hello">
                <h1>¿En qué te ayudo?</h1>
                <p className="sub">
                  {state.settings.permission === "siempre" ? "Te pido permiso antes de leer tus tickets, y nada se aplica sin tu aprobación." : "Leo tus tickets cuando hace falta. Nada se aplica sin tu aprobación."}
                </p>
                <div className="ideas">
                  {IDEAS.map((i) => (
                    <button key={i} type="button" disabled={!state.ai} onClick={() => void send(i, null)}>
                      {i}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {openId && !view && (error ? <Empty title={error} /> : <Loading />)}
            {view?.messages.map((m) => (
              <div key={m.id} className={"msg msg-" + m.role}>
                {m.parts.map((p, i) =>
                  p.type === "text" ? (
                    m.role === "user" ? (
                      <p key={i}>{p.text}</p>
                    ) : (
                      <Markdown key={i} text={p.text} />
                    )
                  ) : p.proposalId ? (
                    <LiveProposal key={p.callId} id={p.proposalId} />
                  ) : view.pending.includes(p.callId) ? null : (
                    <ToolLine key={p.callId} part={p} />
                  ),
                )}
              </div>
            ))}
            {mine?.busy && mine.text && (
              <div className="msg msg-assistant">
                <Markdown text={mine.text} />
              </div>
            )}
            {busy && (
              <p className="thinking" role="status">
                <LoaderCircle className="spin" /> {mine?.status ?? "Escribiendo"}…
              </p>
            )}
            {!busy && pending.length > 0 && openId && (
              <div className="ask" role="group" aria-label="Permiso para la IA">
                <h3>
                  <ShieldQuestion /> La IA pide permiso
                </h3>
                <ul>
                  {pending.map((p) => (
                    <li key={p.callId}>
                      {p.label} {p.detail}
                    </li>
                  ))}
                </ul>
                <p className="meta">
                  Lo que lea se envía a {state.ai?.provider ?? "tu proveedor de IA"}
                  {state.settings.redact ? ", con correos, teléfonos y documentos ocultos." : "."}
                </p>
                <div className="row wrap">
                  <Button kind="primary" onClick={() => void run(openId, "/permiso", { decision: "si" })}>
                    Permitir esta vez
                  </Button>
                  <Button onClick={() => void run(openId, "/permiso", { decision: "siempre" })}>Permitir en esta conversación</Button>
                  <Button kind="ghost" onClick={() => void run(openId, "/permiso", { decision: "no" })}>
                    No permitir
                  </Button>
                </div>
              </div>
            )}
            {mine?.error && <Banner tone="bad">{mine.error}</Banner>}
            <div ref={bottom} />
          </div>
        </div>
        <form
          className="prompt"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void send(text, openId);
          }}
        >
          <textarea
            ref={input}
            rows={2}
            value={text}
            placeholder="Escribe tu mensaje"
            aria-label="Mensaje para el asistente"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form!.requestSubmit();
              }
            }}
          />
          <div className="row">
            <span className="meta grow">{state.ai ? state.ai.provider + " · " + state.ai.model : "Sin IA"}</span>
            {busy ? (
              <Button icon={<Square />} aria-label="Detener" onClick={() => openId && void api("POST", "/api/chat/" + openId + "/detener")} />
            ) : (
              <Button type="submit" kind="primary" icon={<ArrowUp />} aria-label="Enviar" disabled={!text.trim() || !state.ai} />
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
