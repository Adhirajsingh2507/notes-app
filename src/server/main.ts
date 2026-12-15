// npm run server              start the sync server on the LAN (default port 8787, data in ./data)
// npm run pair -- tablet      create a token for a device ("tablet" or "laptop") and print it
import { existsSync, mkdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { openServerDb } from "./db";

const [cmd = "serve", ...args] = process.argv.slice(2);
const dir = process.env.DATA_DIR ?? "data";
mkdirSync(dir, { recursive: true });
const db = openServerDb(join(dir, "notes.db"));

if (cmd === "pair") {
  const role = args[0];
  if (role !== "tablet" && role !== "laptop") {
    console.error('usage: npm run pair -- <tablet|laptop> [name]');
    process.exit(1);
  }
  console.log(db.addDevice(role, args[1] ?? role));
  db.close();
} else if (cmd === "serve") {
  const port = Number(process.env.PORT ?? 8787);
  // 0.0.0.0 so the tablet can reach it over Wi-Fi. Every route still needs a device token.
  const webDir = process.env.WEB_DIR ?? (existsSync("dist/index.html") ? "dist" : undefined);
  createApp({ db, dir, webDir }).listen(port, "0.0.0.0", () => {
    const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i!.address);
    console.log(`sync server on port ${port}, data in ${dir}${webDir ? `, web app from ${webDir}` : " (no web app: run npm run build first)"}`);
    for (const ip of ips) console.log(`  http://${ip}:${port}`);
  });
} else {
  console.error(`unknown command ${cmd}`);
  process.exit(1);
}
