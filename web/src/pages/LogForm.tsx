import { DownloadCloud } from "lucide-react";
import { useEffect, useState } from "react";
import { LOG_STATES, tally } from "../../../shared/logstats.ts";
import type { LogEntry, LogInput, TicketLog } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { logDate } from "../format.ts";
import { ActionButton, Banner, Button, Dialog, errText, Field, Loading } from "../ui.tsx";

const LABELS: [keyof LogInput, string][] = [["estado", "Estado"], ["observacion", "Observación"], ["requerimiento", "Requerimiento"], ["fechaInicio", "Inicio"], ["fechaFin", "Fin"], ["sprint", "Sprint"], ["area", "Área"], ["responsable", "Responsable"]];

/** Registra un ticket con lo que ya dicen Zendesk y la bitácora. Si ya estaba registrado, actualiza ese registro. */
export function TicketLogForm({ ticketId, onClose }: { ticketId: number; onClose(): void }) {
  const [filled, setFilled] = useState<TicketLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let open = true;
    api<TicketLog>("GET", "/api/bitacora/ticket/" + ticketId).then(
      (r) => open && setFilled(r),
      (e: unknown) => open && setError(errText(e)),
    );
    return () => {
      open = false;
    };
  }, [ticketId, tries]);
  if (filled) return <LogForm value={filled.entry} filled={filled} onClose={onClose} />;
  return (
    <Dialog title="Registrar en la bitácora" onClose={onClose} wide>
      <div className="dialog-body">
        {error ? (
          <Banner
            tone="bad"
            action={
              <Button
                onClick={() => {
                  setError(null);
                  setTries(tries + 1);
                }}
              >
                Reintentar
              </Button>
            }
          >
            {error}
          </Banner>
        ) : (
          <Loading label="Buscando los datos del ticket y lo que ya tienes registrado" />
        )}
      </div>
    </Dialog>
  );
}

/** Con `id` edita ese registro. `filled`: los datos salieron del ticket. */
export function LogForm({ value, id: editing, filled: given, onClose }: { value: LogInput; id?: number; filled?: TicketLog; onClose(): void }) {
  const [v, setV] = useState(value);
  const [filled, setFilled] = useState(given ?? null);
  /** Registro que se actualiza, como estaba. */
  const [old, setOld] = useState<LogEntry | null>(given?.replaces ?? null);
  const { data } = useApi<LogEntry[]>("/api/bitacora", "bitacora");
  const id = editing ?? old?.id;
  // Los estados que ya se usan, con su misma escritura; la lista fija es solo para empezar.
  const used = tally((data ?? []).slice(0, 300), (e) => e.estado).map(([s]) => s);
  const states = used.length ? used : LOG_STATES;
  const sameState = (s: string) => states.find((x) => x.toLocaleLowerCase("es") === s.trim().toLocaleLowerCase("es")) ?? s;
  const set = (patch: Partial<LogInput>) => setV({ ...v, ...patch });
  const taken = id === undefined ? data?.find((e) => e.ticketId === v.ticketId && e.fechaGestion === v.fechaGestion) : undefined;
  const update = (entry: LogEntry, next: LogInput) => {
    setOld(entry);
    setV(next);
  };
  const changed = old ? LABELS.filter(([k]) => old[k] !== v[k]) : [];
  const last = filled?.last;
  const text = (key: "requerimiento" | "responsable" | "area" | "sprint", label: string) => (
    <Field label={label}>
      <input value={v[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  const date = (key: "fechaGestion" | "fechaInicio" | "fechaFin", label: string) => (
    <Field label={label}>
      <input type="date" value={v[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  return (
    <Dialog title={old ? "Actualizar el registro" : editing ? "Editar registro" : "Registrar en la bitácora"} onClose={onClose} wide>
      <div className="dialog-body">
        {old && (
          <Banner
            action={
              last && (
                <Button
                  onClick={() => {
                    setOld(null);
                    setV(filled.entry);
                  }}
                >
                  Mejor uno nuevo
                </Button>
              )
            }
          >
            <b>Este ticket ya está en tu bitácora.</b> Se actualiza su registro del {logDate(old.fechaGestion)}, no se crea otro.{" "}
            {changed.length ? "Cambia: " + changed.map(([k, label]) => label.toLowerCase() + (k === "observacion" || k === "requerimiento" ? "" : " (antes " + (k === "fechaInicio" || k === "fechaFin" ? logDate(old[k]) : old[k] ? "“" + old[k] + "”" : "vacío") + ")")).join(", ") + "." : "Ya está al día: no hay nada que cambiar."}
          </Banner>
        )}
        {!old && last && !taken && (
          <Banner action={<Button onClick={() => update(last.entry, last.value)}>Actualizar el del {logDate(last.entry.fechaGestion)}</Button>}>
            <b>Este ticket ya está en tu bitácora:</b> su último registro es del {logDate(last.entry.fechaGestion)}, “{last.entry.estado}”. Este es el del {logDate(v.fechaGestion)}, con los mismos datos.
          </Banner>
        )}
        {taken && (
          <Banner
            tone="warn"
            action={
              <Button
                onClick={() => {
                  const { id: _id, ...rest } = taken;
                  update(taken, rest);
                }}
              >
                Abrir ese registro
              </Button>
            }
          >
            El ticket {taken.ticketId} ya tiene un registro del {logDate(taken.fechaGestion)}. Ábrelo para actualizarlo en vez de repetirlo.
          </Banner>
        )}
        <div className="grid3">
          <Field label="Ticket">
            <input inputMode="numeric" value={v.ticketId || ""} onChange={(e) => set({ ticketId: Number(e.target.value.replace(/\D/g, "")) })} />
          </Field>
          {text("sprint", "Sprint")}
          {date("fechaGestion", "Fecha de gestión")}
          {date("fechaInicio", "Inicio")}
          {date("fechaFin", "Fin")}
          {text("area", "Área")}
        </div>
        {!filled && !editing && !old && v.ticketId > 0 && (
          <div className="row">
            <ActionButton
              icon={<DownloadCloud />}
              action={async () => {
                const r = await api<TicketLog>("GET", "/api/bitacora/ticket/" + v.ticketId);
                setFilled(r);
                setOld(r.replaces);
                setV(r.entry);
              }}
            >
              Llenar con los datos del ticket
            </ActionButton>
          </div>
        )}
        {text("requerimiento", "Requerimiento")}
        <Field label="Observación">
          <textarea rows={4} placeholder="Qué hiciste" value={v.observacion} onChange={(e) => set({ observacion: e.target.value })} />
        </Field>
        <div className="grid2">
          <Field label="Estado" hint={filled?.zendeskStatus ? "En Zendesk está en “" + filled.zendeskStatus + "”." : undefined}>
            <input list="estados-bitacora" value={v.estado} onChange={(e) => set({ estado: e.target.value })} />
          </Field>
          <datalist id="estados-bitacora">
            {states.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          {text("responsable", "Responsable")}
        </div>
      </div>
      <footer className="dialog-foot">
        <Button onClick={onClose}>Cancelar</Button>
        <ActionButton
          kind="primary"
          disabled={!v.ticketId || !v.fechaGestion || !v.estado.trim() || Boolean(taken)}
          action={async () => {
            await api(id !== undefined ? "PUT" : "POST", "/api/bitacora" + (id !== undefined ? "/" + id : ""), { ...v, estado: sameState(v.estado) });
            onClose();
          }}
        >
          {old ? "Actualizar registro" : "Guardar"}
        </ActionButton>
      </footer>
    </Dialog>
  );
}
