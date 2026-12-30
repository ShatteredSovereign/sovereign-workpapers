/**
 * Per-command CLI flag allowlists. Unknown flags fail closed (never silently ignored).
 */
import { fail } from '../core/index.ts';

let licensePublicKeyEnv: string | undefined;

/** Records the process environment license public-key override for this CLI invocation. */
export function setCliLicensePublicKeyEnv(value: string | undefined): void {
  const trimmed = value?.trim() ?? '';
  licensePublicKeyEnv = trimmed === '' ? undefined : trimmed;
}

/** Returns the CLI-captured license public key override, if any. */
export function cliLicensePublicKeyEnv(): string | undefined {
  return licensePublicKeyEnv;
}

const GLOBAL_FLAGS: readonly string[] = ['json', 'help', 'dir'];

const COMMAND_FLAGS: ReadonlyMap<string, readonly string[]> = new Map([
  ['init', ['firm']],
  ['wip', ['input', 'as-of', 'out-aje']],
  ['oil-gas', ['input']],
  ['tick-tie', ['sub', 'tb', 'format', 'materiality-cents', 'erp']],
  ['drop-create', ['client', 'title', 'passcode', 'expires', 'out']],
  ['drop-seal', ['request', 'file', 'passcode', 'out', 'name']],
  ['drop-open', ['envelope', 'passcode', 'out']],
  ['intake-route', ['seat', 'allowed-clients', 'client', 'file', 'role', 'name']],
  ['client-add', ['seat', 'role', 'allowed-clients', 'client', 'name']],
  ['client-tb', ['seat', 'role', 'allowed-clients', 'client', 'tb', 'as-of', 'materiality-cents']],
  ['client-wip', ['seat', 'role', 'allowed-clients', 'client', 'input', 'as-of']],
  ['client-og', ['seat', 'role', 'allowed-clients', 'client', 'input']],
  ['sheet-new', ['seat', 'role', 'allowed-clients', 'client', 'template', 'title', 'period', 'ref']],
  ['sheet-create', ['seat', 'role', 'allowed-clients', 'client', 'template', 'title', 'period', 'ref']],
  ['sheet-list', ['seat', 'role', 'allowed-clients', 'client']],
  ['sheet-set', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'cell', 'input']],
  ['sheet-set-cell', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'cell', 'input']],
  ['sheet-calc', ['seat', 'role', 'allowed-clients', 'client', 'ref']],
  ['sheet-recalc', ['seat', 'role', 'allowed-clients', 'client', 'ref']],
  ['sheet-tick', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'cell', 'tier', 'symbol']],
  ['sheet-tickmark', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'cell', 'tier', 'symbol']],
  ['sheet-signoff', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'tier']],
  ['sheet-import', ['seat', 'role', 'allowed-clients', 'client', 'file', 'title', 'period']],
  ['sheet-import-csv', ['seat', 'role', 'allowed-clients', 'client', 'file', 'title', 'period']],
  ['sheet-export', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'format', 'out', 'formulas', 'unsafe-keep-formulas']],
  ['sheet-export-csv', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'format', 'out', 'formulas', 'unsafe-keep-formulas']],
  ['sheet-tie', ['seat', 'role', 'allowed-clients', 'client', 'materiality-cents']],
  ['sheet-import-xlsx', ['seat', 'role', 'allowed-clients', 'client', 'file', 'title', 'period', 'replace', 'expected-revision']],
  ['sheet-export-xlsx', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'out', 'keep-sovereign-formulas']],
  ['sheet-export-aje', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'out']],
  ['sheet-aje', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'out']],
  ['sheet-save-template', ['seat', 'role', 'allowed-clients', 'client', 'ref', 'template-id']],
  ['engagement-create', ['seat', 'role', 'allowed-clients', 'client', 'year', 'period', 'name', 'tb', 'adjusted-tb', 'chart', 'mappings', 'permanent-files', 'entity-profile']],
  ['engagement-rollover', ['seat', 'role', 'allowed-clients', 'client', 'from-year', 'to-year']],
  ['forensic-scan', ['input', 'gl', 'tb', 'prior-tb', 'format', 'out', 'as-of', 'period-start', 'rounding-tolerance-cents', 'min-dollar-variance-cents', 'min-percent-variance-bps', 'de-minimis-cents', 'de-minimis-high-cents', 'stale-payroll-days']],
  ['forensic-report', ['input', 'gl', 'tb', 'prior-tb', 'format', 'out', 'as-of', 'period-start', 'rounding-tolerance-cents', 'min-dollar-variance-cents', 'min-percent-variance-bps', 'de-minimis-cents', 'de-minimis-high-cents', 'stale-payroll-days']],
  ['forensic-export-aje', ['input', 'approved-ids', 'cpa-seat', 'out']],
  ['profile', ['seat', 'role', 'allowed-clients', 'client', 'file', 'entity-profile']],
  ['client-list', []],
  ['ui', ['port', 'host', 'open', 'no-open', 'allowed-clients', 'all-clients', 'seat', 'role', 'public-key-file']],
  ['license', ['key', 'file', 'license-file', 'stdin', 'public-key-file', 'as-of', 'license-action']],
  ['check-update', ['from', 'to', 'changelog', 'online']],
  ['feedback', []],
  ['support-info', ['license-file', 'public-key-file']],
  ['billing', ['license-file', 'public-key-file']],
  ['--support-info', ['license-file', 'public-key-file']],
  ['--billing', ['license-file', 'public-key-file']],
]);

function allowedFlagSet(command: string): ReadonlySet<string> {
  const specific = COMMAND_FLAGS.get(command) ?? [];
  return new Set([...GLOBAL_FLAGS, ...specific]);
}

/** Fail closed when a subcommand receives a flag that is not on its allowlist. */
export function assertKnownCliFlags(command: string, flags: ReadonlyMap<string, string>): void {
  const allowed = allowedFlagSet(command);
  for (const key of flags.keys()) {
    if (!allowed.has(key)) fail('INVALID_INPUT', 'Unknown flag --' + key + ' for command ' + command);
  }
}

const INT_FLAG_RE = /^-?\d+$/;

/** Parse a CLI integer flag; NaN, Infinity, and non-integers fail closed. */
export function parseCliIntFlag(raw: string, label: string): number {
  const trimmed = raw.trim();
  if (!INT_FLAG_RE.test(trimmed)) fail('INVALID_INPUT', label + ' must be a finite integer');
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) fail('INVALID_INPUT', label + ' must be a safe integer');
  return value;
}

/** Parse a non-negative CLI integer flag (materiality, ports, revisions). */
export function parseNonNegIntFlag(raw: string, label: string): number {
  const value = parseCliIntFlag(raw, label);
  if (value < 0) fail('INVALID_INPUT', label + ' cannot be negative');
  return value;
}
