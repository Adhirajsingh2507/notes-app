import getStroke from "perfect-freehand";
import type { Point } from "../core/ink";

/** Outline polygon of a stroke. `scale` converts page units to output units. */
export function strokeOutline(pts: Point[], scale: number, width: number): number[][] {
  return getStroke(
    pts.map((p) => [p.x * scale, p.y * scale, p.p]),
    { size: width * scale * 2, thinning: 0.5, simulatePressure: false },
  );
}

/** The same outline as a Path2D, in canvas pixels. */
export function strokePath(pts: Point[], scale: number, width: number): Path2D {
  const p = new Path2D();
  strokeOutline(pts, scale, width).forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}
