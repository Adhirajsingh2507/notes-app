export const MAX_EDGE = 1600;

/** Size to resize an image to: long edge capped at maxEdge, aspect ratio kept, never enlarged. */
export function fitWithin(w: number, h: number, maxEdge = MAX_EDGE): { w: number; h: number } {
  if (!(w > 0) || !(h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) throw new Error(`bad image size ${w}x${h}`);
  const long = Math.max(w, h);
  if (long <= maxEdge) return { w: Math.round(w), h: Math.round(h) };
  const k = maxEdge / long;
  return w >= h ? { w: maxEdge, h: Math.max(1, Math.round(h * k)) } : { w: Math.max(1, Math.round(w * k)), h: maxEdge };
}
