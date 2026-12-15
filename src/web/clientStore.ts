import { openDB, type IDBPDatabase } from "idb";
import { newId, type InkPageRec, type Topic } from "../core/types";

/** `dirty` = 1 means changed locally and not yet pushed. Sync (phase 5) clears it. */
export type StoredTopic = Topic & { dirty: 0 | 1 };
export type StoredInkPage = InkPageRec & { dirty: 0 | 1 };

export type ClientStore = Awaited<ReturnType<typeof openClientStore>>;

export async function openClientStore(opts: { name?: string; now?: () => number } = {}) {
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
    getInkPage: (id: string): Promise<StoredInkPage | undefined> => db.get("inkPages", id),
    async listInkPages(topicId: string): Promise<StoredInkPage[]> {
      const all: StoredInkPage[] = await db.getAllFromIndex("inkPages", "byTopic", topicId);
      return all.sort((a, b) => a.order - b.order);
    },
  };
}
