import { zlibSync, unzlibSync } from "fflate";

/** Page coordinates are floats in page units (a page is about 1000 wide). */
export type Point = { x: number; y: number; p: number };
export type Stroke = {
  id: number;
  color: [number, number, number];
  width: number;
  /** ms since the page was created */
  t: number;
  points: Point[];
};
export type Page = { strokes: Stroke[] };

/** Quantization steps per page unit: x and y are stored as int, error is at most 0.5 / QUANT. */
export const QUANT = 4;
const MAGIC = [0x4e, 0x50, 0x31]; // "NP1"

export class InkDecodeError extends Error {
  constructor(msg: string) {
    super(`ink: ${msg}`);
  }
}

/** Ramer-Douglas-Peucker, iterative so very long strokes cannot overflow the stack. */
export function simplify(pts: Point[], eps: number): Point[] {
  if (pts.length < 3 || eps <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1, wi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i], pts[a], pts[b]);
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > eps) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function segDist(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Returns null for a blank page so callers can skip saving it. */
export function encodePage(page: Page, opts: { tolerance?: number } = {}): Uint8Array | null {
  const tol = opts.tolerance ?? 0.5;
  const strokes = page.strokes.filter((s) => s.points.length > 0);
  if (strokes.length === 0) return null;

  const w = new Writer();
  w.varint(strokes.length);
  for (const s of strokes) {
    const pts = simplify(s.points, tol);
    w.varint(s.id);
    w.bytes(s.color);
    w.byte(Math.max(0, Math.min(255, Math.round(s.width * 10))));
    w.varint(Math.round(s.t));
    w.varint(pts.length);
    // separate planes (all dx, then all dy, then all pressure) compress better than interleaved
    let px = 0, py = 0;
    const qx = pts.map((p) => Math.round(p.x * QUANT));
    const qy = pts.map((p) => Math.round(p.y * QUANT));
    for (const x of qx) { w.zigzag(x - px); px = x; }
    for (const y of qy) { w.zigzag(y - py); py = y; }
    for (const p of pts) w.byte(Math.max(0, Math.min(255, Math.round(p.p * 255))));
  }
  const body = zlibSync(w.finish(), { level: 9 });
  const out = new Uint8Array(MAGIC.length + body.length);
  out.set(MAGIC, 0);
  out.set(body, MAGIC.length);
  return out;
}

export function decodePage(bytes: Uint8Array): Page {
  if (bytes.length === 0) return { strokes: [] }; // blank-page marker
  if (bytes.length < MAGIC.length + 2 || MAGIC.some((m, i) => bytes[i] !== m)) throw new InkDecodeError("bad header");
  let raw: Uint8Array;
  try {
    raw = unzlibSync(bytes.subarray(MAGIC.length));
  } catch (e) {
    throw new InkDecodeError(`bad compressed data (${(e as Error).message})`);
  }
  const r = new Reader(raw);
  const n = r.varint();
  if (n > raw.length) throw new InkDecodeError("bad stroke count");
  const strokes: Stroke[] = [];
  for (let i = 0; i < n; i++) {
    const id = r.varint();
    const color: [number, number, number] = [r.byte(), r.byte(), r.byte()];
    const width = r.byte() / 10;
    const t = r.varint();
    const count = r.varint();
    if (count > raw.length) throw new InkDecodeError("bad point count");
    const xs: number[] = [], ys: number[] = [];
    let x = 0, y = 0;
    for (let k = 0; k < count; k++) { x += r.zigzag(); xs.push(x / QUANT); }
    for (let k = 0; k < count; k++) { y += r.zigzag(); ys.push(y / QUANT); }
    const points: Point[] = [];
    for (let k = 0; k < count; k++) points.push({ x: xs[k], y: ys[k], p: r.byte() / 255 });
    strokes.push({ id, color, width, t, points });
  }
  if (!r.done()) throw new InkDecodeError("trailing bytes");
  return { strokes };
}

class Writer {
  private a: number[] = [];
  byte(b: number) { this.a.push(b & 0xff); }
  bytes(bs: ArrayLike<number>) { for (let i = 0; i < bs.length; i++) this.byte(bs[i]); }
  varint(n: number) {
    while (n >= 0x80) { this.a.push((n % 0x80) | 0x80); n = Math.floor(n / 0x80); }
    this.a.push(n);
  }
  zigzag(n: number) { this.varint(n >= 0 ? n * 2 : -n * 2 - 1); }
  finish() { return Uint8Array.from(this.a); }
}

class Reader {
  private i = 0;
  constructor(private b: Uint8Array) {}
  byte() {
    if (this.i >= this.b.length) throw new InkDecodeError("unexpected end");
    return this.b[this.i++];
  }
  varint() {
    let n = 0, mul = 1;
    for (let k = 0; k < 8; k++) {
      const c = this.byte();
      n += (c & 0x7f) * mul;
      if (c < 0x80) return n;
      mul *= 0x80;
    }
    throw new InkDecodeError("bad varint");
  }
  zigzag() { const n = this.varint(); return n % 2 === 0 ? n / 2 : -(n + 1) / 2; }
  done() { return this.i === this.b.length; }
}
