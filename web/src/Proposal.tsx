/** Tarjeta de aprobación: lo que se va a hacer, antes y después, y la decisión. */
import { ArrowRight, Check, Eye, Pencil, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import type { Proposal, ProposalStatus, TicketChanges } from "../../shared/types.ts";
import { api, useApi } from "./api.ts";
import { ago } from "./format.ts";
import { go } from "./nav.ts";
import { ActionButton, Banner, Button, Loading, useToast } from "./ui.tsx";

const STATE: Record<ProposalStatus, [string, string]> = {
  pendiente: ["Espera tu decisión", "warn"],
  aplicando: ["Aplicando", "warn"],
  aplicada: ["Aplicada", "good"],
  rechazada: ["Rechazada", "muted"],
  fallida: ["No se aplicó", "bad"],
  incierta: ["Por verificar", "bad"],
};
const SOURCE = { yo: "La preparaste tú", asistente: "La propone el asistente", mcp: "La propone un cliente MCP" };

export function ProposalCard({ proposal: p, onDone, compact = false }: { proposal: Proposal; onDone?(p: Proposal): void; compact?: boolean }) {
  const [draft, setDraft] = useState<{ body: string; public: boolean } | null>(null);
  const toast = useToast();
  const [label, tone] = STATE[p.status];
  const comment = p.kind === "ticket" ? (p.changes as TicketChanges).comment : undefined;
  const act = async (path: string, body: unknown = {}, method: "POST" | "PUT" = "POST") => {
    const next = await api<Proposal>(method, "/api/propuestas/" + p.id + path, body);
    if (next.status === "aplicada") toast(next.result ?? "Aplicada");
    if (path) onDone?.(next);
  };
  return (
    <article className="proposal">
      <header>
        <div className="grow">
          <h3>{p.title}</h3>
          <p className="sub">
            <button type="button" className="link" onClick={() => go("tickets", p.ticketId)}>
              #{p.ticketId}
            </button>{" "}
            {p.subject}
          </p>
        </div>
        <span className={"state state-" + tone}>{label}</span>
      </header>
      {!compact && (
        <p className="meta">
          {SOURCE[p.source]} · {ago(p.createdAt)}
        </p>
      )}
      {p.reason && <p className="reason">{p.reason}</p>}
      {draft ? (
        <div className="stack">
          <textarea rows={8} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} aria-label="Texto del comentario" autoFocus />
          <label className="check">
            <input type="checkbox" checked={draft.public} onChange={(e) => setDraft({ ...draft, public: e.target.checked })} /> El solicitante puede ver este mensaje
          </label>
          <div className="row end">
            <Button onClick={() => setDraft(null)}>Dejar como estaba</Button>
            <ActionButton
              kind="primary"
              disabled={!draft.body.trim()}
              action={async () => {
                await act("", draft, "PUT");
                setDraft(null);
              }}
            >
              Guardar texto
            </ActionButton>
          </div>
        </div>
      ) : (
        <dl className="changes">
          {p.preview.map((l) => (
            <div key={l.label} className={l.after.length > 60 || l.after.includes("\n") || l.label === "Respuesta pública" || l.label === "Nota interna" ? "change block" : "change"}>
              <dt>
                {l.label}
                {l.tone === "aviso" && (
                  <span className="seen">
                    <Eye /> La verá el solicitante
                  </span>
                )}
              </dt>
              <dd>
                {l.before !== null && (
                  <>
                    <span className="before">{l.before}</span> <ArrowRight aria-label="pasa a" />{" "}
                  </>
                )}
                <span className="after">{l.after}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {p.result && p.status !== "aplicada" && p.status !== "rechazada" && <Banner tone={p.status === "pendiente" ? "warn" : "bad"}>{p.result}</Banner>}
      {p.status === "pendiente" && !draft && (
        <footer className="row">
          <ActionButton kind="primary" icon={<Check />} action={() => act("/aprobar", { hash: p.hash })}>
            {comment?.public ? "Aprobar y enviar" : "Aprobar"}
          </ActionButton>
          {comment && (
            <Button icon={<Pencil />} onClick={() => setDraft({ ...comment })}>
              Editar texto
            </Button>
          )}
          <ActionButton kind="ghost" icon={<X />} action={() => act("/rechazar")}>
            Rechazar
          </ActionButton>
        </footer>
      )}
      {p.status === "incierta" && (
        <footer className="row">
          <ActionButton kind="primary" icon={<RefreshCw />} action={() => act("/verificar")}>
            Verificar en Zendesk
          </ActionButton>
        </footer>
      )}
    </article>
  );
}

export function LiveProposal({ id, onDone }: { id: number; onDone?(p: Proposal): void }) {
  const { data, error } = useApi<Proposal>("/api/propuestas/" + id, "propuestas");
  if (!data) return error ? <Banner tone="bad">{error}</Banner> : <Loading />;
  return <ProposalCard proposal={data} compact onDone={onDone} />;
}
