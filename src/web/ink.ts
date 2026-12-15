// Phase 2 demo page: write on pages of one topic, saved to the local store.
import { InkEditor } from "../core/inkEditor";
import { openClientStore } from "./clientStore";
import { InkCanvas } from "./InkCanvas";
import { loadPage, savePage } from "./inkSave";

const $ = (id: string) => document.getElementById(id)!;
const store = await openClientStore();
const topic = (await store.listTopics())[0] ?? (await store.createTopic("Scratch"));

type PageRef = { id?: string; editor: InkEditor };
const pages: PageRef[] = (await store.listInkPages(topic.id)).map((r) => ({ id: r.id, editor: new InkEditor(loadPage(r)) }));
if (!pages.length) pages.push({ editor: new InkEditor() });
let cur = 0;

const view = new InkCanvas($("host"), pages[0].editor);
let timer = 0;
async function save() {
  clearTimeout(timer);
  const p = pages[cur];
  const rec = await savePage(store, p.editor, { topicId: topic.id, order: cur, pageId: p.id });
  if (rec) p.id = rec.id;
}
view.onChange = () => { clearTimeout(timer); timer = window.setTimeout(save, 500); };

function show(i: number) {
  cur = i;
  view.setEditor(pages[i].editor);
  $("pg").textContent = `${i + 1} / ${pages.length}`;
}
async function go(i: number) { await save(); show(Math.max(0, Math.min(pages.length - 1, i))); }

const setTool = (t: "pen" | "eraser") => { view.tool = t; $("pen").classList.toggle("on", t === "pen"); $("eraser").classList.toggle("on", t === "eraser"); };
$("pen").onclick = () => setTool("pen");
$("eraser").onclick = () => setTool("eraser");
document.querySelectorAll<HTMLElement>(".sw").forEach((b) => (b.onclick = () => { view.color = b.dataset.c!.split(",").map(Number) as [number, number, number]; setTool("pen"); }));
$("undo").onclick = () => { pages[cur].editor.undo() && (view.refresh(), view.onChange()); };
$("redo").onclick = () => { pages[cur].editor.redo() && (view.refresh(), view.onChange()); };
$("prev").onclick = () => go(cur - 1);
$("next").onclick = () => go(cur + 1);
$("new").onclick = async () => { await save(); pages.push({ editor: new InkEditor() }); show(pages.length - 1); };
addEventListener("pagehide", () => void save());
show(0);
