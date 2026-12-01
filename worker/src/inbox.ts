import { DurableObject } from "cloudflare:workers";
import type { Failure } from "./event";

type Role = "reader" | "writer";
export const EVENT_LIMIT = 100;

/** Each instance has an independent SQLite database and two role-bound capabilities. */
export class FailureInbox extends DurableObject {
  initialize(reader: string, writer: string) {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put("reader", reader);
      this.ctx.storage.kv.put("writer", writer);
      this.ctx.storage.sql.exec(`CREATE TABLE events (
        id TEXT NOT NULL UNIQUE, tool TEXT NOT NULL, profile TEXT NOT NULL,
        code TEXT, agent TEXT, createdAt TEXT NOT NULL
      )`);
    });
  }

  allows(role: Role, digest: string) {
    return this.ctx.storage.kv.get<string>(role) === digest;
  }

  append(writer: string, event: Failure) {
    if (!this.allows("writer", writer)) return null;
    return this.ctx.storage.transactionSync(() => {
      const { id, tool, profile, code, agent } = event;
      const added = this.ctx.storage.sql.exec(
        "INSERT INTO events VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING RETURNING id",
        id, tool, profile, code ?? null, agent ?? null, new Date().toISOString()
      ).toArray();
      if (added.length) {
        this.ctx.storage.sql.exec(
          "DELETE FROM events WHERE rowid <= (SELECT rowid FROM events ORDER BY rowid DESC LIMIT 1 OFFSET ?)",
          EVENT_LIMIT
        );
      }
      return { id, stored: added.length > 0 };
    });
  }

  list(reader: string) {
    if (!this.allows("reader", reader)) return null;
    const rows = this.ctx.storage.sql.exec<{
      id: string; tool: string; profile: string; code: string | null; agent: string | null; createdAt: string;
    }>("SELECT * FROM events ORDER BY rowid DESC LIMIT ?", EVENT_LIMIT).toArray();
    return { events: rows.map(({ code, agent, ...rest }) => ({
      ...rest, ...(code === null ? {} : { code }), ...(agent === null ? {} : { agent }),
    })) };
  }

  async revoke(reader: string) {
    if (!this.allows("reader", reader)) return false;
    await this.ctx.storage.deleteAll();
    return true;
  }
}
