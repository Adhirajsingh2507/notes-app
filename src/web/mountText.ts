import type { Owner } from "../core/types";
import type { ClientStore } from "./clientStore";
import type { Mounted } from "./mountInk";
import { createTextEditor } from "./TextEditor";
import { renderMarkdown } from "./markdown";

/** Both blocks of a topic are shown. Only the one this device owns can be edited. */
export async function mountText(host: HTMLElement, store: ClientStore, topicId: string, role: Owner, onLocalChange: () => void): Promise<Mounted> {
  await store.ensureTextBlocks(topicId);
  const other: Owner = role === "laptop" ? "tablet" : "laptop";
  // The laptop block is a Markdown file in the Obsidian vault. The tablet block is the app's own rich text.
  host.innerHTML = `
    <h3 class="tbh">Laptop note${role === "laptop" ? " (also in Obsidian)" : " (read only)"}</h3>
    ${role === "laptop" ? `<textarea class="md-src" spellcheck="true" placeholder="Markdown"></textarea>` : ""}
    <div class="tb md"></div>
    <h3 class="tbh">Typed on tablet${role === "tablet" ? "" : " (read only)"}</h3><div data-o="tablet" class="tb"></div>`;
  const view = host.querySelector(".md") as HTMLElement;
  const src = host.querySelector<HTMLTextAreaElement>(".md-src");
  const mdOf = async () => ((await store.getTextBlock(topicId, "laptop"))?.content as { md?: string } | undefined)?.md ?? "";
  let seen = await mdOf(); // the text the current edit started from
  const show = (md: string) => (view.innerHTML = renderMarkdown(md));
  show(seen);

  let timer = 0;
  let pending: unknown;
  let mdTimer = 0;
  let typed: string | undefined;
  const flushMd = async () => {
    clearTimeout(mdTimer);
    if (typed === undefined) return;
    const md = typed;
    typed = undefined;
    const base = seen;
    seen = md;
    await store.putTextBlock(topicId, "laptop", { md, base });
    onLocalChange();
  };
  if (src) {
    src.value = seen;
    src.oninput = () => { typed = src.value; show(typed); clearTimeout(mdTimer); mdTimer = window.setTimeout(() => void flushMd(), 500); };
  }

  const flush = async () => {
    clearTimeout(timer);
    if (pending === undefined) return;
    const json = pending;
    pending = undefined;
    await store.putTextBlock(topicId, "tablet", json);
    onLocalChange();
  };
  const tablet = createTextEditor(host.querySelector("[data-o=tablet]") as HTMLElement, {
    content: (await store.getTextBlock(topicId, "tablet"))!.content,
    editable: role === "tablet",
    onUpdate: (json) => { pending = json; clearTimeout(timer); timer = window.setTimeout(() => void flush(), 500); },
  });

  return {
    // show what arrived from the other device or from Obsidian, but never over something still being typed
    refresh: async () => {
      const md = await mdOf();
      if (typed === undefined && md !== seen) {
        seen = md;
        if (src) src.value = md;
        show(md);
      }
      if (other === "tablet") {
        const b = await store.getTextBlock(topicId, "tablet");
        if (b && JSON.stringify(tablet.getJSON()) !== JSON.stringify(b.content)) tablet.commands.setContent(b.content as object, { emitUpdate: false });
      }
    },
    destroy: async () => {
      await Promise.all([flushMd(), flush()]);
      tablet.destroy();
    },
  };
}
