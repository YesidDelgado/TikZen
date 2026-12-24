/** Recordarme un ticket: elegir cuándo y con qué nota. Solo avisa en este equipo. */
import { useState } from "react";
import type { Reminder } from "../../../shared/types.ts";
import { isWorkday } from "../../../shared/workdays.ts";
import { api } from "../api.ts";
import { full } from "../format.ts";
import { ActionButton, Banner, Button, Dialog, Field, useToast } from "../ui.tsx";

const HOUR = 9;
const DAY_NAME = new Intl.DateTimeFormat("es-CO", { weekday: "long" });
/** Para un campo de fecha y hora, en la hora de este equipo. */
const local = (d: Date) => d.toLocaleDateString("sv-SE") + "T" + d.toLocaleTimeString("sv-SE").slice(0, 5);
const at9 = (from: Date, days: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, HOUR);
const nextWorkday = (from: Date, days: number) => {
  while (!isWorkday(at9(from, days).getTime())) days++;
  return days;
};
/** En dos horas, el próximo día hábil y el comienzo de la otra semana. */
function options(now: Date): [string, Date][] {
  const next = nextWorkday(now, 1);
  const monday = nextWorkday(now, (8 - now.getDay()) % 7 || 7);
  const name = (days: number) => (days === 1 ? "Mañana" : "El " + DAY_NAME.format(at9(now, days))) + ", 9:00 a. m.";
  return [["En 2 horas", new Date(now.getTime() + 2 * 3_600_000)], [name(next), at9(now, next)], ...(monday === next ? [] : [[name(monday), at9(now, monday)] as [string, Date]])];
}

export function RemindDialog({ ticketId, current, onClose }: { ticketId: number; current: Reminder | undefined; onClose(): void }) {
  const toast = useToast();
  const [now] = useState(() => new Date());
  const quick = options(now);
  const [when, setWhen] = useState(() => local(current && !current.due ? new Date(current.at) : quick[1][1]));
  const [note, setNote] = useState(current?.note ?? "");
  const url = "/api/tickets/" + ticketId + "/recordatorio";
  return (
    <Dialog title={"Recordarme el ticket #" + ticketId} onClose={onClose}>
      <div className="dialog-body">
        {current?.due && <Banner>Ya te lo recordé: {full(current.at)}. Puedes darlo por atendido o ponerlo para después.</Banner>}
        <div className="row wrap" role="group" aria-label="Cuándo">
          {quick.map(([label, date]) => (
            <Button key={label} className={when === local(date) ? "followed" : ""} aria-pressed={when === local(date)} onClick={() => setWhen(local(date))}>
              {label}
            </Button>
          ))}
        </div>
        <Field label="Día y hora">
          <input type="datetime-local" value={when} min={local(now)} onChange={(e) => setWhen(e.target.value)} />
        </Field>
        <Field label="Nota (opcional)">
          <input value={note} maxLength={300} placeholder="Qué hay que revisar" onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="meta">Te avisa TikZen en este equipo. Si está cerrado a esa hora, te avisa al abrirlo. No cambia nada en Zendesk.</p>
      </div>
      <footer className="dialog-foot">
        {current && (
          <ActionButton
            action={async () => {
              await api("DELETE", url);
              onClose();
            }}
          >
            {current.due ? "Ya lo atendí" : "Quitar recordatorio"}
          </ActionButton>
        )}
        <ActionButton
          kind="primary"
          disabled={!when}
          action={async () => {
            await api("PUT", url, { at: new Date(when).toISOString(), note });
            toast("Te lo recordaré: " + full(new Date(when).toISOString()));
            onClose();
          }}
        >
          Guardar
        </ActionButton>
      </footer>
    </Dialog>
  );
}
