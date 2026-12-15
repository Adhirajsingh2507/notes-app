import { describe, it, expect } from "vitest";
import { networkSecurityConfig } from "./androidConfig";

describe("P7-3 Android cleartext policy", () => {
  it("allows cleartext HTTP only to the configured laptop hosts", () => {
    const xml = networkSecurityConfig(["192.168.1.20", "laptop.local"]);
    expect(xml).toContain('<base-config cleartextTrafficPermitted="false"');
    expect(xml).toContain('<domain includeSubdomains="false">192.168.1.20</domain>');
    expect(xml).toContain('<domain includeSubdomains="false">laptop.local</domain>');
    expect(xml.match(/cleartextTrafficPermitted="true"/g)).toHaveLength(1); // one domain-config, not a blanket allowance
    expect(xml.match(/<domain /g)).toHaveLength(2);
  });

  it("refuses anything that is not a plain host name or IPv4 address", () => {
    for (const bad of ["", "a b", "192.168.1.20:8787", "http://x", "<x/>", 'a"b', "-bad.com", "a..b", "*.local", "../x"]) {
      expect(() => networkSecurityConfig([bad]), bad).toThrow(/host/i);
    }
    expect(() => networkSecurityConfig([])).toThrow(/at least one/i);
  });

  it("removes duplicate hosts", () => {
    expect(networkSecurityConfig(["10.0.0.2", "10.0.0.2"]).match(/<domain /g)).toHaveLength(1);
  });
});
