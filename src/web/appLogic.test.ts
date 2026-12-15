import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { openClientStore } from "./clientStore";
import { topicSummaries } from "./topicList";
import { pageToSvg } from "./svgPage";
import { getLayout, setLayout, getSyncSettings, saveSyncSettings, normalizeUrl } from "./prefs";
import { SyncRunner } from "./SyncRunner";
import { encodePage, decodePage } from "../core/ink";
import { syntheticPage } from "../core/synth";

function memStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
let n = 0;

describe("P6 topic list", () => {
  it("P6-1 topic summaries load without decoding any ink page", async () => {
    const s = await openClientStore({ name: `list-${++n}` });
    const a = await s.createTopic("A");
    const b = await s.createTopic("B");
    // garbage bytes: if the list tried to decode them it would throw
    await s.putInkPage({ topicId: a.id, order: 0, strokes: new Uint8Array([0xde, 0xad]) });
    await s.putInkPage({ topicId: a.id, order: 1, strokes: new Uint8Array([0xbe, 0xef]) });
    const out = await topicSummaries(s);
    expect(out.map((t) => [t.title, t.pageCount])).toEqual([["B", 0], ["A", 2]]);
    expect(out.find((t) => t.id === b.id)?.pageCount).toBe(0);
  });
});

describe("P6 read-only ink view", () => {
  it("P6-2 renders every stroke of a decoded page as a path", () => {
    const page = decodePage(encodePage(syntheticPage(3, 40))!);
    const svg = pageToSvg(page);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('viewBox="0 0 1000 1414"');
    expect(svg.match(/<path /g)).toHaveLength(3);
    expect(svg).toContain("fill=\"rgb(20,20,20)\"");
  });
  it("P6-2 a blank page renders an empty page, not an error", () => {
    const svg = pageToSvg({ strokes: [] });
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("<path");
  });
  it("P6-2 a page can use another height (PDF pages)", () => {
    expect(pageToSvg({ strokes: [] }, 562.5)).toContain('viewBox="0 0 1000 562.5"');
  });
});

describe("P6 preferences", () => {
  it("P6-3 layout defaults to side by side, persists, and ignores junk", () => {
    const st = memStorage();
    expect(getLayout(st)).toBe("side-by-side");
    setLayout(st, "tabs");
    expect(getLayout(st)).toBe("tabs");
    expect(getLayout(memStorage({ layout: "wat" }))).toBe("side-by-side");
  });
  it("sync settings round trip, and are null until both fields are set", () => {
    const st = memStorage();
    expect(getSyncSettings(st)).toBeNull();
    saveSyncSettings(st, { baseUrl: "192.168.1.5:8787/", token: "abc" });
    expect(getSyncSettings(st)).toEqual({ baseUrl: "http://192.168.1.5:8787", token: "abc" });
    expect(getSyncSettings(memStorage({ syncUrl: "http://x" }))).toBeNull();
  });
  it("normalizeUrl adds http, trims spaces and trailing slashes, keeps https", () => {
    expect(normalizeUrl(" 10.0.0.2:8787 ")).toBe("http://10.0.0.2:8787");
    expect(normalizeUrl("https://laptop.local/")).toBe("https://laptop.local");
    expect(normalizeUrl("   ")).toBe("");
  });
});

describe("P6 sync runner", () => {
  it("never runs two syncs at once, and runs once more if asked while busy", async () => {
    let active = 0, maxActive = 0, calls = 0;
    const gates: (() => void)[] = [];
    const runner = new SyncRunner(async () => {
      calls++; active++; maxActive = Math.max(maxActive, active);
      await new Promise<void>((r) => gates.push(r));
      active--;
      return calls;
    });
    const p = runner.trigger();
    runner.trigger(); runner.trigger(); // two more while the first is running
    await Promise.resolve();
    expect(calls).toBe(1);
    gates.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toBe(2); // one follow-up, not two
    gates.shift()!();
    await p;
    expect(calls).toBe(2);
    expect(maxActive).toBe(1);
  });
  it("can run again after it finished, and survives a failing sync", async () => {
    let calls = 0;
    const runner = new SyncRunner(async () => { calls++; if (calls === 1) throw new Error("boom"); return calls; });
    await expect(runner.trigger()).rejects.toThrow("boom");
    await expect(runner.trigger()).resolves.toBe(2);
  });
});
