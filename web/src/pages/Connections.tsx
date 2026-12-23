import { AppWindow, Check, ChevronDown, ExternalLink, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { AiState, AppState, ProviderInfo } from "../../../shared/types.ts";
import { api, useApi } from "../api.ts";
import { full } from "../format.ts";
import { ActionButton, Banner, Button, errText, Field, Loading, Segmented, useToast } from "../ui.tsx";

function ZendeskCard({ state }: { state: AppState }) {
  const z = state.zendesk;
  const [way, setWay] = useState<"ventana" | "pegar" | "token">("ventana");
  const [url, setUrl] = useState(z.baseUrl);
  const [secret, setSecret] = useState("");
  const [again, setAgain] = useState(false);
  const connected = z.user && z.state !== "vencida" && !again;
  useEffect(() => {
    if (z.state === "conectado") setAgain(false);
  }, [z.connectedAt, z.state]);
  const role = { "end-user": "Solicitante", agent: "Agente", admin: "Administración" }[z.user?.role ?? ""] ?? "";

  if (connected) {
    return (
      <section className="card">
        <div className="card-head">
          <h2>Zendesk</h2>
          <span className="state state-good">Conectado</span>
        </div>
        <dl className="data">
          <dt>Cuenta</dt>
          <dd>
            {z.user!.name} · {role}
          </dd>
          <dt>Sitio</dt>
          <dd>{z.baseUrl.replace("https://", "")}</dd>
          <dt>Conexión</dt>
          <dd>
            {{ ventana: "Inicio de sesión por ventana", pegado: "Sesión pegada", oauth: "Token OAuth" }[z.method ?? "ventana"]} · {full(z.connectedAt ?? "")}
          </dd>
        </dl>
        {z.user!.role === "end-user" && <Banner>Tu cuenta es de solicitante: puedes ver y responder tus solicitudes, pero no cambiar estados.</Banner>}
        <div className="row">
          <Button onClick={() => setAgain(true)}>Volver a conectar</Button>
          <ActionButton kind="ghost" action={() => api("POST", "/api/zendesk/desconectar")}>
            Desconectar
          </ActionButton>
        </div>
      </section>
    );
  }
  return (
    <section className="card">
      <div className="card-head">
        <h2>Zendesk</h2>
        <span className={"state state-" + (z.state === "vencida" ? "bad" : "muted")}>{z.state === "vencida" ? "Sesión vencida" : "Sin conectar"}</span>
      </div>
      <Field label="Dirección de tu mesa de ayuda">
        <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} disabled={z.login.running} />
      </Field>
      <Segmented
        label="Cómo conectar"
        value={way}
        onChange={(v) => {
          setWay(v);
          setSecret("");
        }}
        options={[
          ["ventana", "Iniciar sesión"],
          ["pegar", "Pegar la sesión"],
          ["token", "Token OAuth"],
        ]}
      />
      {way === "ventana" && (
        <>
          <p>Se abre una ventana de Chrome o Edge con la página de Zendesk. Entras como siempre y se cierra sola. TikZen no ve tu contraseña: solo guarda cifrada la sesión de ese sitio.</p>
          {z.login.message && <Banner tone={z.login.running ? "info" : "bad"}>{z.login.message}</Banner>}
          <div className="row">
            {z.login.running ? (
              <ActionButton action={() => api("POST", "/api/zendesk/ventana/cancelar")}>Cancelar</ActionButton>
            ) : (
              <ActionButton kind="primary" icon={<AppWindow />} action={() => api("POST", "/api/zendesk/ventana", { url })}>
                Abrir ventana e iniciar sesión
              </ActionButton>
            )}
            {again && !z.login.running && <Button onClick={() => setAgain(false)}>Volver</Button>}
          </div>
        </>
      )}
      {way === "pegar" && (
        <>
          <ol className="steps">
            <li>Abre Zendesk en tu navegador con tu sesión iniciada.</li>
            <li>
              Pulsa <kbd>F12</kbd>, entra a <b>Red</b> y recarga la página.
            </li>
            <li>
              Clic derecho en cualquier petición a Zendesk y elige <b>Copiar como cURL</b>.
            </li>
          </ol>
          <Field label="Lo que copiaste" hint="Solo se guardan las cookies de sesión de Zendesk, cifradas. El resto se descarta.">
            <textarea rows={4} value={secret} onChange={(e) => setSecret(e.target.value)} spellCheck={false} autoComplete="off" className="mono" />
          </Field>
          <div className="row">
            <ActionButton kind="primary" disabled={!secret.trim()} action={() => api("POST", "/api/zendesk/pegar", { text: secret, url }).then(() => setSecret(""))}>
              Conectar
            </ActionButton>
          </div>
        </>
      )}
      {way === "token" && (
        <>
          <p>Es la vía oficial de Zendesk y la más estable. Quien administra Zendesk crea el token en el Centro de administración, en Aplicaciones e integraciones.</p>
          <Field label="Token de acceso OAuth">
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
          </Field>
          <div className="row">
            <ActionButton kind="primary" disabled={!secret.trim()} action={() => api("POST", "/api/zendesk/token", { token: secret, url }).then(() => setSecret(""))}>
              Conectar
            </ActionButton>
          </div>
        </>
      )}
    </section>
  );
}

function DriveCard({ state }: { state: AppState }) {
  const d = state.drive;
  const [json, setJson] = useState("");
  const [change, setChange] = useState(false);
  const tone = d.state === "conectado" ? "good" : d.state === "vencida" ? "bad" : "muted";
  const setup = !d.configured || change;
  const outside = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noreferrer">
      {text} <ExternalLink />
    </a>
  );
  return (
    <section className="card">
      <div className="card-head">
        <h2>Google Drive</h2>
        <span className={"state state-" + tone}>{{ conectado: "Conectado", vencida: "Permiso vencido", "sin-conectar": "Sin conectar" }[d.state]}</span>
      </div>
      {d.state === "conectado" && !setup ? (
        <>
          <dl className="data">
            <dt>Cuenta</dt>
            <dd>{[d.account?.name, d.account?.email].filter(Boolean).join(" · ")}</dd>
            <dt>Permisos</dt>
            <dd>Leer tus archivos, y crear o actualizar solo los que cree TikZen</dd>
          </dl>
          <div className="row">
            <ActionButton kind="ghost" action={() => api("POST", "/api/drive/desconectar")}>
              Desconectar
            </ActionButton>
          </div>
        </>
      ) : setup ? (
        <>
          <p>Entras con tu cuenta en la página de Google y TikZen nunca ve tu contraseña. Google pide que cada aplicación tenga su propio cliente; se crea una sola vez y es gratis:</p>
          <ol className="steps">
            <li>Crea un proyecto en Google Cloud y {outside("https://console.cloud.google.com/apis/library/drive.googleapis.com", "activa la API de Google Drive")}.</li>
            <li>
              En {outside("https://console.cloud.google.com/auth/overview", "Google Auth Platform")}, pon un nombre y tu correo. En <b>Público</b> elige <b>Interno</b> si tu cuenta es de empresa. Si no, elige <b>Externo</b> y pulsa <b>Publicar aplicación</b>: en modo de prueba, Google
              retira el permiso cada 7 días.
            </li>
            <li>
              En {outside("https://console.cloud.google.com/auth/clients", "Clientes")}, crea uno de tipo <b>App de escritorio</b> y descarga su archivo JSON.
            </li>
          </ol>
          <Field label="Archivo JSON del cliente" hint="Se guarda cifrado en este equipo.">
            <input type="file" accept=".json,application/json" onChange={(e) => void e.target.files?.[0]?.text().then(setJson)} />
          </Field>
          <div className="row">
            <ActionButton
              kind="primary"
              disabled={!json}
              action={async () => {
                await api("PUT", "/api/drive/cliente", { json });
                setJson("");
                setChange(false);
              }}
            >
              Guardar cliente
            </ActionButton>
            {change && <Button onClick={() => setChange(false)}>Volver</Button>}
          </div>
        </>
      ) : (
        <>
          <p>Se abre la página de Google para que elijas tu cuenta y aceptes los permisos. Si avisa que la aplicación no está verificada, es normal: el cliente es tuyo.</p>
          {d.login.message && <Banner tone="bad">{d.login.message}</Banner>}
          {d.login.running && d.login.url && <Banner>Termina en la página de Google. Si no se abrió, {outside(d.login.url, "ábrela aquí")}.</Banner>}
          <div className="row wrap">
            {d.login.running ? (
              <ActionButton action={() => api("POST", "/api/drive/cancelar")}>Cancelar</ActionButton>
            ) : (
              <ActionButton kind="primary" icon={<AppWindow />} action={() => api("POST", "/api/drive/conectar")}>
                Conectar con Google
              </ActionButton>
            )}
            {!d.login.running && (
              <Button kind="ghost" onClick={() => setChange(true)}>
                Cambiar el cliente
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ProviderRow({ p, active, onState }: { p: ProviderInfo; active: boolean; onState(s: AiState): void }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [url, setUrl] = useState(p.baseUrl ?? "");
  const [models, setModels] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; tools: boolean; message: string } | null>(null);
  const toast = useToast();
  const reachable = (!p.needsKey || p.hasKey) && (!p.needsUrl || Boolean(p.baseUrl));
  const load = () =>
    api<string[]>("GET", "/api/ia/" + p.id + "/modelos").then(
      (m) => {
        setModels(m);
        setProblem(m.length ? null : p.name + " no tiene modelos disponibles.");
      },
      (e: unknown) => {
        setModels(null);
        setProblem(errText(e));
      },
    );
  useEffect(() => {
    if (open && reachable) void load();
  }, [open, reachable, p.baseUrl]);
  const save = async (body: object) => {
    setResult(null);
    onState(await api<AiState>("PUT", "/api/ia/" + p.id, body));
  };
  return (
    <li className={"provider" + (active ? " on" : "")}>
      <button type="button" className="provider-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">
          <strong>{p.name}</strong>
          <span className="meta">{p.model && p.ready ? p.model : p.hint === p.name ? "" : p.hint}</span>
        </span>
        {active ? <span className="state state-good">En uso</span> : p.ready ? <span className="state state-muted">Lista</span> : null}
        <ChevronDown className="chev" />
      </button>
      {open && (
        <div className="provider-body">
          {(p.needsUrl || p.local) && (
            <Field label="Dirección del servicio" hint={p.local ? "Déjala así si " + p.name + " corre en este equipo." : "Termina normalmente en /v1. Sirve para LM Studio, vLLM, Azure u otro servicio compatible."}>
              <span className="row">
                <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/v1" />
                <ActionButton disabled={url === (p.baseUrl ?? "")} action={() => save({ url })}>
                  Guardar
                </ActionButton>
              </span>
            </Field>
          )}
          {!p.local && (
            <Field
              label={p.needsKey ? "Clave de API" : "Clave de API (si la pide)"}
              hint={
                <>
                  {p.hasKey ? "Hay una guardada y cifrada. Escribe otra para reemplazarla. " : "Se guarda cifrada en este equipo. "}
                  {p.keyUrl && (
                    <a href={p.keyUrl} target="_blank" rel="noreferrer">
                      Obtener una clave <ExternalLink />
                    </a>
                  )}
                </>
              }
            >
              <span className="row">
                <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={p.hasKey ? "••••••••" : ""} autoComplete="off" />
                <ActionButton
                  disabled={!key.trim()}
                  action={async () => {
                    await save({ key });
                    setKey("");
                    await load();
                  }}
                >
                  Guardar
                </ActionButton>
              </span>
            </Field>
          )}
          {problem && reachable && (
            <Banner tone="warn" action={<ActionButton action={load}>Reintentar</ActionButton>}>
              {problem}
            </Banner>
          )}
          {models && models.length > 0 && (
            <Field label="Modelo">
              <select value={p.model ?? ""} onChange={(e) => void save({ model: e.target.value || null }).catch((x: unknown) => toast(errText(x), "error"))}>
                <option value="">Elige un modelo</option>
                {p.model && !models.includes(p.model) && <option value={p.model}>{p.model}</option>}
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {result && <Banner tone={!result.ok ? "bad" : result.tools ? "good" : "warn"}>{result.message}</Banner>}
          <div className="row wrap">
            {p.ready && !active && (
              <ActionButton kind="primary" icon={<Check />} action={async () => onState(await api<AiState>("POST", "/api/ia/" + p.id + "/usar"))}>
                Usar {p.name}
              </ActionButton>
            )}
            {p.ready && (
              <ActionButton
                action={async () => {
                  setResult(null);
                  setResult(await api("POST", "/api/ia/" + p.id + "/probar"));
                }}
              >
                Probar
              </ActionButton>
            )}
            {(p.hasKey || p.model) && (
              <ActionButton kind="ghost" icon={<Trash2 />} action={async () => onState(await api<AiState>("DELETE", "/api/ia/" + p.id))}>
                Quitar
              </ActionButton>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export function Connections({ state }: { state: AppState }) {
  const { data, error, reload } = useApi<AiState>("/api/ia", "estado");
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Conexiones</h1>
          <p className="sub">Tu mesa de ayuda, tu Drive y la IA que quieras usar. Todo queda cifrado en este equipo.</p>
        </div>
      </header>
      <div className="stack narrow">
        <ZendeskCard state={state} />
        <DriveCard state={state} />
        <section className="card">
          <h2>Inteligencia artificial</h2>
          <p>Configura una o varias y elige cuál usar. La suscripción de ChatGPT, Claude o Gemini no incluye la clave de API: se crea y se paga aparte.</p>
          {error && <Banner tone="bad">{error}</Banner>}
          {data ? (
            <ul className="providers">
              {data.providers.map((p) => (
                <ProviderRow key={p.id} p={p} active={data.active === p.id} onState={reload} />
              ))}
            </ul>
          ) : (
            !error && <Loading />
          )}
        </section>
        <section className="card">
          <h2>Usar TikZen desde otro asistente</h2>
          <p>
            Si ya tienes Claude Code, Cursor, VS Code u otro cliente con MCP, puede consultar tus tickets y proponer cambios con su propia IA, sin clave de API. Abre esta carpeta en el cliente: la configuración está en <code>.mcp.json</code>. Lo que proponga
            espera en Aprobaciones; ese cliente no puede aprobar.
          </p>
        </section>
      </div>
    </>
  );
}
