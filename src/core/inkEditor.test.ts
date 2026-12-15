import { describe, it, expect } from "vitest";
import { InkEditor, cullStrokes } from "./inkEditor";
import { decodePage } from "./ink";

const line = (x0: number, y0: number, x1: number, y1: number) => ({
  color: [0, 0, 0] as [number, number, number],
  width: 2,
  t: 0,
  points: [{ x: x0, y: y0, p: 1 }, { x: x1, y: y1, p: 1 }],
});
const ids = (e: InkEditor) => e.toPage().strokes.map((s) => s.id);

describe("P2 ink editor", () => {
  it("P2-1 undo and redo restore the stroke list exactly", () => {
    const e = new InkEditor();
    e.addStroke(line(0, 0, 100, 0));
    e.addStroke(line(0, 50, 100, 50));
    e.addStroke(line(0, 100, 100, 100));
    expect(ids(e)).toEqual([1, 2, 3]);
    e.eraseAt(50, 50, 5);
    e.commitErase();
    expect(ids(e)).toEqual([1, 3]);
    e.undo(); // un-erase
    expect(ids(e)).toEqual([1, 2, 3]);
    e.undo(); // un-add 3
    expect(ids(e)).toEqual([1, 2]);
    e.redo();
    expect(ids(e)).toEqual([1, 2, 3]);
    e.redo(); // erase again
    expect(ids(e)).toEqual([1, 3]);
    expect(e.redo()).toBe(false);
  });

  it("P2-1 a new action clears redo", () => {
    const e = new InkEditor();
    e.addStroke(line(0, 0, 10, 0));
    e.undo();
    e.addStroke(line(0, 5, 10, 5));
    expect(e.redo()).toBe(false);
    expect(e.undo()).toBe(true);
    expect(e.undo()).toBe(false);
  });

  it("P2-1 one erase gesture is one undo step", () => {
    const e = new InkEditor();
    e.addStroke(line(0, 0, 100, 0));
    e.addStroke(line(0, 50, 100, 50));
    e.eraseAt(50, 0, 3);
    e.eraseAt(50, 50, 3);
    e.commitErase();
    expect(ids(e)).toEqual([]);
    e.undo();
    expect(ids(e)).toEqual([1, 2]);
  });

  it("P2-2 erase hits the segment between sampled points, and the page encodes without it", () => {
    const e = new InkEditor();
    e.addStroke(line(0, 0, 100, 0)); // only two sampled points, 100 apart
    e.addStroke(line(0, 50, 100, 50));
    expect(e.eraseAt(50, 1, 3)).toEqual([1]);
    e.commitErase();
    const out = decodePage(e.encode()!);
    expect(out.strokes.map((s) => s.id)).toEqual([2]);
  });

  it("P2-2 erase misses strokes that are far away", () => {
    const e = new InkEditor();
    e.addStroke(line(0, 0, 100, 0));
    expect(e.eraseAt(50, 40, 5)).toEqual([]);
  });

  it("P2-3 a page with only erased strokes is blank", () => {
    const e = new InkEditor();
    expect(e.isBlank()).toBe(true);
    e.addStroke(line(0, 0, 100, 0));
    expect(e.isBlank()).toBe(false);
    e.eraseAt(50, 0, 3);
    e.commitErase();
    expect(e.isBlank()).toBe(true);
    expect(e.encode()).toBeNull();
  });

  it("new strokes after loading a page get fresh ids", () => {
    const e = new InkEditor({ strokes: [{ id: 7, ...line(0, 0, 1, 1) }] });
    expect(e.addStroke(line(0, 0, 2, 2)).id).toBe(8);
  });

  it("P2-4 culling returns only strokes that intersect the viewport", () => {
    const strokes = [
      { id: 1, ...line(10, 10, 40, 40) },
      { id: 2, ...line(500, 500, 600, 600) },
      { id: 3, ...line(90, 90, 300, 300) }, // crosses the edge
    ];
    const vp = { x: 0, y: 0, w: 100, h: 100 };
    expect(cullStrokes(strokes, vp).map((s) => s.id)).toEqual([1, 3]);
  });
});
