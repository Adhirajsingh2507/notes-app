import type { Owner } from "./types";

export class OwnershipError extends Error {
  constructor(msg: string) {
    super(`owner: ${msg}`);
  }
}

export type Writable = { kind: "text_block"; owner: Owner } | { kind: "ink_page" };

/** One writer per section: that is what keeps a daily sync free of conflicts. */
export function assertCanWrite(role: Owner, what: Writable) {
  if (what.kind === "text_block" && what.owner !== role) throw new OwnershipError(`a ${role} cannot write the ${what.owner} text block`);
  if (what.kind === "ink_page" && role !== "tablet") throw new OwnershipError(`only the tablet writes ink pages, not the ${role}`);
}

export function canWrite(role: Owner, what: Writable): boolean {
  try { assertCanWrite(role, what); return true; } catch { return false; }
}
