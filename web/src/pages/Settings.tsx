import { useState } from "react";
import type { AppState, AuditEntry, BackupState, Settings } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { full } from "../format.ts";
import { ActionButton, Banner, Button, Dialog, Field, Loading, Switch, useToast } from "../ui.tsx";

const records = (n: number) => n + (n === 1 ? " registro" : " registros");

function Backups() {
  const { data, error } = useApi<BackupState>("/api/bitacora/copias", "bitacora");
  const [name, setName] = useState("");
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  const list = data?.list ?? [];
  const copy = list.find((c) => c.name === name) ?? list[0];
  return (
    <section className="card">
      <h2>Copias de la bitácora</h2>
      <p className="meta">Se guarda una al empezar cada día y otra antes de importar o restaurar. Sirven si borras o cambias algo por error. Están en este equipo: no protegen si el disco se daña.</p>
      {(error ?? data?.error) && <Banner tone="bad">No se pudo hacer la copia: {error ?? data?.error}</Banner>}
      {copy ? (
        <div className="row wrap backup">
          <select className="grow" aria-label="Copia" value={copy.name} onChange={(e) => setName(e.target.value)}>
            {list.map((c) => (
              <option key={c.name} value={c.name}>
                {full(c.savedAt)} · {records(c.count)}
                {c.kind === "antes" ? " · antes de un cambio" : ""}
              </option>
            ))}
          </select>
          <Button onClick={() => setAsking(true)}>Restaurar</Button>
        </div>
      ) : (
        data && <p className="meta">Todavía no hay copias: la primera se hace cuando tengas registros.</p>
      )}
      {data && <p className="meta path">Carpeta: {data.folder}</p>}
      {asking && copy && (
        <Dialog title="Restaurar la bitácora" onClose={() => setAsking(false)}>
          <div className="dialog-body">
            <p>
              Tu bitácora queda como estaba el <b>{full(copy.savedAt)}</b>, con {records(copy.count)}. Lo que cambiaste después deja de verse.
            </p>
            <p className="meta">Antes se guarda una copia de lo que tienes ahora, por si quieres volver. Tu hoja de Google y tus tickets no cambian.</p>
          </div>
          <footer className="dialog-foot">
            <Button onClick={() => setAsking(false)}>Cancelar</Button>
            <ActionButton
              kind="danger"
              action={async () => {
                const r = await api<{ count: number }>("POST", "/api/bitacora/copias/restaurar", { name: copy.name });
                setAsking(false);
                setName("");
                toast("Bitácora restaurada: " + records(r.count));
              }}
            >
              Restaurar esta copia
            </ActionButton>
          </footer>
        </Dialog>
      )}
    </section>
  );
}

const ACTOR = { yo: "Tú", asistente: "Asistente", mcp: "Cliente MCP", sistema: "TikZen" };

export function SettingsPage({ state }: { state: AppState }) {
  const [s, setS] = useState(state.settings);
  const toast = useToast();
  const agent = Boolean(state.zendesk.user && state.zendesk.user.role !== "end-user" && state.zendesk.state === "conectado");
  const views = useApi<{ id: number; title: string }[]>(s.scope === "vista" && agent ? "/api/zendesk/vistas" : null);
  const audit = useApi<AuditEntry[]>("/api/actividad", "estado", "propuestas", "chat", "bitacora");
  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch });
  const dirty = JSON.stringify(s) !== JSON.stringify(state.settings);
  const number = (key: "everyMinutes" | "slaMinutes" | "staleDays" | "managedDays", label: string, min: number, max: number) => (
    <Field label={label}>
      <input type="number" min={min} max={max} value={s[key]} onChange={(e) => set({ [key]: e.target.valueAsNumber || min })} />
    </Field>
  );
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Ajustes</h1>
        </div>
        <ActionButton
          kind="primary"
          disabled={!dirty}
          action={async () => {
            await api("PUT", "/api/ajustes", s);
            toast("Ajustes guardados");
          }}
        >
          Guardar cambios
        </ActionButton>
      </header>
      <div className="stack narrow">
        <section className="card">
          <h2>Permisos de la IA</h2>
          <Switch
            checked={s.permission === "siempre"}
            onChange={(v) => set({ permission: v ? "siempre" : "lecturas" })}
            label="Preguntarme antes de leer"
            hint="La IA pide permiso cada vez que quiere consultar tickets, avisos o tu bitácora. Los cambios siempre necesitan tu aprobación; eso no se puede apagar."
          />
          <Switch
            checked={s.redact}
            onChange={(v) => set({ redact: v })}
            label="Ocultar datos personales"
            hint="Quita correos, teléfonos y números de documento antes de enviar texto a la IA. No reconoce nombres ni otros datos escritos de forma libre."
          />
        </section>
        <section className="card">
          <h2>Qué tickets seguir</h2>
          <Field label="Alcance">
            <select value={s.scope} onChange={(e) => set({ scope: e.target.value as Settings["scope"] })}>
              <option value="mios">Los asignados a mí</option>
              <option value="grupos">Los de mis grupos</option>
              <option value="vista">Los de una vista de Zendesk</option>
            </select>
          </Field>
          {s.scope === "vista" &&
            (!agent ? (
              <Banner tone="warn">Conecta Zendesk con una cuenta de agente para elegir una vista.</Banner>
            ) : views.error ? (
              <Banner tone="bad">{views.error}</Banner>
            ) : !views.data ? (
              <Loading label="Trayendo tus vistas" />
            ) : (
              <Field label="Vista">
                <select value={s.viewId ?? ""} onChange={(e) => set({ viewId: Number(e.target.value) || null })}>
                  <option value="">Elige una vista</option>
                  {views.data.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
        </section>
        <section className="card">
          <h2>Avisos</h2>
          <div className="grid3">
            {number("everyMinutes", "Revisar cada (minutos)", 1, 120)}
            {number("slaMinutes", "Avisar antes de vencer (minutos)", 5, 2880)}
            {number("staleDays", "Sin movimiento después de (días)", 1, 90)}
            {number("managedDays", "Días hábiles en gestión (0: no avisar)", 0, 90)}
          </div>
        </section>
        <section className="card">
          <h2>Bitácora</h2>
          <div className="grid2">
            <Field label="Sprint actual">
              <input value={s.sprint} onChange={(e) => set({ sprint: e.target.value })} />
            </Field>
            <Field label="Área">
              <input value={s.area} onChange={(e) => set({ area: e.target.value })} />
            </Field>
          </div>
        </section>
        <Backups />
        <section className="card">
          <h2>Actividad</h2>
          <p className="meta">Lo último que hicieron tú, la IA y TikZen.</p>
          <ul className="audit">
            {(audit.data ?? []).slice(0, 60).map((a) => (
              <li key={a.id}>
                <time className="meta">{full(a.at)}</time>
                <span>
                  <strong>{ACTOR[a.actor]}</strong> · {a.action}
                  {a.ticketId ? " · #" + a.ticketId : ""}
                  {a.detail && <span className="meta"> {a.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
