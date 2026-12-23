/** Navegación por la dirección (#/pagina/id): atrás, adelante y recargar funcionan. */
import { useSyncExternalStore } from "react";

export type Page = "inicio" | "tablero" | "drive" | "tickets" | "aprobaciones" | "asistente" | "avisos" | "bitacora" | "conexiones" | "ajustes";
const PAGES: Page[] = ["inicio", "tablero", "drive", "tickets", "aprobaciones", "asistente", "avisos", "bitacora", "conexiones", "ajustes"];

export function go(page: Page, id?: number | null) {
  location.hash = "#/" + page + (id ? "/" + id : "");
}
export function useRoute(): { page: Page; id: number | null } {
  const hash = useSyncExternalStore(
    (f) => {
      addEventListener("hashchange", f);
      return () => removeEventListener("hashchange", f);
    },
    () => location.hash,
  );
  const [, page, id] = hash.split("/");
  return { page: PAGES.includes(page as Page) ? (page as Page) : "inicio", id: /^\d+$/.test(id ?? "") ? Number(id) : null };
}

/** Mensaje que otra pantalla deja listo para el asistente. */
let draft: string | null = null;
export function askAssistant(text: string) {
  draft = text;
  go("asistente");
}
export function takeDraft(): string | null {
  const d = draft;
  draft = null;
  return d;
}
