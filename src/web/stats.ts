import type { ClientStore } from "./clientStore";
import type { summarizeLog } from "./syncLog";

const DAY = 86_400_000;

export type Stats = Awaited<ReturnType<typeof storageStats>>;

/** Walks the store with cursors so a big library is never held in memory at once. */
export async function storageStats(store: ClientStore, now = Date.now()) {
  const db = store.db;
  const since = now - 30 * DAY;

  const topics = ((await db.getAll("topics")) as { deleted: boolean; dirty: number }[]);
  const unsynced = { topics: topics.filter((t) => t.dirty === 1).length, inkPages: 0, overlays: 0, textBlocks: 0, attachments: 0 };

  const ink = { pages: 0, bytes: 0, avgBytes: 0, maxBytes: 0 };
  let recent = 0;
  for (let c = await db.transaction("inkPages").store.openCursor(); c; c = await c.continue()) {
    const p = c.value as { strokes: Uint8Array; updatedAt: number; dirty: number };
    ink.pages++;
    ink.bytes += p.strokes.length;
    ink.maxBytes = Math.max(ink.maxBytes, p.strokes.length);
    if (p.dirty === 1) unsynced.inkPages++;
    if (p.updatedAt >= since) recent += p.strokes.length;
  }
  ink.avgBytes = ink.pages ? Math.round(ink.bytes / ink.pages) : 0;

  const overlays = { count: 0, bytes: 0 };
  for (let c = await db.transaction("pdfOverlays").store.openCursor(); c; c = await c.continue()) {
    const o = c.value as { strokes: Uint8Array; updatedAt: number; dirty: number };
    overlays.count++;
    overlays.bytes += o.strokes.length;
    if (o.dirty === 1) unsynced.overlays++;
    if (o.updatedAt >= since) recent += o.strokes.length;
  }

  const attachments = { count: 0, bytes: 0, images: { count: 0, bytes: 0 }, pdfs: { count: 0, bytes: 0 } };
  for (const a of (await db.getAll("attachments")) as { kind: "image" | "pdf"; size: number; addedAt?: number; dirty: number }[]) {
    attachments.count++;
    attachments.bytes += a.size;
    const k = a.kind === "pdf" ? attachments.pdfs : attachments.images;
    k.count++;
    k.bytes += a.size;
    if (a.dirty === 1) unsynced.attachments++;
    if ((a.addedAt ?? 0) >= since) recent += a.size;
  }

  unsynced.textBlocks = ((await db.getAll("textBlocks")) as { dirty: number }[]).filter((b) => b.dirty === 1).length;

  return { topics: topics.filter((t) => !t.deleted).length, ink, overlays, attachments, unsynced, last30DaysBytes: recent };
}

/** 1000-based sizes, like the storage numbers shown on the tablet itself. */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  if (n < 1e6) return `${(n / 1e3).toFixed(1)} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(1)} MB`;
  return `${(n / 1e9).toFixed(2)} GB`;
}

/** Plain text to paste back into a conversation. These are the numbers that replace the planning estimates. */
export function formatReport(s: Stats, log: ReturnType<typeof summarizeLog>, browser?: { usage?: number; quota?: number }, now = Date.now()): string {
  const day = 86_400_000;
  return [
    "Notes storage report",
    `Topics: ${s.topics}`,
    `Ink pages: ${s.ink.pages} (total ${formatBytes(s.ink.bytes)}, average ${formatBytes(s.ink.avgBytes)}, largest ${formatBytes(s.ink.maxBytes)})`,
    `PDF overlays: ${s.overlays.count} (${formatBytes(s.overlays.bytes)})`,
    `Attachments: ${s.attachments.count} (${formatBytes(s.attachments.bytes)}): images ${s.attachments.images.count} (${formatBytes(s.attachments.images.bytes)}), PDFs ${s.attachments.pdfs.count} (${formatBytes(s.attachments.pdfs.bytes)})`,
    `Added or changed in the last 30 days: ${formatBytes(s.last30DaysBytes)}, about ${formatBytes(s.last30DaysBytes * 12)} per year`,
    `Not yet synced: ${s.unsynced.topics} topics, ${s.unsynced.inkPages} ink pages, ${s.unsynced.overlays} overlays, ${s.unsynced.textBlocks} text blocks, ${s.unsynced.attachments} files`,
    `Syncs: ${log.total} (ok ${log.ok}, failed ${log.failed}, ok rate ${Math.round(log.okRate * 100)}%)` +
      (log.lastOkAt ? `, last good sync ${new Date(log.lastOkAt).toLocaleString()}, longest gap between good syncs ${(log.longestGapMs / day).toFixed(1)} days` : ""),
    log.lastFailReason ? `Last failure: ${log.lastFailReason}` : "",
    browser?.usage !== undefined ? `Browser storage: ${formatBytes(browser.usage)} used of ${formatBytes(browser.quota ?? 0)} quota` : "",
    `Report made ${new Date(now).toLocaleString()}`,
  ].filter(Boolean).join("\n");
}

