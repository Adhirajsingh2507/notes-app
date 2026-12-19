import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validHost } from "./androidConfig";

/**
 * Makes a certificate authority and one server certificate for the laptop's address(es).
 * The authority's private key is deleted at once, so trusting `ca.pem` on a device can never be used
 * to impersonate another site: nothing can sign with it again. A new address means a new pair.
 */
export function makeCert(dir: string, hosts: string[]) {
  if (!hosts.length) throw new Error("usage: npm run cert -- <laptop address> [more addresses]");
  for (const h of hosts) if (!validHost(h)) throw new Error(`bad host "${h}": use a plain IPv4 address or host name`);
  const names = [...new Set(["localhost", "127.0.0.1", ...hosts])].map((h) => (/^\d+(\.\d+){3}$/.test(h) ? `IP:${h}` : `DNS:${h}`));

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = (n: string) => join(dir, n);
  const openssl = (...a: string[]) => execFileSync("openssl", a, { stdio: "pipe" });
  const newKey = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
  try {
    openssl("req", "-x509", ...newKey, "-keyout", f("ca.key"), "-out", f("ca.pem"), "-days", "825", "-subj", "/CN=NIBORA laptop CA",
      "-addext", "keyUsage=critical,keyCertSign");
    openssl("req", ...newKey, "-keyout", f("key.pem"), "-out", f("server.csr"), "-subj", "/CN=NIBORA laptop");
    writeFileSync(f("server.ext"), `subjectAltName=${names.join(",")}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
    openssl("x509", "-req", "-in", f("server.csr"), "-CA", f("ca.pem"), "-CAkey", f("ca.key"), "-set_serial", String(Date.now()),
      "-days", "825", "-extfile", f("server.ext"), "-out", f("cert.pem"));
  } finally {
    for (const n of ["ca.key", "server.csr", "server.ext"]) rmSync(f(n), { force: true });
  }
}
