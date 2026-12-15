import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { openClientStore } from "./clientStore";
import { encodePage } from "../core/ink";
import { syntheticPage } from "../core/synth";

let n = 0;
const uniqueName = () => `test-${++n}-${Math.random()}`;
let clock = 1000;
const now = () => ++clock;

describe("P1 client store", () => {
  it("P1-1 create, read, update, delete a topic", async () => {
    const s = await openClientStore({ name: uniqueName(), now });
    const t = await s.createTopic("Physics");
    expect(t.title).toBe("Physics");
    expect((await s.getTopic(t.id))?.title).toBe("Physics");
    const renamed = await s.renameTopic(t.id, "Physics 2");
    expect(renamed.title).toBe("Physics 2");
    expect(renamed.updatedAt).toBeGreaterThan(t.updatedAt);
    expect(renamed.dirty).toBe(1);
    expect((await s.listTopics()).map((x) => x.title)).toEqual(["Physics 2"]);
    await s.deleteTopic(t.id);
    expect(await s.getTopic(t.id)).toBeUndefined();
    expect(await s.listTopics()).toEqual([]);
  });

  it("P1-1 lists newest topic first", async () => {
    const s = await openClientStore({ name: uniqueName(), now });
    await s.createTopic("a");
    await s.createTopic("b");
    expect((await s.listTopics()).map((x) => x.title)).toEqual(["b", "a"]);
  });

  it("P1-2 data survives closing and reopening", async () => {
    const name = uniqueName();
    const s1 = await openClientStore({ name, now });
    const t = await s1.createTopic("Keep me");
    const bytes = encodePage(syntheticPage(5, 30))!;
    const page = await s1.putInkPage({ topicId: t.id, order: 0, strokes: bytes });
    s1.close();
    const s2 = await openClientStore({ name, now });
    expect((await s2.getTopic(t.id))?.title).toBe("Keep me");
    const back = await s2.getInkPage(page.id);
    expect(back?.strokes).toEqual(bytes);
  });

  it("P1-1 saving an ink page again bumps its version", async () => {
    const s = await openClientStore({ name: uniqueName(), now });
    const t = await s.createTopic("v");
    const a = await s.putInkPage({ topicId: t.id, order: 0, strokes: new Uint8Array([1]) });
    const b = await s.putInkPage({ id: a.id, topicId: t.id, order: 0, strokes: new Uint8Array([2]) });
    expect(a.version).toBe(1);
    expect(b.version).toBe(2);
    expect((await s.listInkPages(t.id))).toHaveLength(1);
  });

  it("P1-3 400 ink pages save and reload in under 2 seconds", async () => {
    const s = await openClientStore({ name: uniqueName(), now });
    const t = await s.createTopic("big");
    const bytes = encodePage(syntheticPage(300, 100))!;
    const t0 = performance.now();
    for (let i = 0; i < 400; i++) await s.putInkPage({ topicId: t.id, order: i, strokes: bytes });
    const pages = await s.listInkPages(t.id);
    const ms = performance.now() - t0;
    expect(pages).toHaveLength(400);
    expect(pages.map((p) => p.order)).toEqual([...Array(400).keys()]);
    expect(ms).toBeLessThan(2000);
  });
});
