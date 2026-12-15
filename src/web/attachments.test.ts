import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { openClientStore } from "./clientStore";

let n = 0;
const bytes = (...b: number[]) => new Uint8Array(b);

describe("P4 attachment store", () => {
  it("P4-1 identical files are stored once and get the same hash", async () => {
    const s = await openClientStore({ name: `att-${++n}` });
    const a = await s.putAttachment({ kind: "pdf", name: "a.pdf", bytes: bytes(1, 2, 3) });
    const b = await s.putAttachment({ kind: "pdf", name: "copy-of-a.pdf", bytes: bytes(1, 2, 3) });
    expect(b.hash).toBe(a.hash);
    expect(await s.listAttachments()).toHaveLength(1);
    const c = await s.putAttachment({ kind: "pdf", name: "c.pdf", bytes: bytes(9) });
    expect(c.hash).not.toBe(a.hash);
    expect(await s.listAttachments()).toHaveLength(2);
  });

  it("P4-1 stored bytes read back unchanged", async () => {
    const s = await openClientStore({ name: `att-${++n}` });
    const a = await s.putAttachment({ kind: "image", name: "x.webp", bytes: bytes(5, 6, 7, 8) });
    const got = await s.getAttachment(a.hash);
    expect(got?.bytes).toEqual(bytes(5, 6, 7, 8));
    expect(got?.size).toBe(4);
    expect(got?.dirty).toBe(1);
  });

  it("a topic links to an attachment once, even if linked twice", async () => {
    const s = await openClientStore({ name: `att-${++n}` });
    const t = await s.createTopic("t");
    const a = await s.putAttachment({ kind: "pdf", name: "a.pdf", bytes: bytes(1) });
    await s.linkAttachment(t.id, a.hash);
    await s.linkAttachment(t.id, a.hash);
    expect((await s.listTopicAttachments(t.id)).map((x) => x.hash)).toEqual([a.hash]);
  });

  it("P4-4 PDF overlay ink saves per page and bumps its version", async () => {
    const s = await openClientStore({ name: `att-${++n}` });
    const a = await s.putAttachment({ kind: "pdf", name: "a.pdf", bytes: bytes(1) });
    const o1 = await s.putOverlay(a.hash, 3, bytes(1, 1));
    const o2 = await s.putOverlay(a.hash, 3, bytes(2, 2));
    expect(o1.version).toBe(1);
    expect(o2.version).toBe(2);
    expect((await s.getOverlay(a.hash, 3))?.strokes).toEqual(bytes(2, 2));
    expect(await s.getOverlay(a.hash, 4)).toBeUndefined();
  });
});
