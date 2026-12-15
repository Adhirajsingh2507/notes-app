import { fitWithin } from "../core/image";

/** Resize to a 1600 px long edge and re-encode as WebP (camera EXIF is dropped by the re-encode). */
export async function compressImage(file: Blob, quality = 0.8): Promise<{ bytes: Uint8Array; mime: string; w: number; h: number }> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const { w, h } = fitWithin(bmp.width, bmp.height);
  const c = new OffscreenCanvas(w, h);
  c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const out = await c.convertToBlob({ type: "image/webp", quality });
  return { bytes: new Uint8Array(await out.arrayBuffer()), mime: out.type, w, h };
}
