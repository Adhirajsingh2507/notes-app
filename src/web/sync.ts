import { fromB64, toB64 } from "../core/b64";
import { sha256Hex } from "../core/hash";
import { canWrite } from "../core/ownership";
import type { ClientStore } from "./clientStore";

export type SyncOpts = {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  /** attachments up to this size are pushed before bigger ones */
  smallLimit?: number;
  /** upload chunk size in bytes */
  chunk?: number;
  /** changes pulled per request */
  batch?: number;
};
export type SyncResult =
  | { ok: true; pushed: number; pulled: number; downloaded: number; cursor: number }
  | { ok: false; reason: "unreachable" | "unauthorized" | "error"; detail?: string };

class Unauthorized extends Error {}
type Pending = { hash: string; kind: "image" | "pdf"; name: string; size: number };
type Wire = { seq: number; entity: string; entityId: string; record: Record<string, any> | null };

/** Same id characters the server accepts, with ":" left readable (text block ids contain one). */
const seg = (id: string) => encodeURIComponent(id).replace(/%3A/gi, ":");

/**
 * One sync pass: push what changed here, pull what changed on the laptop, then download missing files.
 * It never throws for a network problem. If the laptop is not reachable it returns ok:false and leaves everything queued.
 */
export async function syncOnce(store: ClientStore, o: SyncOpts): Promise<SyncResult> {
  try {
    return await run(store, o);
  } catch (e) {
    if (e instanceof Unauthorized) return { ok: false, reason: "unauthorized" };
    const name = (e as Error).name;
    if (e instanceof TypeError || name === "AbortError" || name === "TimeoutError") return { ok: false, reason: "unreachable" };
    return { ok: false, reason: "error", detail: String((e as Error).message ?? e) };
  }
}

async function run(store: ClientStore, o: SyncOpts): Promise<SyncResult> {
  const f = o.fetch ?? ((u: string, i?: RequestInit) => fetch(u, i));
  const smallLimit = o.smallLimit ?? 2 * 1024 * 1024;
  const chunk = o.chunk ?? 4 * 1024 * 1024;
  const batch = o.batch ?? 200;
  const db = store.db;

  const req = async (method: string, path: string, body?: BodyInit, type?: string) => {
    const r = await f(o.baseUrl + path, {
      method,
      headers: { Authorization: `Bearer ${o.token}`, ...(type ? { "Content-Type": type } : {}) },
      body,
      signal: AbortSignal.timeout(60_000),
    });
    if (r.status === 401) throw new Unauthorized();
    return r;
  };
  const putJson = async (path: string, rec: unknown) => {
    const r = await req("PUT", path, JSON.stringify(rec), "application/json");
    if (!r.ok) throw new Error(`push ${path} failed: ${r.status}`);
  };
  /** Clears `dirty` only if the record was not edited again while it was being pushed. */
  const markClean = async (storeName: string, key: string, unchanged: (cur: any) => boolean) => {
    const tx = db.transaction(storeName, "readwrite");
    const cur = await tx.store.get(key);
    if (cur && unchanged(cur)) await tx.store.put({ ...cur, dirty: 0 });
    await tx.done;
  };
  const dirty = async (storeName: string) => ((await db.getAll(storeName)) as any[]).filter((r) => r.dirty === 1);

  // a different epoch means the laptop was restored from a backup: start over (see resetForNewServer)
  const hello = (await (await req("GET", "/hello")).json()) as { epoch: string };
  const known: string | undefined = await db.get("meta", "epoch");
  if (known !== undefined && known !== hello.epoch) await resetForNewServer(store);
  if (known !== hello.epoch) await db.put("meta", hello.epoch, "epoch");

  let pushed = 0;

  // 1. topics are tiny, so they go first
  for (const t of await dirty("topics")) {
    await putJson(`/topic/${seg(t.id)}`, { id: t.id, title: t.title, updatedAt: t.updatedAt, deleted: t.deleted, folder: t.folder });
    await markClean("topics", t.id, (c) => c.updatedAt === t.updatedAt);
    pushed++;
  }
  // 2. ink, the thing you would hate to lose
  for (const p of await dirty("inkPages")) {
    await putJson(`/ink/${seg(p.id)}`, { id: p.id, topicId: p.topicId, order: p.order, strokes: toB64(p.strokes), version: p.version, updatedAt: p.updatedAt });
    await markClean("inkPages", p.id, (c) => c.version === p.version);
    pushed++;
  }
  for (const p of await dirty("pdfOverlays")) {
    await putJson(`/overlay/${seg(p.id)}`, { id: p.id, attachmentHash: p.attachmentHash, pageNo: p.pageNo, strokes: toB64(p.strokes), version: p.version, updatedAt: p.updatedAt });
    await markClean("pdfOverlays", p.id, (c) => c.version === p.version);
    pushed++;
  }
  // 3. typed text (only the block this device owns can be dirty)
  for (const b of await dirty("textBlocks")) {
    await putJson(`/text/${seg(b.id)}`, { id: b.id, topicId: b.topicId, owner: b.owner, content: b.content, version: b.version, updatedAt: b.updatedAt });
    await markClean("textBlocks", b.id, (c) => c.version === b.version);
    // edited again while it was being pushed: that edit starts from what the laptop has now
    const md = (b.content as { md?: string }).md;
    const cur = await db.get("textBlocks", b.id);
    if (md !== undefined && cur?.dirty) await db.put("textBlocks", { ...cur, content: { ...cur.content, base: md } });
    pushed++;
  }
  for (const r of await dirty("attachmentRefs")) {
    await putJson(`/attref/${seg(r.id)}`, { id: r.id, topicId: r.topicId, hash: r.hash });
    await markClean("attachmentRefs", r.id, () => true);
    pushed++;
  }
  // 4. files, small ones first so a big PDF never holds them up
  const files = (await dirty("attachments")).sort((a, b) => a.size - b.size);
  const order = [...files.filter((a) => a.size <= smallLimit), ...files.filter((a) => a.size > smallLimit)];
  for (const a of order) {
    const st = await (await req("GET", `/att/${a.hash}/status`)).json();
    if (!st.complete) {
      const data = (await store.getAttachment(a.hash))!.bytes;
      let off: number = st.have;
      let retries = 0;
      while (off < data.length) {
        const end = Math.min(off + chunk, data.length);
        const r = await req("PUT", `/att/${a.hash}?offset=${off}&total=${data.length}&kind=${a.kind}&name=${encodeURIComponent(a.name)}`, data.subarray(off, end) as unknown as BodyInit, "application/octet-stream");
        if (r.status === 409 && retries++ < 3) { off = (await r.json()).received; continue; } // server is at a different offset: continue from there
        if (!r.ok) throw new Error(`upload of ${a.name} failed: ${r.status}`);
        const j = await r.json();
        off = j.received;
        if (j.complete) break;
      }
    }
    await markClean("attachments", a.hash, () => true);
    pushed++;
  }

  // 5. pull. The cursor moves only after a whole batch is applied, so a dropped connection just repeats work.
  let cursor = await store.getCursor();
  let pulled = 0;
  let pending: Pending[] = (await db.get("meta", "pending")) ?? [];
  for (;;) {
    const j = (await (await req("GET", `/changes?since=${cursor}&limit=${batch}`)).json()) as { changes: Wire[]; more: boolean };
    if (!j.changes.length) break;
    for (const c of j.changes) {
      const missing = await applyRemote(store, c);
      if (missing && !pending.some((p) => p.hash === missing.hash)) pending.push(missing);
      pulled++;
    }
    await db.put("meta", pending, "pending"); // before the cursor, so a crash between the two loses no download
    cursor = j.changes[j.changes.length - 1].seq;
    await store.setCursor(cursor);
    if (!j.more) break;
  }

  // 6. download files that other devices added
  let downloaded = 0;
  for (const p of [...pending]) {
    const r = await req("GET", `/att/${p.hash}`);
    if (!r.ok) throw new Error(`download of ${p.name} failed: ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if ((await sha256Hex(bytes)) !== p.hash) throw new Error(`download of ${p.name} is corrupt`);
    const tx = db.transaction(["attachments", "attachmentData"], "readwrite");
    await tx.objectStore("attachments").put({ ...p, dirty: 0, addedAt: Date.now() });
    await tx.objectStore("attachmentData").put(bytes, p.hash);
    await tx.done;
    pending = pending.filter((x) => x.hash !== p.hash);
    await db.put("meta", pending, "pending");
    downloaded++;
  }

  return { ok: true, pushed, pulled, downloaded, cursor };
}

/** Applies one remote record. A remote copy wins only if it is newer, so echoes of our own pushes change nothing. */
async function applyRemote(store: ClientStore, c: Wire): Promise<Pending | null> {
  const r = c.record;
  if (!r) return null;
  const db = store.db;
  const newer = async (storeName: string, key: string, isNewer: (local: any) => boolean) => {
    const local = await db.get(storeName, key);
    return !local || isNewer(local);
  };
  switch (c.entity) {
    case "topic":
      if (await newer("topics", r.id, (l) => l.updatedAt < r.updatedAt)) await db.put("topics", { ...r, dirty: 0 });
      break;
    case "ink_page":
      if (await newer("inkPages", r.id, (l) => l.version < r.version)) await db.put("inkPages", { ...r, strokes: fromB64(r.strokes), dirty: 0 });
      break;
    case "text_block":
      if (await newer("textBlocks", r.id, (l) => l.version < r.version && !(l.dirty && l.content?.md !== undefined))) await db.put("textBlocks", { ...r, dirty: 0 });
      break;
    case "pdf_overlay":
      if (await newer("pdfOverlays", r.id, (l) => l.version < r.version)) await db.put("pdfOverlays", { ...r, strokes: fromB64(r.strokes), dirty: 0 });
      break;
    case "attachment_ref":
      if (!(await db.get("attachmentRefs", r.id))) await db.put("attachmentRefs", { ...r, dirty: 0 });
      break;
    case "attachment":
      if (!(await db.get("attachments", r.hash))) return { hash: r.hash, kind: r.kind, name: r.name, size: r.size };
      break;
  }
  return null;
}

/**
 * The laptop now holds an older copy of the data, so what we pushed before may be gone and its change numbers
 * restart lower than our cursor. Forget the cursor and mark everything this device may write as unsent again.
 * Re-sending is safe: the server ignores any record it already has at the same or a newer version.
 */
async function resetForNewServer(store: ClientStore) {
  const db = store.db;
  const role = store.role;
  await store.setCursor(0);
  await db.put("meta", [], "pending");
  const markDirty = async (storeName: string, keep: (r: any) => boolean = () => true) => {
    const tx = db.transaction(storeName, "readwrite");
    for (const r of (await tx.store.getAll()) as any[]) if (keep(r)) await tx.store.put({ ...r, dirty: 1 });
    await tx.done;
  };
  await markDirty("topics");
  await markDirty("attachmentRefs");
  await markDirty("attachments");
  if (role && canWrite(role, { kind: "ink_page" })) {
    await markDirty("inkPages");
    await markDirty("pdfOverlays");
  }
  if (role) await markDirty("textBlocks", (b) => b.owner === role && b.version > 0);
}
