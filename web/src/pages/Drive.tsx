import { ExternalLink, FileText, Search, Sparkles } from "lucide-react";
import { useState } from "react";
import type { AppState, DriveFile } from "../../../shared/types.ts";
import { useApi } from "../api.ts";
import { ago, full } from "../format.ts";
import { askAssistant, go } from "../nav.ts";
import { Banner, Button, Empty, Loading } from "../ui.tsx";

const KIND: Record<string, string> = {
  "application/vnd.google-apps.document": "Documento",
  "application/vnd.google-apps.spreadsheet": "Hoja de cálculo",
  "application/vnd.google-apps.presentation": "Presentación",
  "application/pdf": "PDF",
};

function Files({ q, canAsk }: { q: string; canAsk: boolean }) {
  const { data, error, reload } = useApi<DriveFile[]>("/api/drive/archivos?q=" + encodeURIComponent(q));
  if (error)
    return (
      <Banner tone="bad" action={<Button onClick={reload}>Reintentar</Button>}>
        {error}
      </Banner>
    );
  if (!data) return <Loading label="Buscando en Drive" />;
  if (!data.length) return <Empty title="Sin archivos">{q ? "Prueba con otras palabras." : "Tu Drive está vacío."}</Empty>;
  return (
    <section className="card">
      <h2>{q ? "Resultados de “" + q + "”" : "Recientes"}</h2>
      <ul className="rows">
        {data.map((f) => (
          <li key={f.id} className="file-row">
            <FileText />
            <span className="grow">
              <span className="row-title">{f.name}</span>
              <span className="meta" title={full(f.modifiedAt)}>
                {[KIND[f.mimeType] ?? "Archivo", f.owner, "modificado " + ago(f.modifiedAt)].filter(Boolean).join(" · ")}
              </span>
            </span>
            {f.readable && (
              <Button kind="ghost" icon={<Sparkles />} disabled={!canAsk} title={canAsk ? undefined : "Conecta una IA primero"} onClick={() => askAssistant("Lee el archivo de mi Drive con id " + f.id + " y resúmelo.")}>
                Preguntar a la IA
              </Button>
            )}
            {f.url && (
              <a className="btn btn-ghost btn-icon" href={f.url} target="_blank" rel="noreferrer" aria-label={"Abrir " + f.name} title="Abrir en Drive">
                <ExternalLink />
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DrivePage({ state }: { state: AppState }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const { drive } = state;
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Drive</h1>
          <p className="sub">{drive.account ? drive.account.email : "Tus archivos de Google"}</p>
        </div>
      </header>
      {drive.state !== "conectado" ? (
        <Empty
          title={drive.state === "vencida" ? "El permiso de Google venció" : "Google Drive no está conectado"}
          action={
            <Button kind="primary" onClick={() => go("conexiones")}>
              Conectar Drive
            </Button>
          }
        >
          Sirve para buscar archivos, pedirle a la IA que los lea y guardar tu bitácora.
        </Empty>
      ) : (
        <>
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              setQ(text.trim());
            }}
          >
            <label className="search">
              <Search aria-hidden />
              <input
                type="search"
                value={text}
                placeholder="Busca por nombre o contenido y pulsa Enter"
                aria-label="Buscar en Drive"
                onChange={(e) => {
                  setText(e.target.value);
                  if (!e.target.value) setQ("");
                }}
              />
            </label>
          </form>
          <Files key={q} q={q} canAsk={state.ai !== null} />
        </>
      )}
    </>
  );
}
