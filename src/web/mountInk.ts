import { InkEditor } from "../core/inkEditor";
import type { ClientStore } from "./clientStore";
import { InkCanvas } from "./InkCanvas";
import { loadPage, savePage } from "./inkSave";
import { pageToSvg } from "./svgPage";

export type Mounted = { refresh(): Promise<void>; destroy(): Promise<void> };
type Opts = { editable: boolean; onLocalChange: () => void };

const BTN = "padding:6px 10px;border:0;border-radius:6px;background:#444;color:#fff;font:inherit";

/** Tablet: write on pages. Laptop: look at the same pages as SVG (read only). */
export async function mountInk(host: HTMLElement, store: ClientStore, topicId: string, o: Opts): Promise<Mounted> {
  return o.editable ? mountWriter(host, store, topicId, o) : mountReader(host, store, topicId);
}

async function mountWriter(host: HTMLElement, store: ClientStore, topicId: string, o: Opts): Promise<Mounted> {
  host.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;min-height:0">
      <div class="tools" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:6px;background:#222;color:#fff">
        <button data-a="pen" style="${BTN};background:#3b82f6">Pen</button><button data-a="eraser" style="${BTN}">Eraser</button>
        <button data-c="17,17,17" style="${BTN};background:#111;padding:0;width:28px;height:28px;border-radius:50%;border:2px solid #fff"></button><button data-c="30,64,175" style="${BTN};background:#1e40af;padding:0;width:28px;height:28px;border-radius:50%;border:2px solid #fff"></button><button data-c="185,28,28" style="${BTN};background:#b91c1c;padding:0;width:28px;height:28px;border-radius:50%;border:2px solid #fff"></button>
        <button data-a="undo" style="${BTN}">Undo</button><button data-a="redo" style="${BTN}">Redo</button>
        <button data-a="prev" style="${BTN}">&lt;</button><span data-pg></span><button data-a="next" style="${BTN}">&gt;</button><button data-a="new" style="${BTN}">New page</button>
      </div>
      <div data-canvas style="flex:1;min-height:0"></div>
    </div>`;
  type Ref = { id?: string; editor: InkEditor };
  const pages: Ref[] = (await store.listInkPages(topicId)).map((r) => ({ id: r.id, editor: new InkEditor(loadPage(r)) }));
  if (!pages.length) pages.push({ editor: new InkEditor() });
  let cur = 0;
  const view = new InkCanvas(host.querySelector("[data-canvas]") as HTMLElement, pages[0].editor);
  let timer = 0;
  const save = async () => {
    clearTimeout(timer);
    const p = pages[cur];
    const rec = await savePage(store, p.editor, { topicId, order: cur, pageId: p.id });
    if (rec) { p.id = rec.id; o.onLocalChange(); }
  };
  view.onChange = () => { clearTimeout(timer); timer = window.setTimeout(save, 500); };
  const show = (i: number) => { cur = i; view.setEditor(pages[i].editor); host.querySelector("[data-pg]")!.textContent = `${i + 1} / ${pages.length}`; };
  const go = async (i: number) => { await save(); show(Math.max(0, Math.min(pages.length - 1, i))); };
  const tool = (t: "pen" | "eraser") => { view.tool = t; host.querySelectorAll<HTMLElement>("[data-a=pen],[data-a=eraser]").forEach((b) => (b.style.background = b.dataset.a === t ? "#3b82f6" : "#444")); };
  host.querySelector(".tools")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    if (b.dataset.c) { view.color = b.dataset.c.split(",").map(Number) as [number, number, number]; tool("pen"); return; }
    const a = b.dataset.a;
    if (a === "pen" || a === "eraser") tool(a);
    else if (a === "undo") pages[cur].editor.undo() && (view.refresh(), view.onChange());
    else if (a === "redo") pages[cur].editor.redo() && (view.refresh(), view.onChange());
    else if (a === "prev") void go(cur - 1);
    else if (a === "next") void go(cur + 1);
    else if (a === "new") void save().then(() => { pages.push({ editor: new InkEditor() }); show(pages.length - 1); });
  });
  show(0);
  return {
    refresh: async () => {}, // the tablet owns ink, so there is nothing to pull into the editor
    destroy: save,
  };
}

async function mountReader(host: HTMLElement, store: ClientStore, topicId: string): Promise<Mounted> {
  host.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;min-height:0">
      <div style="display:flex;gap:8px;align-items:center;padding:6px;background:#eee">
        <button data-a="prev">&lt;</button><span data-pg></span><button data-a="next">&gt;</button><span style="color:#777">read only, written on the tablet</span>
      </div>
      <div data-page style="flex:1;overflow:auto;padding:8px;background:#ddd"></div>
    </div>`;
  let cur = 0;
  let count = 0;
  const draw = async () => {
    const pages = await store.listInkPages(topicId);
    count = pages.length;
    cur = Math.min(cur, Math.max(0, count - 1));
    const el = host.querySelector("[data-page]")!;
    el.innerHTML = count ? pageToSvg(loadPage(pages[cur])) : '<p style="color:#666">No handwritten pages yet.</p>';
    host.querySelector("[data-pg]")!.textContent = count ? `${cur + 1} / ${count}` : "-";
  };
  host.querySelector("[data-a=prev]")!.addEventListener("click", () => { cur = Math.max(0, cur - 1); void draw(); });
  host.querySelector("[data-a=next]")!.addEventListener("click", () => { cur = Math.min(count - 1, cur + 1); void draw(); });
  await draw();
  return { refresh: draw, destroy: async () => {} };
}
