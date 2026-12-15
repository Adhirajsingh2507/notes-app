import getStroke from "perfect-freehand";
import type { Point } from "../core/ink";

/** Outline of a stroke as a Path2D, in canvas pixels. `scale` converts page units to pixels. */
export function strokePath(pts: Point[], scale: number, width: number): Path2D {
  const outline = getStroke(
    pts.map((p) => [p.x * scale, p.y * scale, p.p]),
    { size: width * scale * 2, thinning: 0.5, simulatePressure: false },
  );
  const p = new Path2D();
  outline.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}
