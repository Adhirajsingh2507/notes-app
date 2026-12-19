import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { extname, join, resolve, sep } from "node:path";
import { fromB64 } from "../core/b64";
import { assertCanWrite, OwnershipError } from "../core/ownership";
import type { Entity, Folder, Owner } from "../core/types";
import type { ServerDb } from "./db";
import { openVault } from "./vault";

class HttpError extends Error {
  constructor(public status: number, msg: string, public extra: object = {}) { super(msg); }
}

const MAX_BODY = 32 * 1024 * 1024; // one request: a JSON record or one attachment chunk
const HASH = /^[0-9a-f]{64}$/;

/**
 * The whole sync API. Every route except the CORS preflight needs a device token, and the token decides the role.
 * With `webDir` it also serves the built web app (no token needed, it holds no data).
 * `dir` holds `att/` (finished files, named by hash) and `partial/` (uploads in progress).
 */
export function createApp({ db, dir, webDir, vaultDir, tls }: {
  db: ServerDb; dir: string; webDir?: string; vaultDir?: string; tls?: { cert: Buffer; key: Buffer };
}): Server {
  const attDir = join(dir, "att");
  const partialDir = join(dir, "partial");
  mkdirSync(attDir, { recursive: true });
  mkdirSync(partialDir, { recursive: true });
  const vault = vaultDir ? openVault(vaultDir, db, attDir) : undefined;
  /** A problem in the vault must never stop handwriting from syncing. */
  const scanVault = () => { try { vault?.scan(); } catch (e) { console.error("vault:", e); } };

  const JSON_KINDS = { topic: "topic", ink: "ink_page", text: "text_block", overlay: "pdf_overlay", attref: "attachment_ref" } as const;
  const isJsonKind = (k: string): k is keyof typeof JSON_KINDS => k in JSON_KINDS;

  const onRequest = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((e) => {
      if (e instanceof OwnershipError) return send(res, 403, { error: e.message });
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...e.extra });
      console.error(e);
      send(res, 500, { error: "server error" });
    });
  };
  return tls ? createHttpsServer(tls, onRequest) : createServer(onRequest);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (req.method === "OPTIONS") return send(res, 204, undefined);
    if (webDir && req.method === "GET" && !API.has(new URL(req.url ?? "/", "http://x").pathname.split("/")[1])) return serveStatic(res, webDir, req.url ?? "/");
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const role = token ? db.roleForToken(token) : undefined;
    if (!role) throw new HttpError(401, "unauthorized");

    const url = new URL(req.url ?? "/", "http://x");
    const seg = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const [kind, id, sub] = seg;
    scanVault(); // pick up what Obsidian changed before answering

    if (req.method === "GET" && kind === "hello") return send(res, 200, { epoch: db.getEpoch() });
    if (req.method === "GET" && kind === "changes") return changes(res, url);
    if (req.method === "PUT" && kind && id && isJsonKind(kind)) return putRecord(req, res, kind, id, role);
    if (kind === "att" && id) {
      if (!HASH.test(id)) throw new HttpError(400, "bad hash");
      if (req.method === "GET" && sub === "status") return attStatus(res, id);
      if (req.method === "GET") return attGet(res, id);
      if (req.method === "PUT") return attPut(req, res, id, url);
    }
    throw new HttpError(404, "not found");
  }

  function changes(res: ServerResponse, url: URL) {
    const since = Math.max(0, Number(url.searchParams.get("since")) || 0);
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit")) || 200));
    const rows = db.changesSince(since, limit);
    send(res, 200, {
      changes: rows.map((c) => ({ seq: c.seq, entity: c.entity, entityId: c.entityId, record: db.getRecord(c.entity, c.entityId) })),
      more: rows.length === limit,
    });
  }

  async function putRecord(req: IncomingMessage, res: ServerResponse, kind: keyof typeof JSON_KINDS, id: string, role: Owner) {
    const b = JSON.parse((await readBody(req)).toString("utf8"));
    if (!b || b.id !== id) throw new HttpError(400, "id in body does not match the url");
    const entity: Entity = JSON_KINDS[kind];
    const have = db.getRecord(entity, id) as { version?: number; updatedAt?: number } | null;

    // role checks come first, so a forbidden write is never mistaken for a stale one
    if (kind === "text") assertCanWrite(role, { kind: "text_block", owner: b.owner });
    if (kind === "ink" || kind === "overlay") assertCanWrite(role, { kind: "ink_page" });

    if (vault && kind === "text" && b.owner === "laptop" && typeof b.content?.md === "string")
      return send(res, 200, vault.saveText(str(b.topicId), b.content.md, typeof b.content.base === "string" ? b.content.base : "", num(b.version)));

    // an older or repeated push (after a lost reply) changes nothing
    const stale =
      kind === "attref" ? !!have
      : kind === "topic" ? !!have && have.updatedAt! >= b.updatedAt
      : !!have && have.version! >= b.version;
    if (stale) return send(res, 200, { seq: 0, stale: true });

    let seq: number;
    if (kind === "topic") seq = db.upsertTopic({ id, title: str(b.title), updatedAt: num(b.updatedAt), deleted: !!b.deleted, folder: b.folder === "inbox" || b.folder === "main" ? b.folder : (have as { folder?: Folder } | null)?.folder });
    else if (kind === "ink") seq = db.upsertInkPage({ id, topicId: str(b.topicId), order: num(b.order), strokes: fromB64(str(b.strokes)), version: num(b.version), updatedAt: num(b.updatedAt) }, role);
    else if (kind === "text") seq = db.upsertTextBlock({ id, topicId: str(b.topicId), owner: b.owner, content: b.content, version: num(b.version), updatedAt: num(b.updatedAt) }, role);
    else if (kind === "overlay") seq = db.upsertOverlay({ id, attachmentHash: str(b.attachmentHash), pageNo: num(b.pageNo), strokes: fromB64(str(b.strokes)), version: num(b.version), updatedAt: num(b.updatedAt) }, role);
    else seq = db.upsertAttachmentRef({ id, topicId: str(b.topicId), hash: str(b.hash) });
    if (kind === "topic") vault?.writeTopic(id);
    send(res, 200, { seq });
  }

  function attStatus(res: ServerResponse, hash: string) {
    const done = join(attDir, hash);
    if (existsSync(done)) return send(res, 200, { have: statSync(done).size, complete: true });
    const part = join(partialDir, hash);
    send(res, 200, { have: existsSync(part) ? statSync(part).size : 0, complete: false });
  }

  function attGet(res: ServerResponse, hash: string) {
    const f = join(attDir, hash);
    if (!existsSync(f)) throw new HttpError(404, "no such attachment");
    cors(res);
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": statSync(f).size });
    createReadStream(f).pipe(res);
  }

  async function attPut(req: IncomingMessage, res: ServerResponse, hash: string, url: URL) {
    const body = await readBody(req);
    const done = join(attDir, hash);
    if (existsSync(done)) return send(res, 200, { received: statSync(done).size, complete: true }); // already have it

    const offset = Number(url.searchParams.get("offset"));
    const total = Number(url.searchParams.get("total"));
    const kind = url.searchParams.get("kind");
    const name = url.searchParams.get("name") ?? "file";
    if (!Number.isInteger(offset) || !Number.isInteger(total) || offset < 0 || total <= 0) throw new HttpError(400, "bad offset or total");
    if (kind !== "image" && kind !== "pdf") throw new HttpError(400, "bad kind");

    const part = join(partialDir, hash);
    const have = existsSync(part) ? statSync(part).size : 0;
    if (offset !== have) throw new HttpError(409, "wrong offset", { received: have });
    if (have + body.length > total) { rmSync(part, { force: true }); throw new HttpError(400, "more bytes than total"); }
    appendFileSync(part, body);

    const received = have + body.length;
    if (received < total) return send(res, 200, { received, complete: false });

    // last chunk: the file must hash to the name it was uploaded under
    if ((await hashFile(part)) !== hash) { rmSync(part, { force: true }); throw new HttpError(422, "content does not match hash"); }
    renameSync(part, done);
    const seq = db.addAttachment({ hash, kind, name, size: total });
    send(res, 200, { received, complete: true, seq });
  }
}

const API = new Set(["hello", "changes", "att", "topic", "ink", "text", "overlay", "attref"]);
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".map": "application/json",
};

function serveStatic(res: ServerResponse, webDir: string, rawUrl: string) {
  let p: string;
  try { p = decodeURIComponent(new URL(rawUrl, "http://x").pathname); } catch { throw new HttpError(400, "bad path"); }
  if (p.endsWith("/")) p += "index.html";
  const root = resolve(webDir);
  const file = resolve(root, "." + p);
  if (p.includes("\0") || !file.startsWith(root + sep)) throw new HttpError(404, "not found"); // never leave the web folder
  if (!existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, "not found");
  cors(res);
  res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Content-Length": statSync(file).size });
  createReadStream(file).pipe(res);
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (d: Buffer) => {
      size += d.length;
      if (size > MAX_BODY) { reject(new HttpError(413, "body too large")); req.destroy(); return; }
      parts.push(d);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

const str = (v: unknown) => { if (typeof v !== "string") throw new HttpError(400, "expected a string"); return v; };
const num = (v: unknown) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new HttpError(400, "expected a number"); return v; };

function cors(res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*"); // safe: no cookies, every route needs the token header
  res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
  res.setHeader("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
}

function send(res: ServerResponse, status: number, body: unknown) {
  cors(res);
  if (body === undefined) { res.writeHead(status); return res.end(); }
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}
