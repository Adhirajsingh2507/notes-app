import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { toB64 } from "../core/b64";
import { assertCanWrite } from "../core/ownership";
import type { AttachmentMeta, AttachmentRef, Change, Entity, InkPageRec, Owner, PdfOverlayRec, TextBlock, Topic } from "../core/types";

export type ServerDb = ReturnType<typeof openServerDb>;
export type Device = { id: string; role: Owner; name: string; createdAt: number; lastSeen: number | null };

/** Only the hash is stored, so a copy of the database or of a backup holds no usable token. */
const hashToken = (token: string) => "sha256:" + createHash("sha256").update(token).digest("hex");
const HASH_AT = "sha256:".length;

export function openServerDb(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS topics (id TEXT PRIMARY KEY, title TEXT, updated_at INTEGER, deleted INTEGER);
    CREATE TABLE IF NOT EXISTS ink_pages (id TEXT PRIMARY KEY, topic_id TEXT, page_order INTEGER, strokes BLOB, version INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS text_blocks (id TEXT PRIMARY KEY, topic_id TEXT, owner TEXT, content TEXT, version INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS attachments (hash TEXT PRIMARY KEY, kind TEXT, name TEXT, size INTEGER);
    CREATE TABLE IF NOT EXISTS pdf_overlays (id TEXT PRIMARY KEY, attachment_hash TEXT, page_no INTEGER, strokes BLOB, version INTEGER, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS attachment_refs (id TEXT PRIMARY KEY, topic_id TEXT, hash TEXT);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS devices (token TEXT PRIMARY KEY, role TEXT, name TEXT, created_at INTEGER);
    -- AUTOINCREMENT so a seq is never reused, even after rows are removed
    CREATE TABLE IF NOT EXISTS change_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT, entity_id TEXT);
  `);
  // databases made before folders existed
  if (!db.prepare("PRAGMA table_info(topics)").all().some((c) => c.name === "folder")) db.exec("ALTER TABLE topics ADD COLUMN folder TEXT NOT NULL DEFAULT 'main'");

  // databases made before tokens were hashed: hash them in place, so paired devices stay paired
  if (!db.prepare("PRAGMA table_info(devices)").all().some((c) => c.name === "last_seen")) db.exec("ALTER TABLE devices ADD COLUMN last_seen INTEGER");
  for (const r of db.prepare("SELECT token FROM devices WHERE token NOT LIKE 'sha256:%'").all() as { token: string }[])
    db.prepare("UPDATE devices SET token = ? WHERE token = ?").run(hashToken(r.token), r.token);

  const setEpoch = () => {
    const e = randomBytes(8).toString("hex");
    db.prepare("INSERT OR REPLACE INTO meta VALUES (?, ?)").run("epoch", e);
    return e;
  };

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
        db.prepare("INSERT OR REPLACE INTO topics VALUES (?, ?, ?, ?, ?)").run(t.id, t.title, t.updatedAt, t.deleted ? 1 : 0, t.folder ?? "main")),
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

    upsertOverlay: (o: PdfOverlayRec, role?: Owner) => {
      if (role) assertCanWrite(role, { kind: "ink_page" });
      return write("pdf_overlay", o.id, () =>
        db.prepare("INSERT OR REPLACE INTO pdf_overlays VALUES (?, ?, ?, ?, ?, ?)").run(o.id, o.attachmentHash, o.pageNo, o.strokes, o.version, o.updatedAt));
    },
    upsertAttachmentRef: (r: AttachmentRef) =>
      write("attachment_ref", r.id, () => db.prepare("INSERT OR REPLACE INTO attachment_refs VALUES (?, ?, ?)").run(r.id, r.topicId, r.hash)),

    /** A device is allowed in by a token. The token decides its role, never the request body. */
    addDevice(role: Owner, name: string): string {
      const token = randomBytes(24).toString("hex");
      db.prepare("INSERT INTO devices (token, role, name, created_at) VALUES (?, ?, ?, ?)").run(hashToken(token), role, name, Date.now());
      return token;
    },
    roleForToken(token: string): Owner | undefined {
      const h = hashToken(token);
      const r = db.prepare("SELECT role, last_seen FROM devices WHERE token = ?").get(h) as { role: Owner; last_seen: number | null } | undefined;
      if (r && Date.now() - (r.last_seen ?? 0) > 60_000) db.prepare("UPDATE devices SET last_seen = ? WHERE token = ?").run(Date.now(), h);
      return r?.role;
    },
    listDevices(): Device[] {
      return (db.prepare("SELECT * FROM devices ORDER BY created_at").all() as { token: string; role: Owner; name: string; created_at: number; last_seen: number | null }[])
        .map((r) => ({ id: r.token.slice(HASH_AT, HASH_AT + 8), role: r.role, name: r.name, createdAt: r.created_at, lastSeen: r.last_seen }));
    },
    /** Takes effect on the device's next request, without restarting the server. */
    revokeDevice(id: string): boolean {
      if (!/^[0-9a-f]{8}$/.test(id)) return false;
      return Number(db.prepare("DELETE FROM devices WHERE substr(token, ?, 8) = ?").run(HASH_AT + 1, id).changes) > 0;
    },

    /** The current record for a change, in the JSON shape sent over the wire (bytes as base64). */
    getRecord(entity: Entity, id: string): Record<string, unknown> | null {
      const one = (sql: string) => db.prepare(sql).get(id) as Record<string, unknown> | undefined;
      if (entity === "topic") { const r = one("SELECT * FROM topics WHERE id = ?"); return r ? { id: r.id, title: r.title, updatedAt: r.updated_at, deleted: !!r.deleted, folder: r.folder } : null; }
      if (entity === "ink_page") { const r = one("SELECT * FROM ink_pages WHERE id = ?"); return r ? { id: r.id, topicId: r.topic_id, order: r.page_order, strokes: toB64(new Uint8Array(r.strokes as Uint8Array)), version: r.version, updatedAt: r.updated_at } : null; }
      if (entity === "text_block") { const r = one("SELECT * FROM text_blocks WHERE id = ?"); return r ? { id: r.id, topicId: r.topic_id, owner: r.owner, content: JSON.parse(r.content as string), version: r.version, updatedAt: r.updated_at } : null; }
      if (entity === "pdf_overlay") { const r = one("SELECT * FROM pdf_overlays WHERE id = ?"); return r ? { id: r.id, attachmentHash: r.attachment_hash, pageNo: r.page_no, strokes: toB64(new Uint8Array(r.strokes as Uint8Array)), version: r.version, updatedAt: r.updated_at } : null; }
      if (entity === "attachment_ref") { const r = one("SELECT * FROM attachment_refs WHERE id = ?"); return r ? { id: r.id, topicId: r.topic_id, hash: r.hash } : null; }
      const r = one("SELECT * FROM attachments WHERE hash = ?");
      return r ? { hash: r.hash, kind: r.kind, name: r.name, size: r.size } : null;
    },

    /** Identifies this copy of the data. A restore changes it, which tells devices to resend and reread everything. */
    getEpoch(): string {
      const r = db.prepare("SELECT value FROM meta WHERE key = ?").get("epoch") as { value: string } | undefined;
      if (r) return r.value;
      return setEpoch();
    },
    resetEpoch: () => setEpoch(),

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
