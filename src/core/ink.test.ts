import { describe, it, expect } from "vitest";
import { encodePage, decodePage, simplify, QUANT, type Page } from "./ink";
import { syntheticPage } from "./synth";

const TOL = 1 / QUANT; // one quantization step

describe("P0 ink codec", () => {
  it("P0-1 round trip stays within quantization tolerance", () => {
    const page: Page = {
      strokes: [
        { id: 1, color: [10, 20, 30], width: 2.5, t: 120, points: [
          { x: 10.1, y: 20.2, p: 0.5 }, { x: 15.7, y: 22.9, p: 0.8 }, { x: 40, y: 80, p: 1 } ] },
        { id: 2, color: [255, 0, 0], width: 4, t: 900, points: [{ x: 500, y: 700, p: 0.2 }, { x: 501, y: 702, p: 0.3 }] },
      ],
    };
    const bytes = encodePage(page, { tolerance: 0 })!;
    const out = decodePage(bytes);
    expect(out.strokes).toHaveLength(2);
    out.strokes.forEach((s, i) => {
      const o = page.strokes[i];
      expect(s.id).toBe(o.id);
      expect(s.color).toEqual(o.color);
      expect(s.width).toBeCloseTo(o.width, 1);
      expect(s.t).toBe(o.t);
      expect(s.points).toHaveLength(o.points.length);
      s.points.forEach((pt, j) => {
        expect(Math.abs(pt.x - o.points[j].x)).toBeLessThanOrEqual(TOL);
        expect(Math.abs(pt.y - o.points[j].y)).toBeLessThanOrEqual(TOL);
        expect(Math.abs(pt.p - o.points[j].p)).toBeLessThanOrEqual(1 / 255);
      });
    });
  });

  it("P0-2 simplify stays within tolerance and keeps endpoints", () => {
    const pts = Array.from({ length: 200 }, (_, i) => ({ x: i, y: Math.sin(i / 10) * 20, p: 0.5 }));
    const eps = 0.5;
    const out = simplify(pts, eps);
    expect(out.length).toBeLessThan(pts.length);
    expect(out[0]).toEqual(pts[0]);
    expect(out[out.length - 1]).toEqual(pts[pts.length - 1]);
    // every original point is within eps of the simplified polyline
    for (const p of pts) {
      let best = Infinity;
      for (let i = 1; i < out.length; i++) best = Math.min(best, segDist(p, out[i - 1], out[i]));
      expect(best).toBeLessThanOrEqual(eps + 1e-9);
    }
  });

  it("P0-3 empty page encodes to null", () => {
    expect(encodePage({ strokes: [] })).toBeNull();
    expect(encodePage({ strokes: [{ id: 1, color: [0, 0, 0], width: 1, t: 0, points: [] }] })).toBeNull();
  });

  it("P0-4 dense synthetic page is 150 KB or less", () => {
    const bytes = encodePage(syntheticPage(1000, 150))!;
    expect(bytes.length).toBeLessThanOrEqual(150 * 1024);
  });

  it("P0-5 corrupted bytes throw and never return partial data", () => {
    const bytes = encodePage(syntheticPage(20, 50))!;
    expect(() => decodePage(new Uint8Array([1, 2, 3]))).toThrow(/ink/i);
    expect(() => decodePage(bytes.slice(0, bytes.length - 5))).toThrow(/ink/i);
    const bad = bytes.slice();
    bad[0] ^= 0xff;
    expect(() => decodePage(bad)).toThrow(/ink/i);
  });
});

function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
