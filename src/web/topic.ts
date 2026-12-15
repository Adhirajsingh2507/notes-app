// Phase 3 demo page: one topic, a laptop block and a tablet block. You can only edit your own.
import type { Owner } from "../core/types";
import { openClientStore } from "./clientStore";
import { detectRole } from "./role";
import { createTextEditor } from "./TextEditor";

const role = detectRole();
const store = await openClientStore({ role });
const topic = (await store.listTopics())[0] ?? (await store.createTopic("Scratch"));
await store.ensureTextBlocks(topic.id);
document.getElementById("head")!.textContent = `${topic.title} - this device is the ${role}`;

for (const owner of ["laptop", "tablet"] as Owner[]) {
  const mine = owner === role;
  document.getElementById(`s-${owner}`)!.classList.toggle("ro", !mine);
  const block = (await store.getTextBlock(topic.id, owner))!;
  let timer = 0;
  createTextEditor(document.getElementById(`e-${owner}`)!, {
    content: block.content,
    editable: mine,
    onUpdate: (json) => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void store.putTextBlock(topic.id, owner, json), 500);
    },
  });
}
