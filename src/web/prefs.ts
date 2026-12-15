export type Layout = "side-by-side" | "tabs";
type Reader = Pick<Storage, "getItem">;
type Writer = Pick<Storage, "setItem">;

export const getLayout = (s: Reader): Layout => (s.getItem("layout") === "tabs" ? "tabs" : "side-by-side");
export const setLayout = (s: Writer, l: Layout) => s.setItem("layout", l);

export function normalizeUrl(u: string): string {
  const t = u.trim().replace(/\/+$/, "");
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `http://${t}`;
}

export type SyncSettings = { baseUrl: string; token: string };

/** null until both the server address and the token are set. */
export function getSyncSettings(s: Reader): SyncSettings | null {
  const baseUrl = s.getItem("syncUrl");
  const token = s.getItem("syncToken");
  return baseUrl && token ? { baseUrl, token } : null;
}
export function saveSyncSettings(s: Writer, v: SyncSettings) {
  s.setItem("syncUrl", normalizeUrl(v.baseUrl));
  s.setItem("syncToken", v.token.trim());
}
