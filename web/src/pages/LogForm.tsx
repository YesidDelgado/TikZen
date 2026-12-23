import { useState } from "react";
import { tally } from "../../../shared/logstats.ts";
import type { LogEntry, LogInput } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { ActionButton, Button, Dialog, Field } from "../ui.tsx";

const STATES = ["EN CURSO", "RESUELTO – POR NOTIFICAR", "DEVUELTO – EN CURSO", "EN CURSO – DEVUELTO", "EN ESPERA POR TERCERO", "NO SE RESOLVIÓ ESE DÍA"];

export function LogForm({ value, id, onClose }: { value: LogInput; id?: number; onClose(): void }) {
  const [v, setV] = useState(value);
  const { data } = useApi<LogEntry[]>("/api/bitacora", "bitacora");
  // Los estados que ya se usan, con su misma escritura; la lista fija es solo para empezar.
  const used = tally((data ?? []).slice(0, 300), (e) => e.estado).map(([s]) => s);
  const states = used.length ? used : STATES;
  const sameState = (s: string) => states.find((x) => x.toLocaleLowerCase("es") === s.trim().toLocaleLowerCase("es")) ?? s;
  const set = (patch: Partial<LogInput>) => setV({ ...v, ...patch });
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
    <Dialog title={id ? "Editar registro" : "Registrar en la bitácora"} onClose={onClose} wide>
      <div className="dialog-body">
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
        {text("requerimiento", "Requerimiento")}
        <Field label="Observación">
          <textarea rows={4} placeholder="Qué hiciste" value={v.observacion} onChange={(e) => set({ observacion: e.target.value })} />
        </Field>
        <div className="grid2">
          <Field label="Estado">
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
          disabled={!v.ticketId || !v.fechaGestion || !v.estado.trim()}
          action={async () => {
            await api(id ? "PUT" : "POST", "/api/bitacora" + (id ? "/" + id : ""), { ...v, estado: sameState(v.estado) });
            onClose();
          }}
        >
          Guardar
        </ActionButton>
      </footer>
    </Dialog>
  );
}
