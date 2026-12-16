import type { Owner } from "../core/types";
import { InkEditor } from "../core/inkEditor";
import type { ClientStore, StoredAttachment } from "./clientStore";
import { compressImage } from "./imageImport";
import { InkCanvas } from "./InkCanvas";
import { loadPage } from "./inkSave";
import type { Mounted } from "./mountInk";
import { PdfDoc } from "./PdfDoc";

/** Images and PDFs of a topic. A PDF shows one page at a time with ink on top (written on the tablet, viewed on the laptop). */
export async function mountFiles(host: HTMLElement, store: ClientStore, topicId: string, role: Owner, onLocalChange: () => void): Promise<Mounted> {
  host.innerHTML = `
    <div class="pane">
      <div class="bar2">
        <label>Add image<input data-f="img" type="file" accept="image/*" hidden></label>
        <label>Add PDF<input data-f="pdf" type="file" accept="application/pdf" hidden></label>
        <button data-a="prev">&lt;</button><span data-pg></span><button data-a="next">&gt;</button><span data-info></span>
      </div>
      <div class="list" data-list></div>
      <div class="fill" data-view></div>
    </div>`;
  const $ = (s: string) => host.querySelector(s) as HTMLElement;
  const info = (t: string) => ($("[data-info]").textContent = t);

  const editors = new Map<number, InkEditor>();
  const view = new InkCanvas($("[data-view]"), new InkEditor());
  view.readOnly = role !== "tablet";
  let pdf: PdfDoc | null = null;
  let hash = "";
  let pageNo = 1;
  let timer = 0;
  let imgUrl = "";

  const saveOverlay = async () => {
    clearTimeout(timer);
    const e = editors.get(pageNo);
    if (!hash || !e) return;
    const bytes = e.encode();
    if (bytes || (await store.getOverlay(hash, pageNo))) { await store.putOverlay(hash, pageNo, bytes ?? new Uint8Array(0)); onLocalChange(); }
  };
  view.onChange = () => { clearTimeout(timer); timer = window.setTimeout(saveOverlay, 500); };

  const showPage = async (n: number) => {
    if (!pdf) return;
    await saveOverlay();
    pageNo = Math.max(1, Math.min(pdf.numPages, n));
    const r = await pdf.render(pageNo, Math.min(1600, Math.round(host.clientWidth * Math.min(devicePixelRatio, 2)) || 1000));
    if (!editors.has(pageNo)) {
      const o = await store.getOverlay(hash, pageNo);
      editors.set(pageNo, new InkEditor(o ? loadPage(o) : undefined));
    }
    view.setPage({ h: r.pageH, background: r.bitmap });
    view.setEditor(editors.get(pageNo)!);
    $("[data-pg]").textContent = `${pageNo} / ${pdf.numPages}`;
  };

  const openPdf = async (a: StoredAttachment) => {
    await saveOverlay();
    pdf?.destroy();
    editors.clear();
    hash = a.hash;
    clearImage();
    pdf = await PdfDoc.open((await store.getAttachment(a.hash))!.bytes);
    await showPage(1);
  };
  const clearImage = () => { host.querySelector("[data-img]")?.remove(); if (imgUrl) URL.revokeObjectURL(imgUrl); imgUrl = ""; };
  const openImage = async (a: StoredAttachment) => {
    clearImage();
    imgUrl = URL.createObjectURL(new Blob([(await store.getAttachment(a.hash))!.bytes as BlobPart], { type: "image/webp" }));
    const img = document.createElement("img");
    img.dataset.img = "1";
    img.src = imgUrl;
    img.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:var(--bg)";
    img.onclick = clearImage;
    $("[data-view]").appendChild(img);
  };

  const list = async () => {
    const el = $("[data-list]");
    el.textContent = "";
    for (const a of await store.listTopicAttachments(topicId)) {
      const link = document.createElement("a");
      link.textContent = `${a.kind}: ${a.name} (${(a.size / 1024).toFixed(0)} KB)`;
      link.onclick = () => void (a.kind === "pdf" ? openPdf(a) : openImage(a));
      el.appendChild(link);
    }
  };

  const add = async (kind: "image" | "pdf", file: File) => {
    let bytes: Uint8Array;
    let name = file.name;
    if (kind === "image") {
      const out = await compressImage(file);
      bytes = out.bytes;
      name = file.name.replace(/\.\w+$/, "") + ".webp";
      info(`${(file.size / 1024).toFixed(0)} KB -> ${(bytes.length / 1024).toFixed(0)} KB`);
    } else bytes = new Uint8Array(await file.arrayBuffer());
    const a = await store.putAttachment({ kind, name, bytes });
    await store.linkAttachment(topicId, a.hash);
    onLocalChange();
    await list();
    if (kind === "pdf") await openPdf(a);
  };
  for (const kind of ["image", "pdf"] as const) {
    (host.querySelector(`[data-f=${kind === "image" ? "img" : "pdf"}]`) as HTMLInputElement).onchange = (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) void add(kind, f);
    };
  }
  $("[data-a=prev]").onclick = () => void showPage(pageNo - 1);
  $("[data-a=next]").onclick = () => void showPage(pageNo + 1);
  await list();

  return {
    refresh: list,
    destroy: async () => { await saveOverlay(); pdf?.destroy(); clearImage(); },
  };
}
