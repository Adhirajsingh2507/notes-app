import type { Point } from "../core/ink";
import { cullStrokes, type InkEditor } from "../core/inkEditor";
import { strokePath } from "./draw";

import { PAGE_H, PAGE_W } from "../core/page";
export { PAGE_H, PAGE_W };

export type Tool = "pen" | "eraser";

/**
 * Finished strokes are drawn once onto an offscreen canvas. Each frame copies that and draws only the live stroke,
 * so a long page does not slow the pen down.
 */
export class InkCanvas {
  tool: Tool = "pen";
  color: [number, number, number] = [17, 17, 17];
  width = 2.2;
  onChange: () => void = () => {};
  /** the laptop views ink but never writes it */
  readOnly = false;

  private canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d", { desynchronized: true })!;
  private done = document.createElement("canvas");
  private dctx = this.done.getContext("2d")!;
  private pageH = PAGE_H;
  private bg: CanvasImageSource | null = null;
  private scale = 1;
  private ox = 0;
  private oy = 0;
  private live: Point[] | null = null;
  private liveStart = 0;
  private t0 = performance.now();
  private raf = 0;

  constructor(host: HTMLElement, private editor: InkEditor) {
    this.canvas.style.cssText = "touch-action:none;display:block;width:100%;height:100%";
    host.appendChild(this.canvas);
    this.canvas.addEventListener("pointerdown", (e) => this.down(e));
    this.canvas.addEventListener("pointermove", (e) => this.move(e));
    this.canvas.addEventListener("pointerup", () => this.up());
    this.canvas.addEventListener("pointercancel", () => this.up());
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  setEditor(e: InkEditor) { this.editor = e; this.redrawDone(); this.schedule(); }

  /** For PDF pages: the page height in page units and the rendered page to draw under the ink. */
  setPage(o: { h: number; background: CanvasImageSource | null }) { this.pageH = o.h; this.bg = o.background; this.resize(); }

  /** Call after undo, redo or loading. */
  refresh() { this.redrawDone(); this.schedule(); }

  private resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    for (const c of [this.canvas, this.done]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    this.scale = Math.min(this.canvas.width / PAGE_W, this.canvas.height / this.pageH);
    this.ox = (this.canvas.width - PAGE_W * this.scale) / 2;
    this.oy = (this.canvas.height - this.pageH * this.scale) / 2;
    this.redrawDone();
    this.schedule();
  }

  private redrawDone() {
    const d = this.dctx;
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.clearRect(0, 0, this.done.width, this.done.height);
    d.translate(this.ox, this.oy);
    // only strokes that touch the visible part of the page are drawn
    const vp = { x: -this.ox / this.scale, y: -this.oy / this.scale, w: this.done.width / this.scale, h: this.done.height / this.scale };
    for (const s of cullStrokes(this.editor.toPage().strokes, vp)) {
      d.fillStyle = `rgb(${s.color.join(",")})`;
      d.fill(strokePath(s.points, this.scale, s.width));
    }
  }

  private schedule() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.frame(); }); }

  private frame() {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = "#e5e5e5";
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.fillStyle = "#fff";
    c.fillRect(this.ox, this.oy, PAGE_W * this.scale, this.pageH * this.scale);
    if (this.bg) c.drawImage(this.bg, this.ox, this.oy, PAGE_W * this.scale, this.pageH * this.scale);
    c.drawImage(this.done, 0, 0);
    if (this.live?.length && this.tool === "pen") {
      c.translate(this.ox, this.oy);
      c.fillStyle = `rgb(${this.color.join(",")})`;
      c.fill(strokePath(this.live, this.scale, this.width));
    }
  }

  private toPoint(e: PointerEvent): Point {
    const r = this.canvas.getBoundingClientRect();
    const k = this.canvas.width / r.width;
    return {
      x: ((e.clientX - r.left) * k - this.ox) / this.scale,
      y: ((e.clientY - r.top) * k - this.oy) / this.scale,
      p: e.pressure > 0 ? e.pressure : 0.5,
    };
  }

  private down(e: PointerEvent) {
    if (this.readOnly) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.live = [this.toPoint(e)];
    this.liveStart = performance.now() - this.t0;
    if (this.tool === "eraser") this.eraseTo(this.live[0]);
  }

  private move(e: PointerEvent) {
    if (!this.live) return;
    for (const ev of e.getCoalescedEvents?.() ?? [e]) {
      const p = this.toPoint(ev);
      this.live.push(p);
      if (this.tool === "eraser") this.eraseTo(p);
    }
    this.schedule();
  }

  private eraseTo(p: Point) {
    if (this.editor.eraseAt(p.x, p.y, 8).length) this.redrawDone();
  }

  private up() {
    if (!this.live) return;
    if (this.tool === "pen") {
      this.editor.addStroke({ color: this.color, width: this.width, t: Math.round(this.liveStart), points: this.live });
    } else {
      this.editor.commitErase();
    }
    this.live = null;
    this.redrawDone();
    this.schedule();
    this.onChange();
  }
}
