/** Piezas de interfaz que se repiten. */
import DOMPurify from "dompurify";
import { Check, CircleAlert, Info, LoaderCircle, X } from "lucide-react";
import { marked } from "marked";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { PRIORITY_LABEL, type Priority, type Ticket } from "../../shared/types.ts";

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "plain" | "ghost" | "danger"; busy?: boolean; icon?: ReactNode };
export function Button({ kind = "plain", busy, icon, children, className = "", disabled, ...rest }: ButtonProps) {
  return (
    <button type="button" className={"btn btn-" + kind + (children ? "" : " btn-icon") + " " + className} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <LoaderCircle className="spin" /> : icon}
      {children && <span>{children}</span>}
    </button>
  );
}

/** Botón que ejecuta algo asíncrono, muestra que trabaja y avisa si falla. */
export function ActionButton({ action, ...rest }: Omit<ButtonProps, "onClick" | "busy"> & { action: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <Button
      {...rest}
      busy={busy}
      onClick={() => {
        setBusy(true);
        action()
          .catch((e: unknown) => toast(errText(e), "error"))
          .finally(() => setBusy(false));
      }}
    />
  );
}

export function StatusPill({ ticket: t }: { ticket: Pick<Ticket, "status" | "statusLabel"> }) {
  return <span className={"pill st-" + t.status}>{t.statusLabel}</span>;
}
export function PriorityTag({ priority }: { priority: Priority | null }) {
  if (!priority || priority === "normal") return null;
  return <span className={"prio prio-" + priority}>{PRIORITY_LABEL[priority]}</span>;
}

export function Banner({ tone = "info", children, action }: { tone?: "info" | "warn" | "bad" | "good"; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={"banner banner-" + tone} role={tone === "bad" ? "alert" : undefined}>
      {tone === "good" ? <Check /> : tone === "info" ? <Info /> : <CircleAlert />}
      <div className="grow">{children}</div>
      {action}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export const Loading = ({ label = "Cargando" }: { label?: string }) => (
  <div className="loading" role="status">
    <LoaderCircle className="spin" /> {label}…
  </div>
);

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange(v: boolean): void; label: string; hint?: string }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" aria-hidden />
      <span>
        <span className="switch-label">{label}</span>
        {hint && <span className="hint">{hint}</span>}
      </span>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [NoInfer<T>, ReactNode][]; onChange: (v: NoInfer<T>) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Ventana sobre la página: centrada o como panel lateral. Escape y el fondo la cierran. */
export function Dialog({ title, onClose, children, side = false, wide = false, full = false, header }: { title: string; onClose(): void; children: ReactNode; side?: boolean; wide?: boolean; full?: boolean; header?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={side ? "side" : full ? "modal full" : wide ? "modal wide" : "modal"}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        close.current();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) close.current();
      }}
    >
      <div className="dialog-in">
        <header className="dialog-head">
          <div className="grow">{header ?? <h2>{title}</h2>}</div>
          <Button kind="ghost" icon={<X />} aria-label="Cerrar" onClick={() => close.current()} />
        </header>
        {children}
      </div>
    </dialog>
  );
}

// ---------- mensajes breves ----------
type Toast = { id: number; text: string; tone: "ok" | "error" | "aviso"; onOpen?: () => void };
type Push = (text: string, tone?: Toast["tone"], onOpen?: () => void) => void;
const ToastContext = createContext<Push>(() => undefined);
export const useToast = () => useContext(ToastContext);
let toastId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const drop = (id: number) => setList((l) => l.filter((t) => t.id !== id));
  const push = useMemo<Push>(
    () =>
      (text, tone = "ok", onOpen) => {
        const id = ++toastId;
        setList((l) => [...l.slice(-3), { id, text, tone, onOpen }]);
        setTimeout(() => drop(id), tone === "error" ? 9000 : 6000);
      },
    [],
  );
  return (
    <ToastContext value={push}>
      {children}
      <ToastShelf list={list} drop={drop} />
    </ToastContext>
  );
}
function ToastShelf({ list, drop }: { list: Toast[]; drop(id: number): void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Como "popover" manual queda por encima de cualquier diálogo abierto.
  useEffect(() => {
    const el = ref.current!;
    if (el.matches(":popover-open")) el.hidePopover();
    if (list.length) el.showPopover();
  }, [list]);
  return (
    <div className="toasts" ref={ref} popover="manual" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={"toast toast-" + t.tone}>
          {t.onOpen ? (
            <button
              type="button"
              className="toast-text"
              onClick={() => {
                t.onOpen!();
                drop(t.id);
              }}
            >
              {t.text}
            </button>
          ) : (
            <span className="toast-text">{t.text}</span>
          )}
          <Button kind="ghost" icon={<X />} aria-label="Quitar" onClick={() => drop(t.id)} />
        </div>
      ))}
    </div>
  );
}

// ---------- texto de la IA ----------
const purifier = DOMPurify(window);
purifier.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});
/** Sin imágenes ni formularios: el texto de la IA no puede cargar nada de afuera. */
export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => purifier.sanitize(marked.parse(text, { async: false, gfm: true, breaks: true }), { FORBID_TAGS: ["img", "style", "form", "input", "video", "audio", "svg"], FORBID_ATTR: ["style"] }), [text]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
