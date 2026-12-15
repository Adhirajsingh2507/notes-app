import type { Owner } from "../core/types";
import type { ClientStore } from "./clientStore";
import type { Mounted } from "./mountInk";
import { createTextEditor } from "./TextEditor";

/** Both blocks of a topic are shown. Only the one this device owns can be edited. */
export async function mountText(host: HTMLElement, store: ClientStore, topicId: string, role: Owner, onLocalChange: () => void): Promise<Mounted> {
  await store.ensureTextBlocks(topicId);
  host.innerHTML = (["laptop", "tablet"] as Owner[])
    .map((o) => `<h3 style="margin:8px 0 2px;font-size:12px;text-transform:uppercase;color:#666">Typed on ${o}${o === role ? "" : " (read only)"}</h3><div data-o="${o}" class="tb"></div>`)
    .join("");
  const editors = {} as Record<Owner, ReturnType<typeof createTextEditor>>;
  const timers: Partial<Record<Owner, number>> = {};
  const pendingJson: Partial<Record<Owner, unknown>> = {};
  const flush = async (o: Owner) => {
    clearTimeout(timers[o]);
    if (pendingJson[o] === undefined) return;
    const json = pendingJson[o];
    pendingJson[o] = undefined;
    await store.putTextBlock(topicId, o, json);
    onLocalChange();
  };
  for (const o of ["laptop", "tablet"] as Owner[]) {
    const b = (await store.getTextBlock(topicId, o))!;
    editors[o] = createTextEditor(host.querySelector(`[data-o=${o}]`) as HTMLElement, {
      content: b.content,
      editable: o === role,
      onUpdate: (json) => { pendingJson[o] = json; clearTimeout(timers[o]); timers[o] = window.setTimeout(() => void flush(o), 500); },
    });
  }
  return {
    // pull the other device's text into its read-only editor
    refresh: async () => {
      const other: Owner = role === "laptop" ? "tablet" : "laptop";
      const b = await store.getTextBlock(topicId, other);
      if (b && JSON.stringify(editors[other].getJSON()) !== JSON.stringify(b.content)) editors[other].commands.setContent(b.content as object, { emitUpdate: false });
    },
    destroy: async () => {
      await Promise.all((["laptop", "tablet"] as Owner[]).map(flush));
      Object.values(editors).forEach((e) => e.destroy());
    },
  };
}
