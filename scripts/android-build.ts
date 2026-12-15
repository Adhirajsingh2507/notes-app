// npm run android -- 192.168.1.20 [more hosts]
// Builds a debug APK that may talk plain HTTP to the given laptop address(es) and nothing else.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { networkSecurityConfig } from "../src/server/androidConfig";

const hosts = process.argv.slice(2);
if (!hosts.length) {
  console.error("usage: npm run android -- <laptop address> [more addresses]\nexample: npm run android -- 192.168.1.20");
  process.exit(1);
}
const xml = networkSecurityConfig(hosts); // throws on a bad address, before anything is built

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
run("./gradlew", ["assembleDebug", "--no-daemon"], "android");
console.log(`\nAPK: ${join("android", "app", "build", "outputs", "apk", "debug", "app-debug.apk")}\nAllowed plain HTTP hosts: ${hosts.join(", ")}`);
