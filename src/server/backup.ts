import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { openServerDb, type ServerDb } from "./db";

const KEEP = 7;

/**
 * Copies the database (a consistent snapshot, safe while the server is running) and any new attachment files into `dest`.
 * Attachments are named by their hash, so a file that is already in the backup never needs copying again.
 * The last 7 database snapshots are kept.
 */
export function backup(db: ServerDb, dataDir: string, dest: string, now = new Date()) {
  mkdirSync(join(dest, "db"), { recursive: true });
  mkdirSync(join(dest, "att"), { recursive: true });

  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const dbFile = join(dest, "db", `notes-${stamp}.db`);
  rmSync(dbFile, { force: true });
  db.raw.exec(`VACUUM INTO '${dbFile.replace(/'/g, "''")}'`);

  const filesCopied = copyMissing(join(dataDir, "att"), join(dest, "att"));

  const snaps = readdirSync(join(dest, "db")).filter((f) => f.endsWith(".db")).sort().reverse();
  for (const old of snaps.slice(KEEP)) rmSync(join(dest, "db", old), { force: true });
  return { dbFile, filesCopied };
}

/**
 * Puts the newest backup into `dataDir`. The restored server gets a new epoch, which tells devices to
 * start over: they re-send everything the backup is missing and re-read everything.
 */
export function restore(src: string, dataDir: string, opts: { force?: boolean } = {}) {
  const dbDir = join(src, "db");
  const snaps = existsSync(dbDir) ? readdirSync(dbDir).filter((f) => f.endsWith(".db")).sort() : [];
  if (!snaps.length) throw new Error(`no backup found in ${src}`);
  const target = join(dataDir, "notes.db");
  if (existsSync(target) && !opts.force) throw new Error(`${dataDir} already has a database; use --force to replace it`);

  mkdirSync(join(dataDir, "att"), { recursive: true });
  const tmp = `${target}.restoring`;
  copyFileSync(join(dbDir, snaps[snaps.length - 1]), tmp);
  rmSync(`${target}-wal`, { force: true });
  rmSync(`${target}-shm`, { force: true });
  renameSync(tmp, target);
  const filesCopied = copyMissing(join(src, "att"), join(dataDir, "att"));

  const db = openServerDb(target);
  db.resetEpoch();
  db.close();
  return { restoredFrom: snaps[snaps.length - 1], filesCopied };
}

function copyMissing(from: string, to: string): number {
  if (!existsSync(from)) return 0;
  let n = 0;
  for (const f of readdirSync(from)) {
    if (existsSync(join(to, f))) continue;
    copyFileSync(join(from, f), join(to, `${f}.tmp`));
    renameSync(join(to, `${f}.tmp`), join(to, f)); // a half-copied file never has its real name
    n++;
  }
  return n;
}
