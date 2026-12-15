import { DatabaseSync } from "node:sqlite";
import { assertCanWrite } from "../core/ownership";
import type { AttachmentMeta, Change, Entity, InkPageRec, Owner, TextBlock, Topic } from "../core/types";

export type ServerDb = ReturnType<typeof openServerDb>;

export function openServerDb(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS topics (id TEXT PRIMARY KEY, title TEXT, updated_at INTEGER, deleted INTEGER);
    CREATE TABLE IF NOT EXISTS ink_pages (id TEXT PRIMARY KEY, topic_id TEXT, page_order INTEGER, strokes BLOB, version INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS text_blocks (id TEXT PRIMARY KEY, topic_id TEXT, owner TEXT, content TEXT, version INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS attachments (hash TEXT PRIMARY KEY, kind TEXT, name TEXT, size INTEGER);
    -- AUTOINCREMENT so a seq is never reused, even after rows are removed
    CREATE TABLE IF NOT EXISTS change_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT, entity_id TEXT);
  `);

  /** Runs the write and appends a change_log row in one transaction; returns the new seq. */
  function write(entity: Entity, entityId: string, fn: () => void): number {
    db.exec("BEGIN");
    try {
      fn();
      const r = db.prepare("INSERT INTO change_log (entity, entity_id) VALUES (?, ?)").run(entity, entityId);
      db.exec("COMMIT");
      return Number(r.lastInsertRowid);
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  return {
    close: () => db.close(),
    raw: db,

    upsertTopic: (t: Topic) =>
      write("topic", t.id, () =>
        db.prepare("INSERT OR REPLACE INTO topics VALUES (?, ?, ?, ?)").run(t.id, t.title, t.updatedAt, t.deleted ? 1 : 0)),
    upsertInkPage: (p: InkPageRec, role?: Owner) => {
      if (role) assertCanWrite(role, { kind: "ink_page" });
      return write("ink_page", p.id, () =>
        db.prepare("INSERT OR REPLACE INTO ink_pages VALUES (?, ?, ?, ?, ?, ?)").run(p.id, p.topicId, p.order, p.strokes, p.version, p.updatedAt));
    },
    /** `role` is who is writing (from the pairing token). Omit it only for trusted internal writes. */
    upsertTextBlock: (b: TextBlock, role?: Owner) => {
      if (role) assertCanWrite(role, { kind: "text_block", owner: b.owner });
      return write("text_block", b.id, () =>
        db.prepare("INSERT OR REPLACE INTO text_blocks VALUES (?, ?, ?, ?, ?, ?)").run(b.id, b.topicId, b.owner, JSON.stringify(b.content), b.version, b.updatedAt));
    },
    addAttachment: (a: AttachmentMeta) =>
      write("attachment", a.hash, () =>
        db.prepare("INSERT OR REPLACE INTO attachments VALUES (?, ?, ?, ?)").run(a.hash, a.kind, a.name, a.size)),

    lastSeq(): number {
      const r = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'change_log'").get() as { seq: number } | undefined;
      return r?.seq ?? 0;
    },
    changesSince(seq: number, limit = 1000): Change[] {
      const rows = db.prepare("SELECT seq, entity, entity_id FROM change_log WHERE seq > ? ORDER BY seq LIMIT ?").all(seq, limit) as {
        seq: number; entity: Entity; entity_id: string;
      }[];
      return rows.map((r) => ({ seq: r.seq, entity: r.entity, entityId: r.entity_id }));
    },
    listTopics(): Topic[] {
      const rows = db.prepare("SELECT * FROM topics WHERE deleted = 0 ORDER BY updated_at DESC").all() as {
        id: string; title: string; updated_at: number; deleted: number;
      }[];
      return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at, deleted: !!r.deleted }));
    },
    getInkPage(id: string): InkPageRec | undefined {
      const r = db.prepare("SELECT * FROM ink_pages WHERE id = ?").get(id) as
        | { id: string; topic_id: string; page_order: number; strokes: Uint8Array; version: number; updated_at: number }
        | undefined;
      return r && { id: r.id, topicId: r.topic_id, order: r.page_order, strokes: new Uint8Array(r.strokes), version: r.version, updatedAt: r.updated_at };
    },
  };
}
