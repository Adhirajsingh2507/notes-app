/**
 * Ink on a PDF page is stored in page units where the page is OVERLAY_W wide, whatever the PDF's own size
 * or the zoom. That keeps ink on the same spot of the page at any zoom and on any device.
 */
export const OVERLAY_W = 1000;

export const pageToView = (p: { x: number; y: number }, viewW: number) => ({ x: (p.x * viewW) / OVERLAY_W, y: (p.y * viewW) / OVERLAY_W });
export const viewToPage = (p: { x: number; y: number }, viewW: number) => ({ x: (p.x * OVERLAY_W) / viewW, y: (p.y * OVERLAY_W) / viewW });
