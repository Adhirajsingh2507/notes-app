// npm run android -- 192.168.1.20 [more hosts] [--ca data/tls/ca.pem]
// Builds a debug APK for the given laptop address(es): HTTPS with --ca, otherwise plain HTTP to those addresses only.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { networkSecurityConfig } from "../src/server/androidConfig";

const hosts = process.argv.slice(2);
const at = hosts.indexOf("--ca");
const ca = at >= 0 ? hosts.splice(at, 2)[1] : undefined;
if (at >= 0 && !(ca && existsSync(ca))) { console.error("--ca needs the path to ca.pem (made by: npm run cert -- <address>)"); process.exit(1); }
if (!hosts.length) {
  console.error("usage: npm run android -- <laptop address> [more addresses]\nexample: npm run android -- 192.168.1.20");
  process.exit(1);
}
const xml = networkSecurityConfig(hosts, !!ca); // throws on a bad address, before anything is built

const sdk = process.env.ANDROID_HOME ?? join(homedir(), "Android", "Sdk");
if (!existsSync(sdk)) { console.error(`Android SDK not found at ${sdk}. Set ANDROID_HOME.`); process.exit(1); }
const env = { ...process.env, ANDROID_HOME: sdk };
const run = (cmd: string, args: string[], cwd?: string) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env, cwd });
  if (r.status !== 0) { console.error(`failed: ${cmd} ${args.join(" ")}`); process.exit(r.status ?? 1); }
};

run("npx", ["vite", "build"]);
run("npx", ["cap", "sync", "android"]);
const dir = join("android", "app", "src", "main", "res", "xml");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "network_security_config.xml"), xml);
const raw = join("android", "app", "src", "main", "res", "raw");
rmSync(join(raw, "laptop_ca.pem"), { force: true });
if (ca) { mkdirSync(raw, { recursive: true }); copyFileSync(ca, join(raw, "laptop_ca.pem")); }
run("./gradlew", ["assembleDebug", "--no-daemon"], "android");
console.log(`\nAPK: ${join("android", "app", "build", "outputs", "apk", "debug", "app-debug.apk")}\n${ca ? "HTTPS" : "Plain HTTP"} allowed to: ${hosts.join(", ")}`);
