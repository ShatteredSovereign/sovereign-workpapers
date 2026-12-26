/**
 * Offline build-age hint on interactive TTY stderr only (zero network calls, never CI/pipes/JSON).
 */

export const BUILD_DATE_ISO = '2026-12-26';
const STALE_DAYS = 90;
const MS_PER_DAY = 86_400_000;

/** Compute age in whole days between BUILD_DATE_ISO and now. */
export function computeBuildAgeDays(nowMs = Date.now()): number {
  const builtMs = Date.parse(`${BUILD_DATE_ISO}T00:00:00Z`);
  if (!Number.isFinite(builtMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.floor((nowMs - builtMs) / MS_PER_DAY));
}

/** Emit a one-line offline hint on interactive TTY stderr when build is >90 days old. */
export function maybeEmitBuildAgeHint(
  isTty: boolean,
  isCi: boolean,
  writeStderr: (line: string) => void,
  nowMs = Date.now(),
): boolean {
  if (!isTty || isCi) return false;
  const ageDays = computeBuildAgeDays(nowMs);
  if (ageDays <= STALE_DAYS) return false;
  writeStderr(`Note: sovereign-workpapers build is ${ageDays} days old. Run "swp check-update" when convenient.\n`);
  return true;
}
