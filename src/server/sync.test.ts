import "fake-indexeddb/auto";
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { openServerDb } from "./db";
import { createApp } from "./app";
import { openClientStore, type ClientStore } from "../web/clientStore";
import { syncOnce } from "../web/sync";
import { encodePage } from "../core/ink";
import { syntheticPage } from "../core/synth";
import { sha256Hex } from "../core/hash";

const doc = (t: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: t }] }] });
let n = 0;
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "sync-"));
  const db = openServerDb(join(dir, "t.db"));
  const tabletToken = db.addDevice("tablet", "test tablet");
  const laptopToken = db.addDevice("laptop", "test laptop");
  const server = createApp({ db, dir });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cleanups.push(() => { server.close(); server.closeAllConnections(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const tablet = await openClientStore({ name: `sync-t-${++n}`, role: "tablet" });
  const laptop = await openClientStore({ name: `sync-l-${++n}`, role: "laptop" });
  const opts = (token: string, extra = {}) => ({ baseUrl, token, ...extra });
  return { dir, db, baseUrl, tablet, laptop, tabletToken, laptopToken, opts };
}

type Call = { method: string; url: string };
function spy(inner: typeof fetch = fetch) {
  const log: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => { log.push({ method: init?.method ?? "GET", url: String(url) }); return inner(url, init); }) as typeof fetch;
  return { log, f };
}
const path = (c: Call) => new URL(c.url).pathname;

describe("P5 sync", () => {
  it("P5-1 requests without a valid token are rejected, but preflight is allowed", async () => {
    const { baseUrl } = await boot();
    expect((await fetch(`${baseUrl}/changes?since=0`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/changes?since=0`, { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    const pre = await fetch(`${baseUrl}/changes?since=0`, { method: "OPTIONS", headers: { Origin: "http://localhost", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization" } });
    expect(pre.status).toBeLessThan(300);
    expect(pre.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("authorization");
  });

  it("P5-2 ink, text and attachments move from tablet to laptop and back", async () => {
    const { tablet, laptop, tabletToken, laptopToken, opts } = await boot();
    const topic = await tablet.createTopic("Physics");
    const ink = encodePage(syntheticPage(20, 40))!;
    const page = await tablet.putInkPage({ topicId: topic.id, order: 0, strokes: ink });
    await tablet.ensureTextBlocks(topic.id);
    await tablet.putTextBlock(topic.id, "tablet", doc("from the tablet"));
    const img = await tablet.putAttachment({ kind: "image", name: "a.webp", bytes: new Uint8Array([1, 2, 3, 4]) });
    const pdf = await tablet.putAttachment({ kind: "pdf", name: "s.pdf", bytes: new Uint8Array(5000).map((_, i) => i % 251) });
    await tablet.linkAttachment(topic.id, img.hash);
    await tablet.putOverlay(pdf.hash, 2, new Uint8Array([7, 7]));

    expect(await syncOnce(tablet, opts(tabletToken, { smallLimit: 100, chunk: 1000 }))).toMatchObject({ ok: true });
    expect(await syncOnce(laptop, opts(laptopToken, { smallLimit: 100, chunk: 1000 }))).toMatchObject({ ok: true });

    expect((await laptop.getTopic(topic.id))?.title).toBe("Physics");
    expect((await laptop.getInkPage(page.id))?.strokes).toEqual(ink);
    expect((await laptop.getTextBlock(topic.id, "tablet"))?.content).toEqual(doc("from the tablet"));
    expect((await laptop.getAttachment(img.hash))?.bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect((await laptop.getAttachment(pdf.hash))?.bytes).toEqual(new Uint8Array(5000).map((_, i) => i % 251));
    expect((await laptop.getOverlay(pdf.hash, 2))?.strokes).toEqual(new Uint8Array([7, 7]));
    expect((await laptop.listTopicAttachments(topic.id)).map((a) => a.hash)).toEqual([img.hash]);

    // and back: the laptop types in its own block
    await laptop.putTextBlock(topic.id, "laptop", doc("from the laptop"));
    await syncOnce(laptop, opts(laptopToken));
    await syncOnce(tablet, opts(tabletToken));
    expect((await tablet.getTextBlock(topic.id, "laptop"))?.content).toEqual(doc("from the laptop"));
    expect((await tablet.getTextBlock(topic.id, "tablet"))?.content).toEqual(doc("from the tablet")); // untouched
  });

  it("P5-2 pushed records are marked clean, and edits made after the push stay dirty", async () => {
    const { tablet, tabletToken, opts } = await boot();
    const t = await tablet.createTopic("t");
    await syncOnce(tablet, opts(tabletToken));
    expect((await tablet.getTopic(t.id))?.dirty).toBe(0);
    await tablet.renameTopic(t.id, "t2");
    expect((await tablet.getTopic(t.id))?.dirty).toBe(1);
  });

  it("P5-3 a client pulls only the changes after its saved cursor", async () => {
    const { tablet, laptop, tabletToken, laptopToken, opts } = await boot();
    const t = await tablet.createTopic("t");
    await tablet.putInkPage({ topicId: t.id, order: 0, strokes: new Uint8Array([1]) });
    await syncOnce(tablet, opts(tabletToken));
    const first = await syncOnce(laptop, opts(laptopToken));
    expect(first).toMatchObject({ ok: true, pulled: 2 });

    await tablet.putInkPage({ topicId: t.id, order: 1, strokes: new Uint8Array([2]) });
    await syncOnce(tablet, opts(tabletToken));
    const s = spy();
    const second = await syncOnce(laptop, opts(laptopToken, { fetch: s.f }));
    expect(second).toMatchObject({ ok: true, pulled: 1 });
    const asked = s.log.filter((c) => path(c) === "/changes").map((c) => new URL(c.url).searchParams.get("since"));
    expect(asked[0]).toBe(String((first as { cursor: number }).cursor));
  });

  it("P5-4 pushes ink first, then text, then small files, then large files", async () => {
    const { tablet, tabletToken, opts } = await boot();
    const t = await tablet.createTopic("t");
    const large = await tablet.putAttachment({ kind: "pdf", name: "big.pdf", bytes: new Uint8Array(3000).fill(9) });
    const small = await tablet.putAttachment({ kind: "image", name: "s.webp", bytes: new Uint8Array(10).fill(8) });
    await tablet.putTextBlock(t.id, "tablet", doc("x"));
    const ink = await tablet.putInkPage({ topicId: t.id, order: 0, strokes: new Uint8Array([1]) });
    const s = spy();
    await syncOnce(tablet, opts(tabletToken, { fetch: s.f, smallLimit: 100, chunk: 1000 }));
    const puts = s.log.filter((c) => c.method === "PUT").map(path);
    const idx = (p: string) => puts.findIndex((x) => x === p);
    expect(idx(`/ink/${ink.id}`)).toBeGreaterThanOrEqual(0);
    expect(idx(`/ink/${ink.id}`)).toBeLessThan(idx(`/text/${t.id}:tablet`));
    expect(idx(`/text/${t.id}:tablet`)).toBeLessThan(idx(`/att/${small.hash}`));
    expect(idx(`/att/${small.hash}`)).toBeLessThan(idx(`/att/${large.hash}`));
  });

  it("P5-5 an interrupted upload resumes from where the server stopped", async () => {
    const { tablet, tabletToken, opts, dir, db } = await boot();
    const bytes = new Uint8Array(5000).map((_, i) => (i * 7) % 256);
    const a = await tablet.putAttachment({ kind: "pdf", name: "big.pdf", bytes });
    await tablet.linkAttachment((await tablet.createTopic("t")).id, a.hash);
    const cut = (async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT" && new URL(url).searchParams.get("offset") === "1000") throw new TypeError("connection lost");
      return fetch(url, init);
    }) as typeof fetch;
    const r1 = await syncOnce(tablet, opts(tabletToken, { fetch: cut, smallLimit: 100, chunk: 1000 }));
    expect(r1).toMatchObject({ ok: false, reason: "unreachable" });
    expect(statSync(join(dir, "partial", a.hash)).size).toBe(1000);
    expect((await tablet.listAttachments())[0].dirty).toBe(1);

    const s = spy();
    const r2 = await syncOnce(tablet, opts(tabletToken, { fetch: s.f, smallLimit: 100, chunk: 1000 }));
    expect(r2).toMatchObject({ ok: true });
    const offsets = s.log.filter((c) => c.method === "PUT" && path(c) === `/att/${a.hash}`).map((c) => new URL(c.url).searchParams.get("offset"));
    expect(offsets).toEqual(["1000", "2000", "3000", "4000"]); // never started over from 0
    expect(new Uint8Array(readFileSync(join(dir, "att", a.hash)))).toEqual(bytes);
    expect(db.raw.prepare("SELECT COUNT(*) AS c FROM attachments").get()).toEqual({ c: 1 });
    expect((await tablet.listAttachments())[0].dirty).toBe(0);
  });

  it("P5-6 the cursor is saved only after a batch succeeds, and a repeated pull is safe", async () => {
    const { tablet, laptop, tabletToken, laptopToken, opts } = await boot();
    const t = await tablet.createTopic("t");
    for (let i = 0; i < 5; i++) await tablet.putInkPage({ topicId: t.id, order: i, strokes: new Uint8Array([i + 1]) });
    await syncOnce(tablet, opts(tabletToken)); // 6 changes on the server

    let changesCalls = 0;
    const flaky = (async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname === "/changes" && ++changesCalls === 2) throw new TypeError("connection lost");
      return fetch(url, init);
    }) as typeof fetch;
    const r1 = await syncOnce(laptop, opts(laptopToken, { fetch: flaky, batch: 2 }));
    expect(r1).toMatchObject({ ok: false });
    expect(await laptop.getCursor()).toBe(2); // first batch (seq 1-2) is applied and saved, nothing beyond it
    expect(await laptop.listInkPages(t.id)).toHaveLength(1);

    const r2 = await syncOnce(laptop, opts(laptopToken, { batch: 2 }));
    expect(r2).toMatchObject({ ok: true });
    expect(await laptop.getCursor()).toBe(6);
    expect(await laptop.listInkPages(t.id)).toHaveLength(5); // each page exactly once
    expect(await laptop.listTopics()).toHaveLength(1);
  });

  it("P5-7 an unreachable server stops quietly and keeps the queue", async () => {
    const { tablet } = await boot();
    const t = await tablet.createTopic("offline note");
    await tablet.putInkPage({ topicId: t.id, order: 0, strokes: new Uint8Array([1]) });
    const r = await syncOnce(tablet, { baseUrl: "http://127.0.0.1:1", token: "x" });
    expect(r).toMatchObject({ ok: false, reason: "unreachable" });
    expect((await tablet.getTopic(t.id))?.dirty).toBe(1);
    expect((await tablet.listInkPages(t.id))[0].dirty).toBe(1);
  });

  it("P5-7 a wrong token is reported as unauthorized, not as unreachable", async () => {
    const { tablet, baseUrl } = await boot();
    await tablet.createTopic("t");
    expect(await syncOnce(tablet, { baseUrl, token: "wrong" })).toMatchObject({ ok: false, reason: "unauthorized" });
  });

  it("P5-8 the same file added on both devices is stored once and uploaded once", async () => {
    const { tablet, laptop, tabletToken, laptopToken, opts, dir, db } = await boot();
    const bytes = new Uint8Array(2500).fill(4);
    const a = await tablet.putAttachment({ kind: "pdf", name: "from-tablet.pdf", bytes });
    const b = await laptop.putAttachment({ kind: "pdf", name: "from-laptop.pdf", bytes });
    expect(a.hash).toBe(b.hash);
    await syncOnce(tablet, opts(tabletToken, { smallLimit: 100, chunk: 1000 }));
    const s = spy();
    await syncOnce(laptop, opts(laptopToken, { fetch: s.f, smallLimit: 100, chunk: 1000 }));
    expect(s.log.filter((c) => c.method === "PUT")).toEqual([]); // server already had it
    expect(readdirSync(join(dir, "att"))).toEqual([a.hash]);
    expect(db.raw.prepare("SELECT COUNT(*) AS c FROM attachments").get()).toEqual({ c: 1 });
    expect((await laptop.listAttachments())[0].dirty).toBe(0);
  });

  it("P3-3 the server uses the token's role: tablet cannot write the laptop block, laptop cannot write ink", async () => {
    const { baseUrl, tabletToken, laptopToken } = await boot();
    const put = (p: string, token: string, body: unknown) =>
      fetch(`${baseUrl}${p}`, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const block = { id: "t:laptop", topicId: "t", owner: "laptop", content: doc("x"), version: 1, updatedAt: 1 };
    expect((await put("/text/t:laptop", tabletToken, block)).status).toBe(403);
    expect((await put("/text/t:laptop", laptopToken, block)).status).toBe(200);
    const page = { id: "p", topicId: "t", order: 0, strokes: "AQ==", version: 1, updatedAt: 1 };
    expect((await put("/ink/p", laptopToken, page)).status).toBe(403);
    expect((await put("/ink/p", tabletToken, page)).status).toBe(200);
  });

  it("an upload whose bytes do not match the hash is rejected and not stored", async () => {
    const { baseUrl, tabletToken, dir, db } = await boot();
    const wrong = await sha256Hex(new Uint8Array([9, 9, 9]));
    const r = await fetch(`${baseUrl}/att/${wrong}?offset=0&total=3&kind=pdf&name=x.pdf`, {
      method: "PUT", headers: { Authorization: `Bearer ${tabletToken}` }, body: new Uint8Array([1, 2, 3]),
    });
    expect(r.status).toBe(422);
    expect(existsSync(join(dir, "att", wrong))).toBe(false);
    expect(db.raw.prepare("SELECT COUNT(*) AS c FROM attachments").get()).toEqual({ c: 0 });
  });

  it("an out-of-order chunk gets 409 with the offset the server expects", async () => {
    const { baseUrl, tabletToken } = await boot();
    const h = await sha256Hex(new Uint8Array(10));
    const r = await fetch(`${baseUrl}/att/${h}?offset=5&total=10&kind=pdf&name=x`, { method: "PUT", headers: { Authorization: `Bearer ${tabletToken}` }, body: new Uint8Array(5) });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ received: 0 });
  });

  it("a path that tries to leave the attachment folder is refused", async () => {
    const { baseUrl, tabletToken } = await boot();
    const r = await fetch(`${baseUrl}/att/..%2F..%2Ft.db`, { headers: { Authorization: `Bearer ${tabletToken}` } });
    expect([400, 404]).toContain(r.status);
  });
});
