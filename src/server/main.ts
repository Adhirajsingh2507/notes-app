// npm run server              start the sync server on the LAN (default port 8787, data in ./data)
// npm run pair -- tablet      create a token for a device ("tablet" or "laptop") and print it
// npm run devices             list paired devices
// npm run revoke -- <id>      remove a device's access
// npm run cert -- <address>   make an HTTPS certificate for the laptop's address
// npm run backup -- <folder>  copy the database and new attachments to <folder> (safe while the server runs)
// npm run restore -- <folder> [--force]   put the newest backup into the data folder (server must be stopped)
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { backup, restore } from "./backup";
import { openServerDb } from "./db";
import { makeCert } from "./tls";

const [cmd = "serve", ...args] = process.argv.slice(2);
const dir = process.env.DATA_DIR ?? "data";
mkdirSync(dir, { recursive: true });
if (cmd === "restore") {
  const src = args.find((a) => !a.startsWith("--"));
  if (!src) { console.error("usage: npm run restore -- <backup folder> [--force]"); process.exit(1); }
  try {
    const r = restore(src, dir, { force: args.includes("--force") });
    console.log(`restored ${r.restoredFrom} and ${r.filesCopied} attachment files into ${dir}`);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
  process.exit(0);
}

const tlsDir = join(dir, "tls");
if (cmd === "cert") {
  try {
    makeCert(tlsDir, args);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
  console.log(`certificate written to ${tlsDir}. Restart the server, then build the tablet app with:\n  npm run android -- ${args[0]} --ca ${join(tlsDir, "ca.pem")}`);
  process.exit(0);
}

const db = openServerDb(join(dir, "notes.db"));

if (cmd === "backup") {
  const dest = args[0];
  if (!dest) { console.error("usage: npm run backup -- <folder>"); process.exit(1); }
  const r = backup(db, dir, dest);
  console.log(`backed up to ${r.dbFile} and ${r.filesCopied} new attachment files`);
  db.close();
} else if (cmd === "pair") {
  const role = args[0];
  if (role !== "tablet" && role !== "laptop") {
    console.error('usage: npm run pair -- <tablet|laptop> [name]');
    process.exit(1);
  }
  console.log(db.addDevice(role, args[1] ?? role));
  db.close();
} else if (cmd === "devices") {
  const when = (t: number | null) => (t ? new Date(t).toLocaleString() : "never");
  const all = db.listDevices();
  for (const d of all) console.log(`${d.id}  ${d.role.padEnd(6)}  ${d.name}  (paired ${when(d.createdAt)}, last used ${when(d.lastSeen)})`);
  if (!all.length) console.log("no paired devices");
  db.close();
} else if (cmd === "revoke") {
  const ok = db.revokeDevice(args[0] ?? "");
  console.log(ok ? "revoked" : "no device with that id (see: npm run devices)");
  db.close();
  if (!ok) process.exit(1);
} else if (cmd === "serve") {
  const port = Number(process.env.PORT ?? 8787);
  // 0.0.0.0 so the tablet can reach it over Wi-Fi. Every route still needs a device token.
  const webDir = process.env.WEB_DIR ?? (existsSync("dist/index.html") ? "dist" : undefined);
  const [cert, key] = [join(tlsDir, "cert.pem"), join(tlsDir, "key.pem")];
  const tls = existsSync(cert) && existsSync(key) ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined;
  const scheme = tls ? "https" : "http";
  createApp({ db, dir, webDir, vaultDir: process.env.VAULT_DIR, tls }).listen(port, "0.0.0.0", () => {
    const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i!.address);
    console.log(`sync server on port ${port}, data in ${dir}${webDir ? `, web app from ${webDir}` : " (no web app: run npm run build first)"}`);
    for (const ip of ips) console.log(`  ${scheme}://${ip}:${port}`);
    if (!tls) console.log("plain HTTP: tokens and notes can be read on the network. Use only a network you trust, or run: npm run cert -- <address>");
  });
} else {
  console.error(`unknown command ${cmd}`);
  process.exit(1);
}
