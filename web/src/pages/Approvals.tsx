import { useState } from "react";
import type { Proposal } from "../../../shared/types.ts";
import { useApi } from "../api.ts";
import { ProposalCard } from "../Proposal.tsx";
import { Banner, Empty, Loading, Segmented } from "../ui.tsx";

export function Approvals() {
  const [tab, setTab] = useState<"pendientes" | "todas">("pendientes");
  const { data, error } = useApi<Proposal[]>("/api/propuestas?ver=" + tab, "propuestas");
  const list = tab === "todas" ? data?.filter((p) => p.status !== "pendiente" && p.status !== "incierta" && p.status !== "aplicando") : data;
  return (
    <>
      <header className="head">
        <div className="grow">
          <h1>Aprobaciones</h1>
          <p className="sub">Nada llega a Zendesk ni a tu bitácora desde la IA sin pasar por aquí.</p>
        </div>
        <Segmented
          label="Qué ver"
          value={tab}
          onChange={setTab}
          options={[
            ["pendientes", "Pendientes"],
            ["todas", "Historial"],
          ]}
        />
      </header>
      {error && <Banner tone="bad">{error}</Banner>}
      {!list ? (
        !error && <Loading />
      ) : list.length ? (
        <div className="stack narrow">
          {list.map((p) => (
            <ProposalCard key={p.id} proposal={p} />
          ))}
        </div>
      ) : (
        <Empty title={tab === "pendientes" ? "No hay nada por aprobar" : "Todavía no has decidido nada"}>
          {tab === "pendientes" ? "Cuando prepares un cambio o la IA proponga uno, lo revisas aquí." : "Aquí queda lo que apruebas y rechazas."}
        </Empty>
      )}
    </>
  );
}
