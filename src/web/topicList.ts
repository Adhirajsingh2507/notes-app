import type { Folder } from "../core/types";
import type { ClientStore } from "./clientStore";

export type TopicSummary = { id: string; title: string; updatedAt: number; pageCount: number; folder: Folder };

/** Counts pages with an index lookup. It never reads or decodes the ink bytes, so the list opens fast. */
export async function topicSummaries(store: ClientStore): Promise<TopicSummary[]> {
  const topics = await store.listTopics();
  return Promise.all(topics.map(async (t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt, pageCount: await store.countInkPages(t.id), folder: t.folder ?? "main" })));
}
