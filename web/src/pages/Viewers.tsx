import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { Viewer, Viewers as Data } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { errText, useToast } from "../ui.tsx";

const EVERY_MS = 5000;
const FEW = 2;
const LABEL: Record<Viewer["mode"], string> = { editando: "editando", viendo: "viendo", ausente: "en otra pestaña", abierto: "lo tiene abierto" };
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

/** Quién más tiene abierto el ticket en Zendesk, arriba a la derecha. */
export function Viewers({ id }: { id: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [round, setRound] = useState(0);
  const toast = useToast();
  const busy = data?.state === "activando";

  useEffect(() => {
    let alive = true;
    let asking = false;
    const read = async () => {
      if (asking || document.hidden) return;
      asking = true;
      const next = await api<Data>("GET", "/api/tickets/" + id + "/viendo").catch((e: unknown): Data => ({ state: "fallo", message: errText(e), people: [], confirmed: false }));
      asking = false;
      if (alive) setData(next);
    };
    void read();
    const timer = setInterval(() => void read(), busy ? 1500 : EVERY_MS);
    const back = () => void read();
    document.addEventListener("visibilitychange", back);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [id, busy, round]);

  if (!data) return null;
  const activate = () =>
    void api("POST", "/api/tickets/" + id + "/viendo").then(
      () => {
        toast("Se abre Zendesk para activarlo. Entra si te lo pide: la ventana se cierra sola.");
        setRound(round + 1);
      },
      (e: unknown) => toast(errText(e), "error"),
    );

  if (data.state === "sin-activar")
    return (
      <button type="button" className="tag tag-more" title="Muestra quién más tiene abierto el ticket en Zendesk. Se activa una vez" onClick={activate}>
        <Eye /> Ver quién está
      </button>
    );
  if (data.state === "activando")
    return (
      <span className="tag tag-more" role="status">
        <LoaderCircle className="spin" /> Activando…
      </span>
    );
  if (data.state === "fallo")
    return (
      <button type="button" className="tag tag-more" title={(data.message ?? "") + " Pulsa para activarlo de nuevo."} onClick={activate}>
        <EyeOff /> No se sabe quién está
      </button>
    );
  if (!data.people.length)
    return (
      <span className="tag tag-more" role="status" title={data.confirmed ? "Nadie más tiene abierto este ticket en Zendesk" : "Todavía no ha aparecido nadie en ningún ticket. Para comprobar que funciona, abre este ticket en Zendesk"}>
        <Eye /> {data.confirmed ? "Nadie más" : "Nadie, sin confirmar"}
      </span>
    );
  const rest = data.people.slice(FEW);
  return (
    <ul className="viewers" aria-label="Quién más está en el ticket" aria-live="polite">
      {data.people.slice(0, FEW).map((p) => (
        <li key={p.id} className={"viewer is-" + p.mode} title={p.name + " · " + LABEL[p.mode]}>
          <span className="viewer-face" aria-hidden="true">
            {initials(p.name)}
          </span>
          <span className="viewer-text">
            <b>{p.name}</b>
            <span>{LABEL[p.mode]}</span>
          </span>
        </li>
      ))}
      {rest.length > 0 && (
        <li className="tag" title={rest.map((p) => p.name + " · " + LABEL[p.mode]).join("\n")}>
          +{rest.length}
        </li>
      )}
    </ul>
  );
}
