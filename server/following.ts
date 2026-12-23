/**
 * Tickets que la persona marcó con “Seguir”. Es una lista de este equipo: no usa los seguidores de Zendesk ni cambia
 * el ticket. Guarda solo los números, aparte para cada cuenta, y por eso se conserva al desconectar.
 */
import type { Bus } from "./bus.ts";
import type { Connection } from "./connection.ts";
import type { Db } from "./db.ts";
import { AppError } from "./errors.ts";

export const MAX_FOLLOWING = 200;

export function createFollowing(deps: { db: Db; bus: Bus; connection: Connection }) {
  const { db, bus, connection } = deps;
  const key = () => "tickets.siguiendo:" + connection.status().baseUrl + ":" + connection.user().id;
  const list = (): number[] => db.getSetting<number[]>(key()) ?? [];
  return {
    /** Lo último que se marcó, primero. Vacío si no hay cuenta conectada. */
    list: (): number[] => (connection.status().user ? list() : []),
    set(id: number, on: boolean): number[] {
      if (on && connection.user().role === "end-user") throw new AppError("Hace falta una cuenta de agente para seguir tickets.");
      const others = list().filter((x) => x !== id);
      if (on && others.length >= MAX_FOLLOWING) throw new AppError("Ya sigues " + MAX_FOLLOWING + " tickets. Deja de seguir alguno primero.");
      const next = on ? [id, ...others] : others;
      db.setSetting(key(), next);
      bus.emit({ type: "cambio", what: "tickets" });
      return next;
    },
  };
}
