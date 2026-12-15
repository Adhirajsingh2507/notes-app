import type { Page, Stroke } from "./ink";

/** Seeded so tests and the measure script give the same numbers every run. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth handwriting-like curves sampled densely, like raw pen events. */
export function syntheticPage(strokeCount: number, rawPointsPerStroke: number, seed = 1): Page {
  const rand = rng(seed);
  const strokes: Stroke[] = [];
  for (let i = 0; i < strokeCount; i++) {
    let x = rand() * 900 + 50, y = rand() * 1300 + 50, a = rand() * Math.PI * 2;
    const points = [];
    for (let k = 0; k < rawPointsPerStroke; k++) {
      a += (rand() - 0.5) * 0.5;
      x += Math.cos(a) * 0.8;
      y += Math.sin(a) * 0.8;
      points.push({ x, y, p: 0.5 + 0.4 * Math.sin(k / 12) });
    }
    strokes.push({ id: i + 1, color: [20, 20, 20], width: 2, t: i * 400, points });
  }
  return { strokes };
}
