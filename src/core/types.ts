export type Owner = "laptop" | "tablet";

/** A topic with no folder is in "main". */
export type Folder = "inbox" | "main";
export type Topic = { id: string; title: string; updatedAt: number; deleted: boolean; folder?: Folder };
export type InkPageRec = { id: string; topicId: string; order: number; strokes: Uint8Array; version: number; updatedAt: number };
export type TextBlock = { id: string; topicId: string; owner: Owner; content: unknown; version: number; updatedAt: number };
export type AttachmentMeta = { hash: string; kind: "image" | "pdf"; name: string; size: number };

export type PdfOverlayRec = { id: string; attachmentHash: string; pageNo: number; strokes: Uint8Array; version: number; updatedAt: number };
export type AttachmentRef = { id: string; topicId: string; hash: string };

export type Entity = "topic" | "ink_page" | "text_block" | "attachment" | "pdf_overlay" | "attachment_ref";
export type Change = { seq: number; entity: Entity; entityId: string };

/** Works over plain http on the LAN, where crypto.randomUUID is not available. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
