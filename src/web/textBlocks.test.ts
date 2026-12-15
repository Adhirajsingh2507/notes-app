import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { openClientStore } from "./clientStore";

let n = 0;
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

describe("P3 text blocks in the client store", () => {
  it("P3-1 a topic has exactly one laptop block and one tablet block", async () => {
    const s = await openClientStore({ name: `tb-${++n}`, role: "laptop" });
    const t = await s.createTopic("t");
    await s.ensureTextBlocks(t.id);
    await s.ensureTextBlocks(t.id); // calling again must not add more
    const blocks = await s.listTextBlocks(t.id);
    expect(blocks.map((b) => b.owner).sort()).toEqual(["laptop", "tablet"]);
  });

  it("P3-1 block ids are the same on every device, so two devices never create duplicates", async () => {
    const a = await openClientStore({ name: `tb-${++n}`, role: "laptop" });
    const b = await openClientStore({ name: `tb-${++n}`, role: "tablet" });
    await a.ensureTextBlocks("topic-1");
    await b.ensureTextBlocks("topic-1");
    const ids = async (s: typeof a) => (await s.listTextBlocks("topic-1")).map((x) => x.id).sort();
    expect(await ids(a)).toEqual(await ids(b));
  });

  it("P3-2 a device can write its own block and the write is marked dirty", async () => {
    const s = await openClientStore({ name: `tb-${++n}`, role: "tablet" });
    const t = await s.createTopic("t");
    const w1 = await s.putTextBlock(t.id, "tablet", doc("one"));
    const w2 = await s.putTextBlock(t.id, "tablet", doc("two"));
    expect(w2.version).toBe(w1.version + 1);
    expect(w2.dirty).toBe(1);
    expect((await s.getTextBlock(t.id, "tablet"))?.content).toEqual(doc("two"));
  });

  it("P3-2 a device cannot write the other device's block", async () => {
    const s = await openClientStore({ name: `tb-${++n}`, role: "tablet" });
    const t = await s.createTopic("t");
    await expect(s.putTextBlock(t.id, "laptop", doc("nope"))).rejects.toThrow(/owner/i);
    const s2 = await openClientStore({ name: `tb-${++n}`, role: "laptop" });
    await expect(s2.putTextBlock(t.id, "tablet", doc("nope"))).rejects.toThrow(/owner/i);
  });

  it("P3-2 the block a device does not own is never dirty, so it is never pushed", async () => {
    const s = await openClientStore({ name: `tb-${++n}`, role: "laptop" });
    const t = await s.createTopic("t");
    await s.ensureTextBlocks(t.id);
    const other = await s.getTextBlock(t.id, "tablet");
    expect(other?.dirty).toBe(0);
  });
});
