import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { openClientStore } from "./clientStore";
import { savePage, loadPage } from "./inkSave";
import { InkEditor } from "../core/inkEditor";

const stroke = { color: [0, 0, 0] as [number, number, number], width: 2, t: 0, points: [{ x: 0, y: 0, p: 1 }, { x: 50, y: 50, p: 1 }] };
let n = 0;

describe("P2 saving pages", () => {
  it("P2-3 a blank new page is not saved", async () => {
    const s = await openClientStore({ name: `inksave-${++n}` });
    const t = await s.createTopic("t");
    expect(await savePage(s, new InkEditor(), { topicId: t.id, order: 0 })).toBeNull();
    expect(await s.listInkPages(t.id)).toEqual([]);
  });

  it("P2-3 erasing everything on a saved page saves it as blank", async () => {
    const s = await openClientStore({ name: `inksave-${++n}` });
    const t = await s.createTopic("t");
    const e = new InkEditor();
    e.addStroke(stroke);
    const first = (await savePage(s, e, { topicId: t.id, order: 0 }))!;
    e.eraseAt(25, 25, 3);
    e.commitErase();
    const second = (await savePage(s, e, { topicId: t.id, order: 0, pageId: first.id }))!;
    expect(second.id).toBe(first.id);
    expect(second.version).toBe(2);
    expect(loadPage(second).strokes).toEqual([]);
  });

  it("saved strokes load back", async () => {
    const s = await openClientStore({ name: `inksave-${++n}` });
    const t = await s.createTopic("t");
    const e = new InkEditor();
    e.addStroke(stroke);
    const rec = (await savePage(s, e, { topicId: t.id, order: 0 }))!;
    expect(loadPage((await s.getInkPage(rec.id))!).strokes).toHaveLength(1);
  });
});
