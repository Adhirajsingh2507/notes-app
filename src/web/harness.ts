// Phase 0 harness: draw on the tablet, read page size and event-to-frame latency off the screen.
// Latency shown is pointer event -> next animation frame callback. It excludes display scan-out,
// so true touch-to-photon latency is a little higher. Compare against a native app by eye.
import getStroke from "perfect-freehand";
import { encodePage, type Stroke, type Point } from "../core/ink";

const W = 1000; // page units across the screen width
const canvas = document.getElementById("c") as HTMLCanvasElement;
const ctx = canvas.getContext("2d", { desynchronized: true })!;
const done = document.createElement("canvas"); // finished strokes cached here
const dctx = done.getContext("2d")!;
const statsEl = document.getElementById("stats")!;

let scale = 1;
function resize() {
  const dpr = Math.min(devicePixelRatio, 2);
  for (const c of [canvas, done]) { c.width = innerWidth * dpr; c.height = innerHeight * dpr; }
  canvas.style.width = innerWidth + "px"; canvas.style.height = innerHeight + "px";
  scale = (innerWidth / W) * dpr;
  redrawAll();
}

const strokes: Stroke[] = [];
let live: Point[] | null = null;
let liveStart = 0;
const lat: number[] = [];
let pendingEvent = 0;
let pageKB = 0;

function path(pts: Point[]) {
  const outline = getStroke(pts.map((p) => [p.x * scale, p.y * scale, p.p]), { size: 2.2 * scale * 2, thinning: 0.5, simulatePressure: false });
  const p = new Path2D();
  outline.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}
function redrawAll() {
  dctx.clearRect(0, 0, done.width, done.height);
  dctx.fillStyle = "#111";
  for (const s of strokes) dctx.fill(path(s.points));
  frame();
}
function frame() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(done, 0, 0);
  if (live && live.length) { ctx.fillStyle = "#111"; ctx.fill(path(live)); }
  if (pendingEvent) { lat.push(performance.now() - pendingEvent); if (lat.length > 300) lat.shift(); pendingEvent = 0; }
}

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  liveStart = performance.now();
  live = [toPoint(e)];
});
canvas.addEventListener("pointermove", (e) => {
  if (!live) return;
  const evs = e.getCoalescedEvents?.() ?? [e];
  for (const ev of evs) live.push(toPoint(ev));
  pendingEvent = e.timeStamp;
  requestAnimationFrame(frame);
});
const end = () => {
  if (!live) return;
  strokes.push({ id: strokes.length + 1, color: [17, 17, 17], width: 2.2, t: Math.round(liveStart), points: live });
  dctx.fillStyle = "#111"; dctx.fill(path(live));
  live = null;
  pageKB = (encodePage({ strokes })?.length ?? 0) / 1024;
  frame();
};
canvas.addEventListener("pointerup", end);
canvas.addEventListener("pointercancel", end);
function toPoint(e: PointerEvent): Point {
  return { x: e.clientX * (W / innerWidth), y: e.clientY * (W / innerWidth), p: e.pressure > 0 ? e.pressure : 0.5 };
}

const pct = (a: number[], q: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * q)] : 0);
let storage = "?";
navigator.storage?.estimate?.().then((s) => (storage = `${((s.usage ?? 0) / 1e6).toFixed(0)} MB used of ${((s.quota ?? 0) / 1e9).toFixed(1)} GB quota`));

function report() {
  const pts = strokes.reduce((n, s) => n + s.points.length, 0);
  return [
    `strokes ${strokes.length}  raw points ${pts}  page ${pageKB.toFixed(1)} KB (limit 150)`,
    `latency event->frame ms  median ${pct(lat, 0.5).toFixed(1)}  p95 ${pct(lat, 0.95).toFixed(1)}  (n=${lat.length})`,
    `desynchronized canvas: ${(ctx.getContextAttributes() as { desynchronized?: boolean }).desynchronized}  dpr ${devicePixelRatio}`,
    `RAM hint ${(navigator as { deviceMemory?: number }).deviceMemory ?? "?"} GB  cores ${navigator.hardwareConcurrency}  storage ${storage}`,
    `${navigator.userAgent}`,
  ].join("\n");
}
setInterval(() => (statsEl.textContent = report()), 500);
document.getElementById("clear")!.onclick = () => { strokes.length = 0; lat.length = 0; pageKB = 0; redrawAll(); };
document.getElementById("copy")!.onclick = () => navigator.clipboard?.writeText(report());
addEventListener("resize", resize);
resize();
