import type { Notice, NoticeKind } from "../shared/types.ts";
import type { Bus } from "./bus.ts";
import type { Db } from "./db.ts";

export type NewNotice = { kind: NoticeKind; level?: Notice["level"]; title: string; body?: string; ticketId?: number | null; /** Misma clave = no se repite. */ dedupe?: string };

const toNotice = (r: Record<string, unknown>): Notice => ({
  id: Number(r.id),
  kind: r.kind as NoticeKind,
  level: r.level as Notice["level"],
  title: String(r.title),
  body: String(r.body),
  ticketId: r.ticket_id === null ? null : Number(r.ticket_id),
  createdAt: String(r.created_at),
  read: r.read_at !== null,
});

export function createNotices(db: Db, bus: Bus) {
  const { sql } = db;
  return {
    add(n: NewNotice): Notice | null {
      const row = sql
        .prepare("INSERT INTO notices(kind,level,title,body,ticket_id,dedupe,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(dedupe) DO NOTHING RETURNING *")
        .get(n.kind, n.level ?? "info", n.title, n.body ?? "", n.ticketId ?? null, n.dedupe ?? null, new Date().toISOString()) as Record<string, unknown> | undefined;
      if (!row) return null;
      const notice = toNotice(row);
      bus.emit({ type: "aviso", notice });
      return notice;
    },
    list: (limit = 200): Notice[] => (sql.prepare("SELECT * FROM notices ORDER BY id DESC LIMIT ?").all(limit) as Record<string, unknown>[]).map(toNotice),
    unread: () => (sql.prepare("SELECT count(*) n FROM notices WHERE read_at IS NULL").get() as { n: number }).n,
    /** Sin id, marca todos. */
    markRead(id?: number) {
      const now = new Date().toISOString();
      if (id === undefined) sql.prepare("UPDATE notices SET read_at=? WHERE read_at IS NULL").run(now);
      else sql.prepare("UPDATE notices SET read_at=? WHERE id=? AND read_at IS NULL").run(now, id);
      bus.emit({ type: "cambio", what: "avisos" });
    },
    /** Ya se atendió por otro lado: deja de contar como pendiente de leer. */
    settle(dedupe: string) {
      if (sql.prepare("UPDATE notices SET read_at=? WHERE dedupe=? AND read_at IS NULL").run(new Date().toISOString(), dedupe).changes) bus.emit({ type: "cambio", what: "avisos" });
    },
    /** Permite que un aviso con esta clave vuelva a salir (la situación se resolvió). */
    forget: (dedupe: string) => void sql.prepare("UPDATE notices SET dedupe=NULL WHERE dedupe=?").run(dedupe),
  };
}
export type Notices = ReturnType<typeof createNotices>;
