import { AlarmClock, ArrowRightLeft, BellRing, CalendarClock, CheckCheck, CircleDot, Inbox, KeyRound, MessageCircle, MoonStar, ShieldCheck, Timer } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Notice, NoticeKind } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { openNotice } from "../App.tsx";
import { ago, full } from "../format.ts";
import { ActionButton, Banner, Button, Empty, Loading, Segmented } from "../ui.tsx";

const ICON: Record<NoticeKind, ReactNode> = {
  nuevo: <Inbox />,
  comentario: <MessageCircle />,
  estado: <CircleDot />,
  reasignado: <ArrowRightLeft />,
  sla: <AlarmClock />,
  quieto: <MoonStar />,
  gestion: <CalendarClock />,
  recordatorio: <Timer />,
  sesion: <KeyRound />,
  aprobacion: <ShieldCheck />,
  sistema: <BellRing />,
};

export const noticePermission = (): NotificationPermission => ("Notification" in window ? Notification.permission : "denied");
export async function enableDesktopNotices(): Promise<NotificationPermission> {
  if (!("Notification" in window)) return "denied";
  const p = await Notification.requestPermission();
  if (p === "granted") new Notification("Notificaciones activas", { body: "TikZen te avisará por aquí mientras esté abierto.", icon: "/icono.png" });
  return p;
}

export function Notices() {
  const { data, error } = useApi<Notice[]>("/api/avisos", "avisos");
  const [only, setOnly] = useState<"todos" | "sin-leer">("todos");
  const [perm, setPerm] = useState(noticePermission());
  const list = data?.filter((n) => only === "todos" || !n.read);
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Avisos</h1>
          <p className="sub">Tickets nuevos, respuestas, vencimientos y lo que espera tu aprobación.</p>
        </div>
        <Segmented
          label="Qué ver"
          value={only}
          onChange={setOnly}
          options={[
            ["todos", "Todos"],
            ["sin-leer", "Sin leer"],
          ]}
        />
        <ActionButton icon={<CheckCheck />} disabled={!data?.some((n) => !n.read)} action={() => api("POST", "/api/avisos/leidos")}>
          Marcar leídos
        </ActionButton>
      </header>
      {perm === "default" && (
        <Banner action={<Button onClick={() => void enableDesktopNotices().then(setPerm)}>Activar</Button>}>Activa las notificaciones del sistema para verlos aunque estés en otra ventana.</Banner>
      )}
      {perm === "denied" && <Banner tone="warn">El navegador tiene bloqueadas las notificaciones de TikZen. Puedes permitirlas en el candado junto a la dirección.</Banner>}
      {error && <Banner tone="bad">{error}</Banner>}
      {!list ? (
        !error && <Loading />
      ) : list.length ? (
        <ul className="rows card notices">
          {list.map((n) => (
            <li key={n.id} className={n.read ? "read" : ""}>
              <button type="button" className="row-link" onClick={() => openNotice(n)}>
                <span className={"notice-icon level-" + n.level}>{ICON[n.kind]}</span>
                <span className="grow">
                  <span className="row-title">{n.title}</span>
                  {n.body && <span className="meta">{n.body}</span>}
                </span>
                <time className="meta" title={full(n.createdAt)}>
                  {ago(n.createdAt)}
                </time>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={only === "sin-leer" ? "Estás al día" : "Todavía no hay avisos"}>TikZen revisa Zendesk cada pocos minutos y te cuenta aquí lo que cambie.</Empty>
      )}
    </>
  );
}
