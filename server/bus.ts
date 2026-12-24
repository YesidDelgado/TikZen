import { EventEmitter } from "node:events";
import type { Notice } from "../shared/types.ts";

/** Avisos internos que la interfaz recibe en vivo. */
export type BusEvent = { type: "cambio"; what: "tickets" | "propuestas" | "avisos" | "estado" | "bitacora" | "chat" | "gestion" | "recordatorios" } | { type: "aviso"; notice: Notice };

export type Bus = { emit(e: BusEvent): void; on(fn: (e: BusEvent) => void): () => void };

export function createBus(): Bus {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(100);
  return {
    emit: (e) => void emitter.emit("e", e),
    on(fn) {
      emitter.on("e", fn);
      return () => void emitter.off("e", fn);
    },
  };
}
