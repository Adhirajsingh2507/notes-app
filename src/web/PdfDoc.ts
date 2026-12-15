import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Lru } from "../core/lru";
import { OVERLAY_W } from "../core/overlay";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type RenderedPage = { bitmap: ImageBitmap; pageH: number };

/**
 * One page is rendered at a time. The last few rendered pages stay in a small cache and are released when evicted,
 * so a 15 slide PDF never holds 15 bitmaps in memory.
 */
export class PdfDoc {
  private cache = new Lru<string, RenderedPage>(3, (_k, v) => v.bitmap.close());
  private constructor(private task: pdfjs.PDFDocumentLoadingTask, private doc: pdfjs.PDFDocumentProxy) {}

  static async open(bytes: Uint8Array) {
    // pdf.js takes ownership of the buffer it is given, so hand it a copy
    const task = pdfjs.getDocument({ data: bytes.slice() });
    return new PdfDoc(task, await task.promise);
  }
  get numPages() { return this.doc.numPages; }

  /** `pageH` is in page units (page width = OVERLAY_W), which is what ink overlays use. */
  async render(pageNo: number, widthPx: number): Promise<RenderedPage> {
    const key = `${pageNo}@${Math.round(widthPx)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const page = await this.doc.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: widthPx / base.width });
    const c = new OffscreenCanvas(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvasContext: c.getContext("2d") as unknown as CanvasRenderingContext2D, canvas: c as unknown as HTMLCanvasElement, viewport }).promise;
    page.cleanup();
    const out = { bitmap: await createImageBitmap(c), pageH: (OVERLAY_W * base.height) / base.width };
    this.cache.set(key, out);
    return out;
  }
  get cached() { return this.cache.size; }
  destroy() { this.cache.clear(); void this.task.destroy(); }
}
