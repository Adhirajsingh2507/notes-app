export type SyncLogEntry = { at: number; ok: boolean; reason?: string; pushed: number; pulled: number; downloaded: number; ms: number };

/** The log is a window onto recent syncs, not a history: it keeps the latest 200. */
export const MAX_LOG = 200;

export const appendLog = (log: SyncLogEntry[], e: SyncLogEntry, max = MAX_LOG): SyncLogEntry[] => [...log, e].slice(-max);

export function summarizeLog(log: SyncLogEntry[]) {
  const oks = log.filter((e) => e.ok);
  const fails = log.filter((e) => !e.ok);
  let longestGapMs = 0;
  for (let i = 1; i < oks.length; i++) longestGapMs = Math.max(longestGapMs, oks[i].at - oks[i - 1].at);
  return {
    total: log.length,
    ok: oks.length,
    failed: fails.length,
    okRate: log.length ? oks.length / log.length : 0,
    lastOkAt: oks.length ? oks[oks.length - 1].at : null,
    lastFailReason: fails.length ? fails[fails.length - 1].reason : undefined,
    longestGapMs,
  };
}
