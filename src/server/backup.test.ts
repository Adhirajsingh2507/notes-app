import "fake-indexeddb/auto";
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { openServerDb, type ServerDb } from "./db";
import { createApp } from "./app";
import { backup, restore } from "./backup";
import { openClientStore } from "../web/clientStore";
import { syncOnce } from "../web/sync";

const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "bk-")); cleanups.push(() => rmSync(d, { recursive: true, force: true })); return d; };
let n = 0;

function dump(db: ServerDb) {
  const out: Record<string, unknown> = {};
  for (const t of ["topics", "ink_pages", "text_blocks", "attachments", "pdf_overlays", "attachment_refs", "change_log", "sqlite_sequence"]) {
    out[t] = db.raw.prepare(`SELECT * FROM ${t} ORDER BY 1`).all();
  }
  return out;
}
const doc = (t: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: t }] }] });

function seed(dir: string) {
  mkdirSync(join(dir, "att"), { recursive: true });
  const db = openServerDb(join(dir, "notes.db"));
  db.upsertTopic({ id: "t1", title: "Physics", updatedAt: 1, deleted: false });
  db.upsertInkPage({ id: "p1", topicId: "t1", order: 0, strokes: new Uint8Array([1, 2, 3]), version: 1, updatedAt: 2 });
  db.upsertTextBlock({ id: "t1:laptop", topicId: "t1", owner: "laptop", content: doc("hi"), version: 1, updatedAt: 3 });
  writeFileSync(join(dir, "att", "a".repeat(64)), "file one");
  db.addAttachment({ hash: "a".repeat(64), kind: "pdf", name: "one.pdf", size: 8 });
  return db;
}

describe("P7 backup and restore", () => {
  it("P7-1 backup then restore gives an identical database and attachment folder", () => {
    const src = tmp(), bk = tmp(), dst = tmp();
    const db = seed(src);
    const before = dump(db);
    backup(db, src, bk); // taken while the database is open and in use
    db.close();
    restore(bk, dst);
    const back = openServerDb(join(dst, "notes.db"));
    expect(dump(back)).toEqual(before);
    expect(readFileSync(join(dst, "att", "a".repeat(64)), "utf8")).toBe("file one");
    back.close();
  });

  it("P7-1 a second backup copies only new files, and old database snapshots are pruned to 7", () => {
    const src = tmp(), bk = tmp();
    const db = seed(src);
    const first = backup(db, src, bk);
    expect(first.filesCopied).toBe(1);
    writeFileSync(join(src, "att", "b".repeat(64)), "file two");
    const second = backup(db, src, bk);
    expect(second.filesCopied).toBe(1); // only the new one
    for (let i = 0; i < 9; i++) {
      db.upsertTopic({ id: `x${i}`, title: "x", updatedAt: 10 + i, deleted: false });
      const f = backup(db, src, bk, new Date(Date.UTC(2030, 0, 1, 0, 0, i)));
      expect(existsSync(f.dbFile)).toBe(true);
    }
    expect(readdirSync(join(bk, "db")).length).toBe(7);
    db.close();
  });

  it("P7-1 backup does not copy uploads that are still in progress", () => {
    const src = tmp(), bk = tmp();
    const db = seed(src);
    mkdirSync(join(src, "partial"), { recursive: true });
    writeFileSync(join(src, "partial", "c".repeat(64)), "half");
    backup(db, src, bk);
    expect(existsSync(join(bk, "partial"))).toBe(false);
    expect(readdirSync(join(bk, "att"))).toEqual(["a".repeat(64)]);
    db.close();
  });

  it("restore refuses to overwrite existing data unless forced, and restores the newest snapshot", () => {
    const src = tmp(), bk = tmp(), dst = tmp();
    const db = seed(src);
    backup(db, src, bk, new Date(Date.UTC(2030, 0, 1)));
    db.upsertTopic({ id: "newer", title: "N", updatedAt: 99, deleted: false });
    backup(db, src, bk, new Date(Date.UTC(2030, 0, 2)));
    db.close();
    restore(bk, dst);
    expect(() => restore(bk, dst)).toThrow(/already has/i);
    restore(bk, dst, { force: true });
    const back = openServerDb(join(dst, "notes.db"));
    expect(back.listTopics().map((t) => t.id).sort()).toEqual(["newer", "t1"]);
    back.close();
  });

  it("restore fails clearly when there is no backup", () => {
    expect(() => restore(tmp(), tmp())).toThrow(/no backup/i);
  });

  it("P7-2 after a restore, new changes continue above the restored seq", () => {
    const src = tmp(), bk = tmp(), dst = tmp();
    const db = seed(src);
    const last = db.lastSeq();
    backup(db, src, bk);
    db.upsertTopic({ id: "later", title: "after the backup", updatedAt: 50, deleted: false }); // lost in the disaster
    db.close();
    restore(bk, dst);
    const back = openServerDb(join(dst, "notes.db"));
    expect(back.lastSeq()).toBe(last);
    expect(back.upsertTopic({ id: "fresh", title: "f", updatedAt: 60, deleted: false })).toBe(last + 1);
    back.close();
  });

  it("P7-2 restore gives the server a new epoch, an ordinary restart keeps it", () => {
    const src = tmp(), bk = tmp(), dst = tmp();
    const db = seed(src);
    const epoch = db.getEpoch();
    expect(db.getEpoch()).toBe(epoch);
    backup(db, src, bk);
    db.close();
    expect(openServerDb(join(src, "notes.db")).getEpoch()).toBe(epoch); // reopen: same
    restore(bk, dst);
    const back = openServerDb(join(dst, "notes.db"));
    expect(back.getEpoch()).not.toBe(epoch);
    back.close();
  });
});

describe("P7 a device recovers after the laptop is restored from an older backup", () => {
  async function serve(dir: string) {
    const db = openServerDb(join(dir, "notes.db"));
    const server = createApp({ db, dir });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    cleanups.push(() => { server.close(); server.closeAllConnections(); try { db.close(); } catch {} });
    return { db, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.close(); server.closeAllConnections(); db.close(); } };
  }

  it("P7-2 work done after the backup is sent again, and a fresh device gets everything", async () => {
    const dir1 = tmp(), bk = tmp(), dir2 = tmp();
    const s1 = await serve(dir1);
    const tabletToken = s1.db.addDevice("tablet", "t");
    const tablet = await openClientStore({ name: `rec-t-${++n}`, role: "tablet" });
    const topic = await tablet.createTopic("Physics");
    await tablet.putInkPage({ topicId: topic.id, order: 0, strokes: new Uint8Array([1]) });
    await syncOnce(tablet, { baseUrl: s1.baseUrl, token: tabletToken });
    backup(s1.db, dir1, bk);

    // more work after the backup: this is what a restore would lose
    const page2 = await tablet.putInkPage({ topicId: topic.id, order: 1, strokes: new Uint8Array([2]) });
    await tablet.putTextBlock(topic.id, "tablet", doc("written after the backup"));
    await syncOnce(tablet, { baseUrl: s1.baseUrl, token: tabletToken });
    const cursorBefore = await tablet.getCursor();
    s1.close();

    // disaster: the laptop disk is replaced and the old backup restored
    restore(bk, dir2);
    const s2 = await serve(dir2);
    expect(s2.db.listTopics()).toHaveLength(1);
    const tabletToken2 = s2.db.addDevice("tablet", "t"); // tokens are in the backup too; this just proves the new server works
    expect(s2.db.roleForToken(tabletToken)).toBe("tablet"); // old token still valid after restore

    const restoredSeq = s2.db.lastSeq();
    expect(cursorBefore).toBeGreaterThan(restoredSeq); // the tablet is ahead of the restored server: the dangerous case
    const r = await syncOnce(tablet, { baseUrl: s2.baseUrl, token: tabletToken });
    expect(r).toMatchObject({ ok: true });
    expect(s2.db.getRecord("ink_page", page2.id)).not.toBeNull(); // re-sent
    expect(s2.db.getRecord("text_block", `${topic.id}:tablet`)).not.toBeNull();

    const laptop = await openClientStore({ name: `rec-l-${++n}`, role: "laptop" });
    const laptopToken = s2.db.addDevice("laptop", "l");
    await syncOnce(laptop, { baseUrl: s2.baseUrl, token: laptopToken });
    expect(await laptop.listInkPages(topic.id)).toHaveLength(2);
    expect((await laptop.getTextBlock(topic.id, "tablet"))?.content).toEqual(doc("written after the backup"));
    void tabletToken2;
  });

  it("an ordinary second sync does not reset anything", async () => {
    const dir = tmp();
    const s = await serve(dir);
    const token = s.db.addDevice("tablet", "t");
    const tablet = await openClientStore({ name: `rec-t-${++n}`, role: "tablet" });
    await tablet.createTopic("t");
    await syncOnce(tablet, { baseUrl: s.baseUrl, token });
    const cursor = await tablet.getCursor();
    const again = await syncOnce(tablet, { baseUrl: s.baseUrl, token });
    expect(again).toMatchObject({ ok: true, pushed: 0, pulled: 0 });
    expect(await tablet.getCursor()).toBe(cursor);
  });

  it("GET /hello needs a token and reports the epoch", async () => {
    const dir = tmp();
    const s = await serve(dir);
    const token = s.db.addDevice("tablet", "t");
    expect((await fetch(`${s.baseUrl}/hello`)).status).toBe(401);
    const j = await (await fetch(`${s.baseUrl}/hello`, { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(j.epoch).toBe(s.db.getEpoch());
  });
});
