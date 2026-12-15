// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { createTextEditor } from "./TextEditor";

describe("P3 text editor", () => {
  it("P3-2 an editor for the block this device does not own is read-only", () => {
    const el = document.createElement("div");
    const ro = createTextEditor(el, { content: null, editable: false });
    expect(ro.isEditable).toBe(false);
    ro.destroy();
    const rw = createTextEditor(document.createElement("div"), { content: null, editable: true });
    expect(rw.isEditable).toBe(true);
    rw.destroy();
  });

  it("reports content changes as JSON", () => {
    let last: unknown = null;
    const e = createTextEditor(document.createElement("div"), { content: null, editable: true, onUpdate: (j) => (last = j) });
    e.commands.insertContent("hello");
    expect(JSON.stringify(last)).toContain("hello");
    e.destroy();
  });
});
