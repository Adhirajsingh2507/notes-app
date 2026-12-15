import type { Page } from "../core/ink";
import { decodePage } from "../core/ink";
import type { InkEditor } from "../core/inkEditor";
import type { ClientStore, StoredInkPage } from "./clientStore";

/**
 * A blank page that was never saved stays unsaved. A blank page that already exists is saved as empty
 * bytes, so the old strokes are replaced (and the change syncs) instead of coming back.
 */
export async function savePage(
  store: ClientStore,
  editor: InkEditor,
  o: { topicId: string; order: number; pageId?: string },
): Promise<StoredInkPage | null> {
  const bytes = editor.encode();
  if (!bytes && !o.pageId) return null;
  return store.putInkPage({ id: o.pageId, topicId: o.topicId, order: o.order, strokes: bytes ?? new Uint8Array(0) });
}

export function loadPage(rec: { strokes: Uint8Array }): Page {
  return decodePage(rec.strokes);
}
