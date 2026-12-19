import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { openServerDb } from "./db";
import { openVault } from "./vault";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "vault-"));
  const root = join(dir, "vault");
  const db = openServerDb(join(dir, "notes.db"));
  const vault = openVault(root, db, join(dir, "att"));
  db.upsertTopic({ id: "t1", title: "Plan: a/b", updatedAt: 1, deleted: false, folder: "inbox" });
  vault.writeTopic("t1");
  vault.saveText("t1", "from the app\n", "", 1);
  const file = join(root, "Inbox/Plan a b.md");
  const block = (id = "t1") => db.getRecord("text_block", `${id}:laptop`) as any;
  return { root, db, vault, file, block };
}

describe("obsidian vault", () => {
  test("the app's text becomes a file, and an edit in Obsidian comes back as a newer version", () => {
    const { vault, file, block, db } = setup();
    expect(readFileSync(file, "utf8")).toBe("---\nid: t1\n---\nfrom the app\n");
    writeFileSync(file, "---\nid: t1\ntags: x\n---\nfrom obsidian\n");
    vault.scan();
    expect(block().content.md).toBe("from obsidian\n");
    expect(block().version).toBe(2);
    expect((db.getRecord("topic", "t1") as any).title).toBe("Plan: a/b"); // an edit is not a rename
    vault.saveText("t1", "both\n", "from obsidian\n", 3);
    expect(readFileSync(file, "utf8")).toBe("---\nid: t1\ntags: x\n---\nboth\n");
  });

  test("an app edit made on old text never overwrites the file", () => {
    const { vault, file, block, root } = setup();
    writeFileSync(file, "---\nid: t1\n---\nobsidian\n");
    vault.scan();
    const r = vault.saveText("t1", "stale app edit\n", "from the app\n", 2);
    expect(r).toMatchObject({ conflict: true });
    expect(readFileSync(file, "utf8")).toContain("obsidian");
    expect(block().version).toBeGreaterThan(2);
    const rows = readdirSync(join(root, "Inbox"));
    expect(rows.filter((n) => n.includes("conflict"))).toHaveLength(1);
  });

  test("moving and renaming in Obsidian keeps the topic; app moves and deletes move the file", () => {
    const { vault, file, root, db } = setup();
    renameSync(file, join(root, "Main/Renamed.md"));
    vault.scan();
    expect(db.getRecord("topic", "t1")).toMatchObject({ title: "Renamed", folder: "main", deleted: false });
    db.upsertTopic({ id: "t1", title: "Renamed", updatedAt: Date.now() + 10, deleted: false, folder: "inbox" });
    vault.writeTopic("t1");
    expect(existsSync(join(root, "Inbox/Renamed.md"))).toBe(true);
    db.upsertTopic({ id: "t1", title: "Renamed", updatedAt: Date.now() + 20, deleted: true });
    vault.writeTopic("t1");
    expect(existsSync(join(root, ".trash/Renamed.md"))).toBe(true);
  });

  test("a note made in Obsidian becomes a topic, and one deleted there is deleted", () => {
    const { vault, file, root, db } = setup();
    writeFileSync(join(root, "Inbox/New idea.md"), "hello\n");
    rmSync(file);
    vault.scan();
    const topics = db.listTopics();
    expect(topics.map((t) => t.title)).toEqual(["New idea"]);
    expect((db.getRecord("text_block", `${topics[0].id}:laptop`) as any).content.md).toBe("hello\n");
  });

  test("a missing vault does not delete every note", () => {
    const { vault, root, db } = setup();
    rmSync(root, { recursive: true });
    vault.scan();
    expect(db.listTopics()).toHaveLength(1);
  });
});
