import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { openServerDb } from "./db";
import { createApp } from "./app";

const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

async function boot(withWeb: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "static-"));
  const webDir = join(dir, "web");
  mkdirSync(join(webDir, "assets"), { recursive: true });
  writeFileSync(join(webDir, "index.html"), "<h1>notes</h1>");
  writeFileSync(join(webDir, "assets", "x.js"), "console.log(1)");
  writeFileSync(join(dir, "secret.txt"), "do not serve");
  const db = openServerDb(join(dir, "t.db"));
  const server = createApp({ db, dir, webDir: withWeb ? webDir : undefined });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => { server.close(); server.closeAllConnections(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("P6 the server also serves the web app", () => {
  it("P6-4 serves index.html and assets without a token, with the right content types", async () => {
    const base = await boot(true);
    const root = await fetch(`${base}/`);
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toContain("text/html");
    expect(await root.text()).toBe("<h1>notes</h1>");
    const js = await fetch(`${base}/assets/x.js`);
    expect(js.headers.get("content-type")).toContain("javascript");
  });

  it("P6-5 cannot read files outside the web folder", async () => {
    const base = await boot(true);
    for (const p of ["/..%2fsecret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt", "/../secret.txt"]) {
      const r = await fetch(`${base}${p}`);
      expect(r.status, p).not.toBe(200);
    }
  });

  it("P6-6 API routes still need a token, and without a web folder nothing is served", async () => {
    const base = await boot(true);
    expect((await fetch(`${base}/changes?since=0`)).status).toBe(401);
    expect((await fetch(`${base}/att/${"a".repeat(64)}`)).status).toBe(401);
    const bare = await boot(false);
    expect((await fetch(`${bare}/`)).status).toBe(401);
  });

  it("missing files are 404", async () => {
    const base = await boot(true);
    expect((await fetch(`${base}/nope.html`)).status).toBe(404);
  });
});
