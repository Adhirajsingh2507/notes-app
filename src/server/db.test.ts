import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openServerDb } from "./db";

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), "notes-db-"));
  return { path: join(dir, "t.db"), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("P1 server db", () => {
  it("P1-4 assigns increasing seq to every change across entity types", () => {
    const { path, cleanup } = tmp();
    const db = openServerDb(path);
    const s1 = db.upsertTopic({ id: "t1", title: "A", updatedAt: 1, deleted: false });
    const s2 = db.upsertInkPage({ id: "p1", topicId: "t1", order: 0, strokes: new Uint8Array([1, 2]), version: 1, updatedAt: 2 });
    const s3 = db.upsertTextBlock({ id: "b1", topicId: "t1", owner: "laptop", content: { type: "doc" }, version: 1, updatedAt: 3 });
    const s4 = db.addAttachment({ hash: "abc", kind: "pdf", name: "x.pdf", size: 10 });
    expect([s1, s2, s3, s4]).toEqual([1, 2, 3, 4]);
    expect(db.changesSince(2).map((c) => [c.seq, c.entity, c.entityId])).toEqual([
      [3, "text_block", "b1"],
      [4, "attachment", "abc"],
    ]);
    db.close();
    cleanup();
  });

  it("P1-5 seq and data survive closing and reopening", () => {
    const { path, cleanup } = tmp();
    const a = openServerDb(path);
    a.upsertTopic({ id: "t1", title: "A", updatedAt: 1, deleted: false });
    a.upsertInkPage({ id: "p1", topicId: "t1", order: 0, strokes: new Uint8Array([9, 8, 7]), version: 1, updatedAt: 2 });
    a.close();
    const b = openServerDb(path);
    expect(b.lastSeq()).toBe(2);
    expect(b.getInkPage("p1")?.strokes).toEqual(new Uint8Array([9, 8, 7]));
    expect(b.upsertTopic({ id: "t2", title: "B", updatedAt: 3, deleted: false })).toBe(3);
    b.close();
    cleanup();
  });

  it("P1-4 re-saving the same record still gets a new seq", () => {
    const { path, cleanup } = tmp();
    const db = openServerDb(path);
    const a = db.upsertTopic({ id: "t1", title: "A", updatedAt: 1, deleted: false });
    const b = db.upsertTopic({ id: "t1", title: "A2", updatedAt: 2, deleted: false });
    expect(b).toBeGreaterThan(a);
    expect(db.listTopics()).toHaveLength(1);
    db.close();
    cleanup();
  });
});
