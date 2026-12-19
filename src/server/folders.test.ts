import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { openServerDb } from "./db";

test("a database from before folders gets them, and old topics land in main", () => {
  const path = join(mkdtempSync(join(tmpdir(), "folders-")), "notes.db");
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE topics (id TEXT PRIMARY KEY, title TEXT, updated_at INTEGER, deleted INTEGER); INSERT INTO topics VALUES ('a', 'old', 1, 0)");
  old.close();
  const db = openServerDb(path);
  db.upsertTopic({ id: "b", title: "new", updatedAt: 2, deleted: false, folder: "inbox" });
  expect(db.getRecord("topic", "a")?.folder).toBe("main");
  expect(db.getRecord("topic", "b")?.folder).toBe("inbox");
  db.close();
});
