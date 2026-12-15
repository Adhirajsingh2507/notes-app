import { openDB, type IDBPDatabase } from "idb";
import { assertCanWrite } from "../core/ownership";
import { newId, type InkPageRec, type Owner, type TextBlock, type Topic } from "../core/types";

/** `dirty` = 1 means changed locally and not yet pushed. Sync (phase 5) clears it. */
export type StoredTopic = Topic & { dirty: 0 | 1 };
export type StoredInkPage = InkPageRec & { dirty: 0 | 1 };
export type StoredTextBlock = TextBlock & { dirty: 0 | 1 };

const EMPTY_DOC = { type: "doc", content: [{ type: "paragraph" }] };
/** Same id on every device, so two devices creating a topic's blocks never make duplicates. */
export const textBlockId = (topicId: string, owner: Owner) => `${topicId}:${owner}`;

export type ClientStore = Awaited<ReturnType<typeof openClientStore>>;

export async function openClientStore(opts: { name?: string; now?: () => number; role?: Owner } = {}) {
  const now = opts.now ?? Date.now;
  const db: IDBPDatabase = await openDB(opts.name ?? "notes", 1, {
    upgrade(d) {
      d.createObjectStore("topics", { keyPath: "id" });
      d.createObjectStore("inkPages", { keyPath: "id" }).createIndex("byTopic", "topicId");
      d.createObjectStore("textBlocks", { keyPath: "id" }).createIndex("byTopic", "topicId");
      d.createObjectStore("attachments", { keyPath: "hash" });
      d.createObjectStore("meta");
    },
  });

  return {
    db,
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
      const b: StoredTextBlock = { id, topicId, owner, content, version: (prev?.version ?? 0) + 1, updatedAt: now(), dirty: 1 };
      await db.put("textBlocks", b);
      return b;
    },

    getInkPage: (id: string): Promise<StoredInkPage | undefined> => db.get("inkPages", id),
    async listInkPages(topicId: string): Promise<StoredInkPage[]> {
      const all: StoredInkPage[] = await db.getAllFromIndex("inkPages", "byTopic", topicId);
      return all.sort((a, b) => a.order - b.order);
    },
  };
}
