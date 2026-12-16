import { InkEditor } from "../core/inkEditor";
import type { ClientStore } from "./clientStore";
import { InkCanvas } from "./InkCanvas";
import { loadPage, savePage } from "./inkSave";
import { pageToSvg } from "./svgPage";

export type Mounted = { refresh(): Promise<void>; destroy(): Promise<void> };
type Opts = { editable: boolean; onLocalChange: () => void };

/** Tablet: write on pages. Laptop: look at the same pages as SVG (read only). */
export async function mountInk(host: HTMLElement, store: ClientStore, topicId: string, o: Opts): Promise<Mounted> {
  return o.editable ? mountWriter(host, store, topicId, o) : mountReader(host, store, topicId);
}

async function mountWriter(host: HTMLElement, store: ClientStore, topicId: string, o: Opts): Promise<Mounted> {
  host.innerHTML = `
    <div class="pane">
      <div class="fill" data-canvas></div>
      <div class="tools">
        <button data-a="pen" class="on">Pen</button><button data-a="eraser">Eraser</button><span class="sep"></span>
        <button data-c="17,17,17" class="sw on" style="background:#111" aria-label="Black"></button><button data-c="30,64,175" class="sw" style="background:#1e40af" aria-label="Blue"></button><button data-c="185,28,28" class="sw" style="background:#b91c1c" aria-label="Red"></button><span class="sep"></span>
        <button data-a="undo">Undo</button><button data-a="redo">Redo</button><span class="sep"></span>
        <button data-a="prev">&lt;</button><span data-pg></span><button data-a="next">&gt;</button><button data-a="new">+ Page</button>
      </div>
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
  const tool = (t: "pen" | "eraser") => { view.tool = t; host.querySelectorAll<HTMLElement>("[data-a=pen],[data-a=eraser]").forEach((b) => b.classList.toggle("on", b.dataset.a === t)); };
  host.querySelector(".tools")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    if (b.dataset.c) { host.querySelectorAll<HTMLElement>("[data-c]").forEach((x) => x.classList.toggle("on", x === b)); view.color = b.dataset.c.split(",").map(Number) as [number, number, number]; tool("pen"); return; }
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
    <div class="pane">
      <div class="bar2"><button data-a="prev">&lt;</button><span data-pg></span><button data-a="next">&gt;</button><span>Read only, written on the tablet</span></div>
      <div class="paper" data-page></div>
    </div>`;
  let cur = 0;
  let count = 0;
  const draw = async () => {
    const pages = await store.listInkPages(topicId);
    count = pages.length;
    cur = Math.min(cur, Math.max(0, count - 1));
    const el = host.querySelector("[data-page]")!;
    el.innerHTML = count ? pageToSvg(loadPage(pages[cur])) : '<p style="color:var(--mute)">No handwritten pages yet.</p>';
    host.querySelector("[data-pg]")!.textContent = count ? `${cur + 1} / ${count}` : "-";
  };
  host.querySelector("[data-a=prev]")!.addEventListener("click", () => { cur = Math.max(0, cur - 1); void draw(); });
  host.querySelector("[data-a=next]")!.addEventListener("click", () => { cur = Math.min(count - 1, cur + 1); void draw(); });
  await draw();
  return { refresh: draw, destroy: async () => {} };
}
