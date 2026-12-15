import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openServerDb } from "./db";
import { openClientStore } from "../web/clientStore";

const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const block = (owner: "laptop" | "tablet") => ({ id: `t1:${owner}`, topicId: "t1", owner, content: doc("x"), version: 1, updatedAt: 1 });

describe("P3 ownership on the server", () => {
  it("P3-3 server rejects a text block written by the other device role", () => {
    const dir = mkdtempSync(join(tmpdir(), "own-"));
    const db = openServerDb(join(dir, "t.db"));
    expect(() => db.upsertTextBlock(block("laptop"), "tablet")).toThrow(/owner/i);
    expect(() => db.upsertTextBlock(block("tablet"), "laptop")).toThrow(/owner/i);
    expect(db.upsertTextBlock(block("laptop"), "laptop")).toBeGreaterThan(0);
    expect(db.lastSeq()).toBe(1); // the rejected writes left no change behind
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("P3-3 only the tablet may write ink pages", () => {
    const dir = mkdtempSync(join(tmpdir(), "own-"));
    const db = openServerDb(join(dir, "t.db"));
    const page = { id: "p1", topicId: "t1", order: 0, strokes: new Uint8Array([1]), version: 1, updatedAt: 1 };
    expect(() => db.upsertInkPage(page, "laptop")).toThrow(/owner/i);
    expect(db.upsertInkPage(page, "tablet")).toBeGreaterThan(0);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("P3-4 offline edits on both devices merge with no conflict", async () => {
    const dir = mkdtempSync(join(tmpdir(), "own-"));
    const server = openServerDb(join(dir, "t.db"));
    const laptop = await openClientStore({ name: "p34-laptop", role: "laptop" });
    const tablet = await openClientStore({ name: "p34-tablet", role: "tablet" });
    await laptop.ensureTextBlocks("t1");
    await tablet.ensureTextBlocks("t1");

    // both type about the same topic while offline
    await laptop.putTextBlock("t1", "laptop", doc("typed on laptop"));
    await tablet.putTextBlock("t1", "tablet", doc("typed on tablet"));

    // push each device's dirty blocks (what sync will do in phase 5)
    for (const [store, role] of [[laptop, "laptop"], [tablet, "tablet"]] as const) {
      for (const b of (await store.listTextBlocks("t1")).filter((x) => x.dirty)) {
        const { dirty, ...rec } = b;
        server.upsertTextBlock(rec, role);
      }
    }
    const onServer = Object.fromEntries(
      server.raw.prepare("SELECT owner, content FROM text_blocks").all().map((r) => [(r as { owner: string }).owner, JSON.parse((r as { content: string }).content)]),
    );
    expect(onServer).toEqual({ laptop: doc("typed on laptop"), tablet: doc("typed on tablet") });
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
