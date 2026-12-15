// Phase 4 demo page: add images (compressed) and PDFs, view a PDF one page at a time, write on it.
import { InkEditor } from "../core/inkEditor";
import { OVERLAY_W } from "../core/overlay";
import { openClientStore, type StoredAttachment } from "./clientStore";
import { compressImage } from "./imageImport";
import { InkCanvas } from "./InkCanvas";
import { loadPage } from "./inkSave";
import { PdfDoc } from "./PdfDoc";

const $ = (id: string) => document.getElementById(id)!;
const store = await openClientStore();
const topic = (await store.listTopics())[0] ?? (await store.createTopic("Scratch"));
const info = (t: string) => ($("info").textContent = t);

const editors = new Map<number, InkEditor>();
const view = new InkCanvas($("host"), new InkEditor());
let pdf: PdfDoc | null = null;
let hash = "";
let pageNo = 1;
let timer = 0;

async function saveOverlay() {
  clearTimeout(timer);
  const e = editors.get(pageNo);
  if (!hash || !e) return; // nothing open yet
  const bytes = e.encode();
  // a blank overlay is only written if one already exists, same rule as ink pages
  if (bytes || (await store.getOverlay(hash, pageNo))) await store.putOverlay(hash, pageNo, bytes ?? new Uint8Array(0));
}
view.onChange = () => { clearTimeout(timer); timer = window.setTimeout(saveOverlay, 500); };

async function showPage(n: number) {
  if (!pdf) return;
  await saveOverlay();
  pageNo = Math.max(1, Math.min(pdf.numPages, n));
  const r = await pdf.render(pageNo, Math.min(1600, Math.round(innerWidth * Math.min(devicePixelRatio, 2))));
  if (!editors.has(pageNo)) {
    const o = await store.getOverlay(hash, pageNo);
    editors.set(pageNo, new InkEditor(o ? loadPage(o) : undefined));
  }
  view.setPage({ h: r.pageH, background: r.bitmap });
  view.setEditor(editors.get(pageNo)!);
  $("pg").textContent = `${pageNo} / ${pdf.numPages}`;
  info(`rendered pages in memory: ${pdf.cached}`);
}

async function openPdf(a: StoredAttachment) {
  await saveOverlay();
  pdf?.destroy();
  editors.clear();
  hash = a.hash;
  pdf = await PdfDoc.open((await store.getAttachment(a.hash))!.bytes);
  await showPage(1);
}

async function refreshList() {
  const list = $("list");
  list.textContent = "";
  for (const a of await store.listTopicAttachments(topic.id)) {
    const el = document.createElement("a");
    el.textContent = `${a.kind}: ${a.name} (${(a.size / 1024).toFixed(0)} KB)`;
    el.onclick = () => (a.kind === "pdf" ? openPdf(a) : window.open(URL.createObjectURL(new Blob([]))));
    list.appendChild(el);
  }
}

($("img") as HTMLInputElement).onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  const out = await compressImage(f);
  const a = await store.putAttachment({ kind: "image", name: f.name.replace(/\.\w+$/, "") + ".webp", bytes: out.bytes });
  await store.linkAttachment(topic.id, a.hash);
  info(`image ${(f.size / 1024).toFixed(0)} KB -> ${(out.bytes.length / 1024).toFixed(0)} KB (${out.w}x${out.h})`);
  await refreshList();
};
($("pdf") as HTMLInputElement).onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  const a = await store.putAttachment({ kind: "pdf", name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  await store.linkAttachment(topic.id, a.hash);
  await refreshList();
  await openPdf(a);
};
const setTool = (t: "pen" | "eraser") => { view.tool = t; $("pen").classList.toggle("on", t === "pen"); $("eraser").classList.toggle("on", t === "eraser"); };
$("pen").onclick = () => setTool("pen");
$("eraser").onclick = () => setTool("eraser");
$("undo").onclick = () => { editors.get(pageNo)?.undo() && (view.refresh(), view.onChange()); };
$("prev").onclick = () => showPage(pageNo - 1);
$("next").onclick = () => showPage(pageNo + 1);
addEventListener("pagehide", () => void saveOverlay());
void OVERLAY_W;
await refreshList();
