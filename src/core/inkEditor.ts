import { encodePage, type Page, type Point, type Stroke } from "./ink";

type EditStroke = Stroke & { deleted?: boolean };
type Action = { kind: "add" | "erase"; ids: number[] };
export type Viewport = { x: number; y: number; w: number; h: number };

export class InkEditor {
  private strokes: EditStroke[];
  private undoStack: Action[] = [];
  private redoStack: Action[] = [];
  private pending: number[] = [];
  private nextId: number;

  constructor(page: Page = { strokes: [] }) {
    this.strokes = page.strokes.map((s) => ({ ...s }));
    this.nextId = this.strokes.reduce((m, s) => Math.max(m, s.id), 0) + 1;
  }

  addStroke(s: Omit<Stroke, "id">): Stroke {
    this.commitErase();
    const stroke: EditStroke = { ...s, id: this.nextId++ };
    this.strokes.push(stroke);
    this.undoStack.push({ kind: "add", ids: [stroke.id] });
    this.redoStack = [];
    return stroke;
  }

  /** Marks strokes near (x, y) deleted. Call commitErase() when the gesture ends so it is one undo step. */
  eraseAt(x: number, y: number, radius: number): number[] {
    const hit: number[] = [];
    for (const s of this.strokes) {
      if (s.deleted) continue;
      if (strokeDist(s.points, x, y) <= radius + s.width / 2) { s.deleted = true; hit.push(s.id); }
    }
    this.pending.push(...hit);
    return hit;
  }

  commitErase() {
    if (!this.pending.length) return;
    this.undoStack.push({ kind: "erase", ids: this.pending });
    this.redoStack = [];
    this.pending = [];
  }

  undo(): boolean {
    this.commitErase();
    const a = this.undoStack.pop();
    if (!a) return false;
    this.set(a.ids, a.kind === "erase" ? false : true); // undo erase restores, undo add hides
    this.redoStack.push(a);
    return true;
  }

  redo(): boolean {
    const a = this.redoStack.pop();
    if (!a) return false;
    this.set(a.ids, a.kind === "erase" ? true : false);
    this.undoStack.push(a);
    return true;
  }

  private set(ids: number[], deleted: boolean) {
    const want = new Set(ids);
    for (const s of this.strokes) if (want.has(s.id)) s.deleted = deleted;
  }

  toPage(): Page {
    return { strokes: this.strokes.filter((s) => !s.deleted).map(({ deleted, ...s }) => s) };
  }
  isBlank() { return !this.strokes.some((s) => !s.deleted && s.points.length > 0); }
  encode() { return encodePage(this.toPage()); }
}

function bbox(s: Stroke) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of s.points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const m = s.width;
  return { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m };
}

/** Only the strokes that touch the viewport need drawing. */
export function cullStrokes<T extends Stroke>(strokes: T[], vp: Viewport): T[] {
  return strokes.filter((s) => {
    const b = bbox(s);
    return b.x1 >= vp.x && b.x0 <= vp.x + vp.w && b.y1 >= vp.y && b.y0 <= vp.y + vp.h;
  });
}

function strokeDist(pts: Point[], x: number, y: number) {
  if (pts.length === 1) return Math.hypot(pts[0].x - x, pts[0].y - y);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2));
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return best;
}
