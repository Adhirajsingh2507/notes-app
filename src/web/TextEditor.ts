import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

export function createTextEditor(
  el: HTMLElement,
  o: { content: unknown; editable: boolean; onUpdate?: (json: unknown) => void },
) {
  return new Editor({
    element: el,
    extensions: [StarterKit],
    content: (o.content as object | null) ?? "",
    editable: o.editable,
    onUpdate: ({ editor }) => o.onUpdate?.(editor.getJSON()),
  });
}
