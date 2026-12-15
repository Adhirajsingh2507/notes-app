const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

function validHost(h: string): boolean {
  if (IPV4.test(h)) return h.split(".").every((o) => Number(o) <= 255);
  return NAME.test(h);
}

/**
 * Android blocks plain HTTP unless told otherwise. The sync server speaks plain HTTP on the home network,
 * so this allows it for the laptop's address only. Everything else stays HTTPS-only.
 */
export function networkSecurityConfig(hosts: string[]): string {
  if (!hosts.length) throw new Error("give at least one host");
  const unique = [...new Set(hosts)];
  for (const h of unique) if (!validHost(h)) throw new Error(`bad host "${h}": use a plain IPv4 address or host name, without port or scheme`);
  return `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
${unique.map((h) => `        <domain includeSubdomains="false">${h}</domain>`).join("\n")}
    </domain-config>
</network-security-config>
`;
}
