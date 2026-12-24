import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AuditEntry, Settings, Ticket } from "../shared/types.ts";
import type { Sealer } from "./vault.ts";

const MIGRATIONS = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE secrets (name TEXT PRIMARY KEY, sealed TEXT NOT NULL) STRICT;
  CREATE TABLE tickets (id INTEGER PRIMARY KEY, data TEXT NOT NULL, active INTEGER NOT NULL, updated_at TEXT NOT NULL) STRICT;
  CREATE TABLE notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, level TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    ticket_id INTEGER, dedupe TEXT UNIQUE, created_at TEXT NOT NULL, read_at TEXT
  ) STRICT;
  CREATE TABLE proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ticket_id INTEGER NOT NULL, subject TEXT NOT NULL, title TEXT NOT NULL,
    reason TEXT NOT NULL, source TEXT NOT NULL, conversation_id INTEGER, status TEXT NOT NULL, changes TEXT NOT NULL, before TEXT NOT NULL,
    preview TEXT NOT NULL, hash TEXT NOT NULL, result TEXT, created_at TEXT NOT NULL, decided_at TEXT
  ) STRICT;
  CREATE INDEX proposals_status ON proposals(status);
  CREATE TABLE log_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, sprint TEXT NOT NULL, fecha_gestion TEXT NOT NULL,
    fecha_inicio TEXT NOT NULL, fecha_fin TEXT NOT NULL, responsable TEXT NOT NULL, requerimiento TEXT NOT NULL,
    area TEXT NOT NULL, observacion TEXT NOT NULL, estado TEXT NOT NULL
  ) STRICT;
  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, read_grant INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    provider TEXT, sealed TEXT NOT NULL
  ) STRICT;
  CREATE INDEX messages_conversation ON messages(conversation_id, id);
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, ticket_id INTEGER
  ) STRICT;
  `,
];

export const DEFAULT_SETTINGS: Settings = {
  permission: "siempre",
  redact: true,
  scope: "mios",
  viewId: null,
  everyMinutes: 3,
  slaMinutes: 60,
  staleDays: 3,
  managedDays: 3,
  sprint: "",
  area: "DOCUM DATA",
};

export type Db = ReturnType<typeof openDb>;

export function openDb(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(path.join(dataDir, "docum.db"));
  sql.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const version = (sql.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (version > MIGRATIONS.length) throw new Error("Estos datos son de una versión más nueva de TikZen. Actualiza la aplicación.");
  for (let v = version; v < MIGRATIONS.length; v++) {
    sql.exec("BEGIN");
    try {
      sql.exec(MIGRATIONS[v]);
      sql.exec("PRAGMA user_version=" + (v + 1));
      sql.exec("COMMIT");
    } catch (e) {
      sql.exec("ROLLBACK");
      throw e;
    }
  }

  const getSetting = <T>(key: string): T | null => {
    const row = sql.prepare("SELECT value FROM settings WHERE key=?").get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : null;
  };
  const setSetting = (key: string, value: unknown) =>
    void sql.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value));

  return {
    sql,
    close: () => sql.close(),
    getSetting,
    setSetting,
    settings: (): Settings => ({ ...DEFAULT_SETTINGS, ...getSetting<Partial<Settings>>("ajustes") }),
    saveSettings: (s: Settings) => setSetting("ajustes", s),
    hasSealedData: () => Boolean(sql.prepare("SELECT 1 FROM secrets UNION ALL SELECT 1 FROM messages LIMIT 1").get()),

    tickets(): Ticket[] {
      return (sql.prepare("SELECT data FROM tickets ORDER BY updated_at DESC").all() as { data: string }[]).map((r) => JSON.parse(r.data) as Ticket);
    },
    ticket(id: number): Ticket | null {
      const row = sql.prepare("SELECT data FROM tickets WHERE id=?").get(id) as { data: string } | undefined;
      return row ? (JSON.parse(row.data) as Ticket) : null;
    },
    saveTicket(t: Ticket) {
      sql
        .prepare("INSERT INTO tickets(id,data,active,updated_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, active=excluded.active, updated_at=excluded.updated_at")
        .run(t.id, JSON.stringify(t), t.status === "solved" || t.status === "closed" ? 0 : 1, t.updatedAt);
    },
    removeTicket: (id: number) => void sql.prepare("DELETE FROM tickets WHERE id=?").run(id),
    clearTickets: () => sql.exec("DELETE FROM tickets"),

    audit(actor: AuditEntry["actor"], action: string, detail = "", ticketId: number | null = null) {
      sql.prepare("INSERT INTO audit(at,actor,action,detail,ticket_id) VALUES(?,?,?,?,?)").run(new Date().toISOString(), actor, action, detail.slice(0, 500), ticketId);
    },
    auditList(limit = 200): AuditEntry[] {
      return (sql.prepare("SELECT * FROM audit ORDER BY id DESC LIMIT ?").all(limit) as Record<string, unknown>[]).map((r) => ({
        id: Number(r.id),
        at: String(r.at),
        actor: r.actor as AuditEntry["actor"],
        action: String(r.action),
        detail: String(r.detail),
        ticketId: r.ticket_id === null ? null : Number(r.ticket_id),
      }));
    },
  };
}

export type Secrets = { get(name: string): string | null; set(name: string, value: string): void; delete(name: string): void };

export function createSecrets(db: Db, sealer: Sealer): Secrets {
  return {
    get(name) {
      const row = db.sql.prepare("SELECT sealed FROM secrets WHERE name=?").get(name) as { sealed: string } | undefined;
      return row ? sealer.open("secreto:" + name, row.sealed) : null;
    },
    set(name, value) {
      db.sql.prepare("INSERT INTO secrets(name,sealed) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET sealed=excluded.sealed").run(name, sealer.seal("secreto:" + name, value));
    },
    delete: (name) => void db.sql.prepare("DELETE FROM secrets WHERE name=?").run(name),
  };
}
