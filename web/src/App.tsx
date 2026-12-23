import { Bell, BookText, Cable, ChartColumn, CheckCheck, HardDrive, House, MessageSquareText, Moon, RefreshCw, Settings2, Sun, Ticket as TicketIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { AppState, Notice } from "../../shared/types.ts";
import { api, listen, useApi } from "./api.ts";
import { ago } from "./format.ts";
import { go, useRoute, type Page } from "./nav.ts";
import { Approvals } from "./pages/Approvals.tsx";
import { Assistant } from "./pages/Assistant.tsx";
import { Board } from "./pages/Board.tsx";
import { Connections } from "./pages/Connections.tsx";
import { DrivePage } from "./pages/Drive.tsx";
import { Home } from "./pages/Home.tsx";
import { Logbook } from "./pages/Logbook.tsx";
import { Notices } from "./pages/Notices.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { Tickets } from "./pages/Tickets.tsx";
import { ActionButton, Banner, Button, Loading, useToast } from "./ui.tsx";

const NAV: [Page, string, ReactNode][] = [
  ["inicio", "Inicio", <House />],
  ["tablero", "Tablero", <ChartColumn />],
  ["tickets", "Tickets", <TicketIcon />],
  ["aprobaciones", "Aprobaciones", <CheckCheck />],
  ["asistente", "Asistente", <MessageSquareText />],
  ["avisos", "Avisos", <Bell />],
  ["bitacora", "Bitácora", <BookText />],
  ["drive", "Drive", <HardDrive />],
];
const NAV_LOW: [Page, string, ReactNode][] = [
  ["conexiones", "Conexiones", <Cable />],
  ["ajustes", "Ajustes", <Settings2 />],
];

function desktopNotice(title: string, body: string, tag: string, open: () => void) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const d = new Notification(title, { body, tag: "docum-" + tag, icon: "/icono.png" });
  d.onclick = () => {
    window.focus();
    open();
    d.close();
  };
}
/** Junta los avisos que llegan casi a la vez: pocos se muestran uno a uno; muchos, como un resumen. */
function groupNotices(show: (title: string, body: string, tag: string, open: () => void) => void) {
  let batch: Notice[] = [];
  let timer = 0;
  return {
    add(n: Notice) {
      batch.push(n);
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const list = batch;
        batch = [];
        if (list.length <= 2) return list.forEach((x) => show(x.title, x.body, String(x.id), () => openNotice(x)));
        const urgent = list.filter((x) => x.level === "critico").length;
        show(list.length + " avisos nuevos", urgent ? (urgent === 1 ? "Uno es urgente." : urgent + " son urgentes.") : list[0].title + " y más.", "grupo", () => go("avisos"));
      }, 700);
    },
    stop: () => clearTimeout(timer),
  };
}
export function openNotice(n: Notice) {
  if (!n.read) void api("POST", "/api/avisos/leidos", { id: n.id }).catch(() => undefined);
  if (n.kind === "aprobacion") go("aprobaciones");
  else if (n.kind === "sesion") go("conexiones");
  else if (n.ticketId) go("tickets", n.ticketId);
  else go("avisos");
}

function ThemeButton() {
  const [dark, setDark] = useState(document.documentElement.dataset.theme === "oscuro");
  const flip = () => {
    const next = !dark;
    document.documentElement.dataset.theme = next ? "oscuro" : "claro";
    localStorage.setItem("docum.tema", next ? "oscuro" : "claro");
    setDark(next);
  };
  return <Button kind="ghost" icon={dark ? <Sun /> : <Moon />} aria-label={dark ? "Usar tema claro" : "Usar tema oscuro"} title={dark ? "Tema claro" : "Tema oscuro"} onClick={flip} />;
}

/** Hay una versión para cada tema; en pantallas angostas queda solo el símbolo. */
function Logo() {
  return (
    <>
      <img className="logo on-light" src="/logo-claro.png" alt="TikZen" width={156} height={34} />
      <img className="logo on-dark" src="/logo-oscuro.png" alt="TikZen" width={156} height={34} />
      <img className="logo-mark" src="/icono.png" alt="TikZen" width={34} height={34} />
    </>
  );
}

export function App() {
  const { page, id } = useRoute();
  const toast = useToast();
  const { data: state, error } = useApi<AppState>("/api/estado", "estado", "avisos", "propuestas");
  const ready = Boolean(state);
  useEffect(() => {
    if (!ready) return;
    const group = groupNotices((title, body, tag, open) => {
      toast(title + (body ? " · " + body : ""), "aviso", open);
      desktopNotice(title, body, tag, open);
    });
    const close = listen(group.add);
    return () => {
      close();
      group.stop();
    };
  }, [ready, toast]);
  const unread = state?.counts.unreadNotices ?? 0;
  useEffect(() => {
    document.title = (unread ? "(" + unread + ") " : "") + "TikZen";
  }, [unread]);

  if (!state) {
    return (
      <div className="gate">
        <Logo />
        {error ? (
          <>
            <h1>TikZen está cerrado para esta ventana</h1>
            <p>{error}</p>
          </>
        ) : (
          <Loading label="Abriendo TikZen" />
        )}
      </div>
    );
  }

  const counts: Partial<Record<Page, number>> = { aprobaciones: state.counts.pendingProposals, avisos: unread };
  const link = ([p, label, icon]: [Page, string, ReactNode]) => (
    <a key={p} href={"#/" + p} aria-current={page === p ? "page" : undefined}>
      {icon}
      <span>{label}</span>
      {counts[p] ? <span className="count">{counts[p]! > 99 ? "99+" : counts[p]}</span> : null}
    </a>
  );
  const z = state.zendesk;
  return (
    <div className="shell">
      <aside className="nav">
        <a className="brand" href="#/inicio">
          <Logo />
          {state.demo && <span className="demo">Demo</span>}
        </a>
        <nav aria-label="Principal">{NAV.map(link)}</nav>
        <nav aria-label="Configuración" className="low">
          {NAV_LOW.map(link)}
        </nav>
        <div className="who">
          <span className={"dot dot-" + z.state} />
          <div className="grow">
            <strong>{z.user?.name ?? "Sin conectar"}</strong>
            <span className="meta">{state.sync.running ? "Actualizando…" : state.sync.lastOkAt && z.user ? "Al día " + ago(state.sync.lastOkAt) : "Zendesk"}</span>
          </div>
          {z.user && <ActionButton kind="ghost" icon={<RefreshCw />} aria-label="Actualizar ahora" title="Actualizar ahora" action={() => api("POST", "/api/sincronizar")} />}
          <ThemeButton />
        </div>
      </aside>
      <main key={page} className={"page page-" + page}>
        {z.state === "vencida" && page !== "conexiones" && (
          <Banner tone="bad" action={<Button onClick={() => go("conexiones")}>Reconectar</Button>}>
            Tu sesión de Zendesk venció. Ves la última copia guardada.
          </Banner>
        )}
        {z.state === "error" && <Banner tone="warn">{z.message} TikZen vuelve a intentar solo.</Banner>}
        {page === "inicio" && <Home state={state} />}
        {page === "tablero" && <Board state={state} />}
        {page === "drive" && <DrivePage state={state} />}
        {page === "tickets" && <Tickets state={state} openId={id} />}
        {page === "aprobaciones" && <Approvals />}
        {page === "asistente" && <Assistant state={state} openId={id} />}
        {page === "avisos" && <Notices />}
        {page === "bitacora" && <Logbook state={state} />}
        {page === "conexiones" && <Connections state={state} />}
        {page === "ajustes" && <SettingsPage key={JSON.stringify(state.settings)} state={state} />}
      </main>
    </div>
  );
}
