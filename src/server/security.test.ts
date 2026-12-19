import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { request } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { networkSecurityConfig } from "./androidConfig";
import { createApp } from "./app";
import { openServerDb } from "./db";
import { makeCert } from "./tls";

const temp = () => mkdtempSync(join(tmpdir(), "sec-"));

describe("device tokens", () => {
  test("are stored hashed, listed, and stop working once revoked", () => {
    const db = openServerDb(join(temp(), "notes.db"));
    const token = db.addDevice("tablet", "t");
    expect(JSON.stringify(db.raw.prepare("SELECT * FROM devices").all())).not.toContain(token);
    expect(db.roleForToken(token)).toBe("tablet");
    const [d] = db.listDevices();
    expect(d.lastSeen).not.toBeNull();
    expect(db.revokeDevice("zzzz")).toBe(false);
    expect(db.revokeDevice(d.id)).toBe(true);
    expect(db.roleForToken(token)).toBeUndefined();
  });

  test("paired before hashing keep working", () => {
    const path = join(temp(), "notes.db");
    const old = openServerDb(path);
    old.raw.prepare("INSERT INTO devices (token, role, name, created_at) VALUES ('plain-token', 'laptop', 'l', 1)").run();
    old.close();
    const db = openServerDb(path);
    expect(db.roleForToken("plain-token")).toBe("laptop");
    expect(JSON.stringify(db.raw.prepare("SELECT * FROM devices").all())).not.toContain("plain-token");
  });
});

describe("https", () => {
  test("serves with its own certificate, keeps no signing key, and is refused without the CA", async () => {
    const dir = temp();
    const tlsDir = join(dir, "tls");
    makeCert(tlsDir, ["192.168.1.20"]);
    expect(existsSync(join(tlsDir, "ca.key"))).toBe(false);
    const read = (n: string) => readFileSync(join(tlsDir, n));
    const db = openServerDb(join(dir, "notes.db"));
    const token = db.addDevice("laptop", "l");
    const server = createApp({ db, dir, tls: { cert: read("cert.pem"), key: read("key.pem") } });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const get = (ca?: Buffer) => new Promise<number>((ok, no) => {
      const port = (server.address() as AddressInfo).port;
      request({ host: "127.0.0.1", port, path: "/hello", ca, headers: { authorization: `Bearer ${token}` }, agent: false },
        (r) => { r.resume(); ok(r.statusCode!); }).on("error", no).end();
    });
    expect(await get(read("ca.pem"))).toBe(200);
    await expect(get()).rejects.toThrow();
    server.close();
  });

  test("the Android app trusts the CA for the laptop only, with no plain HTTP", () => {
    const xml = networkSecurityConfig(["192.168.1.20"], true);
    expect(xml).not.toContain('cleartextTrafficPermitted="true"');
    expect(xml).toContain('<certificates src="@raw/laptop_ca" />');
    expect(() => makeCert(temp(), ["a b"])).toThrow(/host/);
  });
});
