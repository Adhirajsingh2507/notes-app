import { describe, it, expect } from "vitest";
import { sha256Hex } from "./hash";
import { fitWithin } from "./image";
import { Lru } from "./lru";
import { pageToView, viewToPage, OVERLAY_W } from "./overlay";

describe("P4 attachments core", () => {
  it("P4-1 hash is stable and matches the SHA-256 test vector", async () => {
    const abc = new TextEncoder().encode("abc");
    expect(await sha256Hex(abc)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex(abc.slice())).toBe(await sha256Hex(abc));
    expect(await sha256Hex(new Uint8Array([1]))).not.toBe(await sha256Hex(new Uint8Array([2])));
  });

  it("P4-2 resize keeps aspect ratio and caps the long edge at 1600", () => {
    expect(fitWithin(4000, 3000)).toEqual({ w: 1600, h: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ w: 1200, h: 1600 });
    expect(fitWithin(1600, 1600)).toEqual({ w: 1600, h: 1600 });
  });

  it("P4-2 small images are not enlarged, and odd sizes round to whole pixels", () => {
    expect(fitWithin(800, 600)).toEqual({ w: 800, h: 600 });
    const r = fitWithin(4001, 1999);
    expect(r.w).toBe(1600);
    expect(Number.isInteger(r.h)).toBe(true);
    expect(Math.abs(r.w / r.h - 4001 / 1999)).toBeLessThan(0.01);
  });

  it("P4-2 rejects empty or invalid sizes", () => {
    expect(() => fitWithin(0, 100)).toThrow();
    expect(() => fitWithin(100, NaN)).toThrow();
  });

  it("P4-3 page cache keeps at most N entries and evicts the least recently used", () => {
    const evicted: string[] = [];
    const c = new Lru<string, number>(3, (k) => evicted.push(k));
    c.set("a", 1); c.set("b", 2); c.set("c", 3);
    c.get("a"); // a is now the most recent, b the oldest
    c.set("d", 4);
    expect(evicted).toEqual(["b"]);
    expect(c.size).toBe(3);
    expect(c.has("b")).toBe(false);
    expect(c.get("a")).toBe(1);
    c.set("e", 5);
    expect(evicted).toEqual(["b", "c"]);
  });

  it("P4-3 replacing a key does not evict, and clear releases everything", () => {
    const evicted: string[] = [];
    const c = new Lru<string, number>(2, (k) => evicted.push(k));
    c.set("a", 1); c.set("b", 2); c.set("a", 9);
    expect(evicted).toEqual([]);
    expect(c.get("a")).toBe(9);
    c.clear();
    expect(evicted.sort()).toEqual(["a", "b"]);
    expect(c.size).toBe(0);
  });

  it("P4-4 overlay points round trip at any zoom", () => {
    const pdfPageWidth = 595; // points, A4 width
    for (const viewW of [320, 595, 800, 1234.5, 2400]) {
      for (const p of [{ x: 0, y: 0 }, { x: 123.4, y: 567.8 }, { x: OVERLAY_W, y: 1414 }]) {
        const v = pageToView(p, viewW);
        const back = viewToPage(v, viewW);
        expect(back.x).toBeCloseTo(p.x, 9);
        expect(back.y).toBeCloseTo(p.y, 9);
      }
    }
    expect(pdfPageWidth).toBeGreaterThan(0);
  });

  it("P4-4 the same ink lands on the same spot of the page at different zooms", () => {
    const p = { x: 250, y: 500 }; // a quarter across the page
    const small = pageToView(p, 400);
    const big = pageToView(p, 1600);
    expect(small.x / 400).toBeCloseTo(big.x / 1600, 9);
    expect(small.y / 400).toBeCloseTo(big.y / 1600, 9);
  });
});
