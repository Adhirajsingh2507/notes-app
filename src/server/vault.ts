import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Folder, Topic } from "../core/types";
import type { ServerDb } from "./db";

/**
 * The laptop's typed text lives in an Obsidian vault, one .md file per topic. The app and Obsidian both edit that file.
 * The database keeps the last text it saw, so a difference means Obsidian changed the file.
 * A topic is tied to its file by `id:` in the frontmatter, so renaming or moving the file keeps its handwriting.
 * ponytail: every request rereads the whole vault; watch for changes instead if it reaches thousands of notes.
 */
export function openVault(root: string, db: ServerDb, attDir: string) {
  const marker = join(root, ".notes-app");
  for (const d of ["Inbox", "Main", "attachments", ".trash"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(marker, "Used by notes-app to know this vault is really here.\n");
  db.raw.exec("CREATE TABLE IF NOT EXISTS vault_files (topic_id TEXT PRIMARY KEY, path TEXT)");

  const FM = /^---\n([\s\S]*?)\n?---\n/;
  const ID = /^id:[ \t]*([\w-]+)[ \t]*$/m;
  const read = (rel: string) => {
    const raw = readFileSync(join(root, rel), "utf8");
    const m = FM.exec(raw);
    return { front: m?.[1] ?? "", body: m ? raw.slice(m[0].length) : raw, id: m && ID.exec(m[1])?.[1] };
  };
  const write = (rel: string, front: string, body: string) => {
    const file = join(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = join(dirname(file), `.${basename(file)}.tmp`);
    writeFileSync(tmp, `---\n${front}\n---\n${body}`);
    renameSync(tmp, file); // Obsidian never sees a half written note
  };
  const withId = (front: string, id: string) => [`id: ${id}`, ...front.split("\n").filter((l) => l && !/^id:/.test(l))].join("\n");

  const pathOf = (id: string) => (db.raw.prepare("SELECT path FROM vault_files WHERE topic_id = ?").get(id) as { path: string } | undefined)?.path;
  const setPath = (id: string, path: string) => db.raw.prepare("INSERT OR REPLACE INTO vault_files VALUES (?, ?)").run(id, path);
  const forget = (id: string) => db.raw.prepare("DELETE FROM vault_files WHERE topic_id = ?").run(id);

  const topicOf = (id: string) => db.getRecord("topic", id) as (Topic & { folder: Folder }) | null;
  const blockOf = (id: string) => db.getRecord("text_block", `${id}:laptop`) as { version: number; content: { md?: string } } | null;
  const saveBlock = (id: string, md: string, version: number) =>
    db.upsertTextBlock({ id: `${id}:laptop`, topicId: id, owner: "laptop", content: { md }, version, updatedAt: Date.now() });

  const folderOf = (rel: string): Folder => (rel.startsWith("Inbox/") ? "inbox" : "main");
  const titleOf = (rel: string) => basename(rel, ".md");
  const safe = (title: string) => title.replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 120) || "Untitled";
  const freePath = (dir: string, name: string, id: string) =>
    existsSync(join(root, dir, `${name}.md`)) ? `${dir}/${name} (${id.slice(0, 6)}).md` : `${dir}/${name}.md`;

  function files(): string[] {
    return (readdirSync(root, { recursive: true }) as string[])
      .map((p) => p.replaceAll("\\", "/"))
      .filter((p) => p.endsWith(".md") && !p.split("/").some((s) => s.startsWith(".")) && !p.startsWith("attachments/"));
  }

  /** Brings Obsidian's changes into the database. */
  function scan() {
    if (!existsSync(marker)) return; // vault moved or unmounted: that is not "every note was deleted"
    const known = new Map((db.raw.prepare("SELECT topic_id, path FROM vault_files").all() as { topic_id: string; path: string }[]).map((r) => [r.topic_id, r.path]));
    const tracked = new Set(known.values());
    const seen = new Set<string>();
    // tracked files first, so a copy made in Obsidian is the one that gets a new id
    for (const rel of files().sort((a, b) => Number(tracked.has(b)) - Number(tracked.has(a)))) {
      const f = read(rel);
      let id = f.id;
      if (!id || seen.has(id)) {
        id = randomBytes(16).toString("hex");
        write(rel, withId(f.front, id), f.body);
      }
      seen.add(id);
      const t = topicOf(id);
      const moved = known.get(id) !== rel;
      if (!t || t.deleted || moved) {
        db.upsertTopic({
          id,
          title: moved || !t ? titleOf(rel) : t.title,
          folder: folderOf(rel),
          deleted: false,
          updatedAt: Math.max(Date.now(), (t?.updatedAt ?? 0) + 1),
        });
        setPath(id, rel);
      }
      const b = blockOf(id);
      if (f.body !== (b?.content.md ?? "")) saveBlock(id, f.body, (b?.version ?? 0) + 1);
    }
    for (const id of known.keys()) {
      if (seen.has(id)) continue;
      const t = topicOf(id);
      if (t && !t.deleted) db.upsertTopic({ ...t, deleted: true, updatedAt: Math.max(Date.now(), t.updatedAt + 1) });
      forget(id);
    }
    exportFiles();
  }

  /** Copies each note's images and PDFs into the vault, so Obsidian can embed them. */
  function exportFiles() {
    const rows = db.raw.prepare("SELECT a.hash, a.kind FROM attachments a JOIN attachment_refs r ON r.hash = a.hash").all() as { hash: string; kind: string }[];
    for (const a of rows) {
      const to = join(root, "attachments", `${a.hash.slice(0, 12)}.${a.kind === "pdf" ? "pdf" : "webp"}`);
      const from = join(attDir, a.hash);
      if (!existsSync(to) && existsSync(from)) copyFileSync(from, to);
    }
  }

  /** Makes the file match a topic the app just changed: create, move, or send to the vault's trash. */
  function writeTopic(id: string) {
    const t = topicOf(id);
    if (!t) return;
    const at = pathOf(id);
    const exists = !!at && existsSync(join(root, at));
    if (t.deleted) {
      if (exists) renameSync(join(root, at), join(root, freePath(".trash", titleOf(at), id)));
      forget(id);
      return;
    }
    const name = safe(t.title);
    if (exists && folderOf(at) === t.folder && (titleOf(at) === t.title || titleOf(at) === name || titleOf(at) === `${name} (${id.slice(0, 6)})`)) return;
    const to = freePath(t.folder === "inbox" ? "Inbox" : "Main", name, id);
    if (exists) renameSync(join(root, at), join(root, to));
    else write(to, `id: ${id}`, blockOf(id)?.content.md ?? "");
    setPath(id, to);
  }

  /**
   * The laptop app saved its text. `base` is the text its edit started from. If the file has changed since,
   * the file stays as it is and the app's text goes into a second note, so neither edit is lost.
   */
  function saveText(topicId: string, md: string, base: string, version: number) {
    const have = blockOf(topicId);
    const current = have?.content.md ?? "";
    if (have && md === current) return { seq: 0, stale: true };
    const next = Math.max(version, (have?.version ?? 0) + 1);
    if (have && base !== current) {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
      const title = safe(topicOf(topicId)?.title ?? "Untitled");
      const dir = topicOf(topicId)?.folder === "inbox" ? "Inbox" : "Main";
      write(freePath(dir, `${title} (conflict ${stamp})`, randomBytes(4).toString("hex")), "", md);
      const seq = saveBlock(topicId, current, next); // a newer version makes the app take the file's text
      scan();
      return { seq, conflict: true };
    }
    const seq = saveBlock(topicId, md, next);
    const at = pathOf(topicId);
    if (at && existsSync(join(root, at))) write(at, withId(read(at).front, topicId), md);
    return { seq };
  }

  return { scan, writeTopic, saveText };
}
