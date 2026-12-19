import { openDB, type IDBPDatabase } from "idb";
import { appendLog, type SyncLogEntry } from "./syncLog";
import { sha256Hex } from "../core/hash";
import { assertCanWrite } from "../core/ownership";
import { newId, type AttachmentMeta, type Folder, type InkPageRec, type Owner, type TextBlock, type Topic } from "../core/types";

/** `dirty` = 1 means changed locally and not yet pushed. Sync (phase 5) clears it. */
export type StoredTopic = Topic & { dirty: 0 | 1 };
export type StoredInkPage = InkPageRec & { dirty: 0 | 1 };
export type StoredTextBlock = TextBlock & { dirty: 0 | 1 };

export type StoredAttachment = AttachmentMeta & { dirty: 0 | 1; /** when this device first stored the file, for the monthly growth figure */ addedAt?: number };
export type StoredOverlay = { id: string; attachmentHash: string; pageNo: number; strokes: Uint8Array; version: number; updatedAt: number; dirty: 0 | 1 };

const EMPTY_DOC = { type: "doc", content: [{ type: "paragraph" }] };
/** Same id on every device, so two devices creating a topic's blocks never make duplicates. */
export const textBlockId = (topicId: string, owner: Owner) => `${topicId}:${owner}`;

export type ClientStore = Awaited<ReturnType<typeof openClientStore>>;

export async function openClientStore(opts: { name?: string; now?: () => number; role?: Owner } = {}) {
  const now = opts.now ?? Date.now;
  const db: IDBPDatabase = await openDB(opts.name ?? "notes", 2, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore("topics", { keyPath: "id" });
        d.createObjectStore("inkPages", { keyPath: "id" }).createIndex("byTopic", "topicId");
        d.createObjectStore("textBlocks", { keyPath: "id" }).createIndex("byTopic", "topicId");
        d.createObjectStore("attachments", { keyPath: "hash" });
        d.createObjectStore("meta");
      }
      if (oldVersion < 2) {
        // file bytes live apart from the metadata, so listing attachments never loads the files
        d.createObjectStore("attachmentData");
        d.createObjectStore("attachmentRefs", { keyPath: "id" }).createIndex("byTopic", "topicId");
        d.createObjectStore("pdfOverlays", { keyPath: "id" });
      }
    },
  });

  return {
    db,
    role: opts.role,
    close: () => db.close(),

    async createTopic(title: string): Promise<StoredTopic> {
      const t: StoredTopic = { id: newId(), title, updatedAt: now(), deleted: false, dirty: 1 };
      await db.put("topics", t);
      return t;
    },
    async getTopic(id: string): Promise<StoredTopic | undefined> {
      const t = await db.get("topics", id);
      return t && !t.deleted ? t : undefined;
    },
    async listTopics(): Promise<StoredTopic[]> {
      const all: StoredTopic[] = await db.getAll("topics");
      return all.filter((t) => !t.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async renameTopic(id: string, title: string): Promise<StoredTopic> {
      const t: StoredTopic | undefined = await db.get("topics", id);
      if (!t || t.deleted) throw new Error(`topic ${id} not found`);
      const next = { ...t, title, updatedAt: now(), dirty: 1 as const };
      await db.put("topics", next);
      return next;
    },
    async moveTopic(id: string, folder: Folder): Promise<void> {
      const t: StoredTopic | undefined = await db.get("topics", id);
      if (t && !t.deleted && (t.folder ?? "main") !== folder) await db.put("topics", { ...t, folder, updatedAt: now(), dirty: 1 });
    },
    /** Soft delete, so the deletion can be pushed to the laptop. */
    async deleteTopic(id: string): Promise<void> {
      const t: StoredTopic | undefined = await db.get("topics", id);
      if (t) await db.put("topics", { ...t, deleted: true, updatedAt: now(), dirty: 1 });
    },

    async putInkPage(p: { id?: string; topicId: string; order: number; strokes: Uint8Array }): Promise<StoredInkPage> {
      const tx = db.transaction("inkPages", "readwrite");
      const prev: StoredInkPage | undefined = p.id ? await tx.store.get(p.id) : undefined;
      const rec: StoredInkPage = {
        id: p.id ?? newId(),
        topicId: p.topicId,
        order: p.order,
        strokes: p.strokes,
        version: (prev?.version ?? 0) + 1,
        updatedAt: now(),
        dirty: 1,
      };
      await tx.store.put(rec);
      await tx.done;
      return rec;
    },
    /** Creates the laptop and tablet block if missing. Placeholders are version 0 and clean, so they are never pushed. */
    async ensureTextBlocks(topicId: string): Promise<void> {
      const tx = db.transaction("textBlocks", "readwrite");
      for (const owner of ["laptop", "tablet"] as const) {
        const id = textBlockId(topicId, owner);
        if (!(await tx.store.get(id))) {
          const b: StoredTextBlock = { id, topicId, owner, content: EMPTY_DOC, version: 0, updatedAt: now(), dirty: 0 };
          await tx.store.put(b);
        }
      }
      await tx.done;
    },
    getTextBlock: (topicId: string, owner: Owner): Promise<StoredTextBlock | undefined> => db.get("textBlocks", textBlockId(topicId, owner)),
    listTextBlocks: (topicId: string): Promise<StoredTextBlock[]> => db.getAllFromIndex("textBlocks", "byTopic", topicId),
    async putTextBlock(topicId: string, owner: Owner, content: unknown): Promise<StoredTextBlock> {
      if (opts.role) assertCanWrite(opts.role, { kind: "text_block", owner });
      const id = textBlockId(topicId, owner);
      const prev: StoredTextBlock | undefined = await db.get("textBlocks", id);
      // Markdown blocks carry `base`, the text the edit started from. Until it is pushed, that stays the laptop's text.
      const md = content as { md?: string; base?: string };
      if (typeof md?.md === "string" && prev?.dirty) content = { md: md.md, base: (prev.content as { base?: string }).base };
      const b: StoredTextBlock = { id, topicId, owner, content, version: (prev?.version ?? 0) + 1, updatedAt: now(), dirty: 1 };
      await db.put("textBlocks", b);
      return b;
    },

    /** Same bytes give the same hash, so a duplicate file is stored once. */
    async putAttachment(a: { kind: AttachmentMeta["kind"]; name: string; bytes: Uint8Array }): Promise<StoredAttachment> {
      const hash = await sha256Hex(a.bytes);
      const have: StoredAttachment | undefined = await db.get("attachments", hash);
      if (have) return have;
      const meta: StoredAttachment = { hash, kind: a.kind, name: a.name, size: a.bytes.length, dirty: 1, addedAt: now() };
      const tx = db.transaction(["attachments", "attachmentData"], "readwrite");
      await tx.objectStore("attachments").put(meta);
      await tx.objectStore("attachmentData").put(a.bytes, hash);
      await tx.done;
      return meta;
    },
    async getAttachment(hash: string): Promise<(StoredAttachment & { bytes: Uint8Array }) | undefined> {
      const meta: StoredAttachment | undefined = await db.get("attachments", hash);
      const bytes: Uint8Array | undefined = await db.get("attachmentData", hash);
      return meta && bytes ? { ...meta, bytes } : undefined;
    },
    listAttachments: (): Promise<StoredAttachment[]> => db.getAll("attachments"),
    async linkAttachment(topicId: string, hash: string): Promise<void> {
      const id = `${topicId}:${hash}`;
      if (!(await db.get("attachmentRefs", id))) await db.put("attachmentRefs", { id, topicId, hash, dirty: 1 });
    },
    async listTopicAttachments(topicId: string): Promise<StoredAttachment[]> {
      const refs: { hash: string }[] = await db.getAllFromIndex("attachmentRefs", "byTopic", topicId);
      const metas = await Promise.all(refs.map((r) => db.get("attachments", r.hash)));
      return metas.filter(Boolean);
    },
    async putOverlay(attachmentHash: string, pageNo: number, strokes: Uint8Array): Promise<StoredOverlay> {
      const id = `${attachmentHash}:${pageNo}`;
      const prev: StoredOverlay | undefined = await db.get("pdfOverlays", id);
      const o: StoredOverlay = { id, attachmentHash, pageNo, strokes, version: (prev?.version ?? 0) + 1, updatedAt: now(), dirty: 1 };
      await db.put("pdfOverlays", o);
      return o;
    },
    getOverlay: (attachmentHash: string, pageNo: number): Promise<StoredOverlay | undefined> => db.get("pdfOverlays", `${attachmentHash}:${pageNo}`),

    /** Recent sync results, trimmed to the latest 200. */
    async logSync(e: SyncLogEntry): Promise<void> {
      const tx = db.transaction("meta", "readwrite");
      const log: SyncLogEntry[] = (await tx.store.get("syncLog")) ?? [];
      await tx.store.put(appendLog(log, e), "syncLog");
      await tx.done;
    },
    async getSyncLog(): Promise<SyncLogEntry[]> { return (await db.get("meta", "syncLog")) ?? []; },

    async getCursor(): Promise<number> { return (await db.get("meta", "cursor")) ?? 0; },
    setCursor: (n: number) => db.put("meta", n, "cursor"),

    countInkPages: (topicId: string): Promise<number> => db.countFromIndex("inkPages", "byTopic", topicId),
    getInkPage: (id: string): Promise<StoredInkPage | undefined> => db.get("inkPages", id),
    async listInkPages(topicId: string): Promise<StoredInkPage[]> {
      const all: StoredInkPage[] = await db.getAllFromIndex("inkPages", "byTopic", topicId);
      return all.sort((a, b) => a.order - b.order);
    },
  };
}
