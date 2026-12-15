import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { openClientStore } from "./clientStore";
import { appendLog, summarizeLog, MAX_LOG, type SyncLogEntry } from "./syncLog";
import { storageStats, formatReport } from "./stats";

let n = 0;
const DAY = 86_400_000;
const entry = (over: Partial<SyncLogEntry> = {}): SyncLogEntry => ({ at: 1000, ok: true, pushed: 1, pulled: 1, downloaded: 0, ms: 50, ...over });

describe("P8 sync log", () => {
  it("P8-2 keeps only the most recent entries", () => {
    let log: SyncLogEntry[] = [];
    for (let i = 0; i < MAX_LOG + 25; i++) log = appendLog(log, entry({ at: i }));
    expect(log).toHaveLength(MAX_LOG);
    expect(log[0].at).toBe(25); // the 25 oldest are gone
    expect(log[log.length - 1].at).toBe(MAX_LOG + 24);
  });

  it("P8-2 the log is saved, survives reopening, and stays trimmed", async () => {
    const name = `soak-${++n}`;
    const s1 = await openClientStore({ name });
    for (let i = 0; i < MAX_LOG + 5; i++) await s1.logSync(entry({ at: i }));
    s1.close();
    const s2 = await openClientStore({ name });
    const log = await s2.getSyncLog();
    expect(log).toHaveLength(MAX_LOG);
    expect(log[log.length - 1].at).toBe(MAX_LOG + 4);
  });

  it("summarizes successes, failures and the last good sync", () => {
    const log = [
      entry({ at: 100 }),
      entry({ at: 200, ok: false, reason: "unreachable" }),
      entry({ at: 300, ok: false, reason: "unreachable" }),
      entry({ at: 400 }),
      entry({ at: 500, ok: false, reason: "unauthorized" }),
    ];
    expect(summarizeLog(log)).toEqual({ total: 5, ok: 2, failed: 3, okRate: 0.4, lastOkAt: 400, lastFailReason: "unauthorized", longestGapMs: 300 });
  });

  it("summarizes an empty log without dividing by zero", () => {
    expect(summarizeLog([])).toEqual({ total: 0, ok: 0, failed: 0, okRate: 0, lastOkAt: null, lastFailReason: undefined, longestGapMs: 0 });
  });
});

describe("P8 storage stats", () => {
  it("P8-1 reports page counts, sizes, attachments and unsynced work correctly", async () => {
    let t = 10 * DAY;
    const s = await openClientStore({ name: `soak-${++n}`, role: "tablet", now: () => t });
    const topic = await s.createTopic("t");
    await s.putInkPage({ topicId: topic.id, order: 0, strokes: new Uint8Array(100) });
    await s.putInkPage({ topicId: topic.id, order: 1, strokes: new Uint8Array(300) });
    t = 100 * DAY; // 90 days later
    await s.putInkPage({ topicId: topic.id, order: 2, strokes: new Uint8Array(200) });
    const img = await s.putAttachment({ kind: "image", name: "a.webp", bytes: new Uint8Array(1000).fill(1) });
    const pdf = await s.putAttachment({ kind: "pdf", name: "b.pdf", bytes: new Uint8Array(5000).fill(2) });
    await s.putOverlay(pdf.hash, 1, new Uint8Array(50));
    await s.putTextBlock(topic.id, "tablet", { type: "doc" });

    const st = await storageStats(s, t);
    expect(st.topics).toBe(1);
    expect(st.ink).toMatchObject({ pages: 3, bytes: 600, avgBytes: 200, maxBytes: 300 });
    expect(st.overlays).toEqual({ count: 1, bytes: 50 });
    expect(st.attachments).toMatchObject({ count: 2, bytes: 6000, images: { count: 1, bytes: 1000 }, pdfs: { count: 1, bytes: 5000 } });
    expect(st.unsynced).toEqual({ topics: 1, inkPages: 3, overlays: 1, textBlocks: 1, attachments: 2 });
    // only work touched in the last 30 days counts toward the monthly figure: page 3 (200) + overlay (50) + both files (6000)
    expect(st.last30DaysBytes).toBe(200 + 50 + 6000);
    expect(img.hash).not.toBe(pdf.hash);
  });

  it("P8-1 an empty store reports zeros, not NaN", async () => {
    const s = await openClientStore({ name: `soak-${++n}` });
    const st = await storageStats(s);
    expect(st.ink).toEqual({ pages: 0, bytes: 0, avgBytes: 0, maxBytes: 0 });
    expect(st.attachments.count).toBe(0);
    expect(st.last30DaysBytes).toBe(0);
  });

  it("blank (empty) ink pages count as pages but add no bytes", async () => {
    const s = await openClientStore({ name: `soak-${++n}` });
    const t = await s.createTopic("t");
    await s.putInkPage({ topicId: t.id, order: 0, strokes: new Uint8Array(0) });
    expect((await storageStats(s)).ink).toMatchObject({ pages: 1, bytes: 0 });
  });

  it("the report is plain text with the numbers needed to replace the estimates", async () => {
    const s = await openClientStore({ name: `soak-${++n}`, role: "tablet" });
    const t = await s.createTopic("t");
    await s.putInkPage({ topicId: t.id, order: 0, strokes: new Uint8Array(2048) });
    const text = formatReport(await storageStats(s), summarizeLog([entry({ at: 5 })]), { usage: 5_000_000, quota: 10_000_000_000 });
    expect(text).toContain("Ink pages: 1");
    expect(text).toContain("2.0 KB");
    expect(text).toContain("per year");
    expect(text).toContain("Syncs: 1");
    expect(text).toContain("5.0 MB");
  });
});
