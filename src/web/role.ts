import type { Owner } from "../core/types";

/** The Android app is the tablet, any other browser is the laptop. `?role=` overrides for testing. */
export function detectRole(): Owner {
  const q = new URLSearchParams(location.search).get("role");
  if (q === "laptop" || q === "tablet") return q;
  return /Android/i.test(navigator.userAgent) ? "tablet" : "laptop";
}
