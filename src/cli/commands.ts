/**
 * CLI command handlers for init, wip, oil-gas, tick-tie, ui, check-update, and feedback.
 */
import {
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../core/index.ts';
import {
  computeDepletionSchedule,
  computeJibAndLos,
  computeProductionRun,
  computeWipSchedule,
  generateWipAdjustingEntries,
  ingestSubScheduleCsv,
  ingestSubScheduleJson,
  ingestSubSchedulePdfText,
  initStore,
  reconcileTickAndTie,
  validateDoiDeck,
  type DepletionInput,
  type DoiOwnerInput,
  type JibLosInput,
  type ProductionRunInput,
  type TrialBalanceAccount,
  type WipJobInput,
} from '../domain/index.ts';
import { startWorkpapersServer } from '../ui/index.ts';
import { CURRENT_VERSION, PACKAGE_NAME } from './check-update.ts';
import { parseNonNegIntFlag } from './flags.ts';
import { assertTrialBalanceAccounts, assertTrialBalanceBalanced } from '../domain/trial-balance.ts';

function requireFlag(flags: ReadonlyMap<string, string>, name: string): string {
  const v = flags.get(name);
  if (v === undefined || v.trim().length === 0) fail('INVALID_INPUT', `Missing required flag --${name}`);
  return v;
}

/** Initialize a local workpapers workspace. */
export function cmdInit(flags: ReadonlyMap<string, string>, dataDir: string): unknown {
  const store = initStore(dataDir, flags.get('firm') ?? 'Sovereign Workpapers');
  return { dataDir, firmName: store.firmName, schemaVersion: store.schemaVersion };
}

/** Compute Construction WIP schedule and balanced sovereign-accounting AJE JSON. */
export function cmdWip(flags: ReadonlyMap<string, string>): unknown {
  const jobs = parseJsonSafe(readBoundedUtf8(requireFlag(flags, 'input'))) as WipJobInput[];
  const asOf = flags.get('as-of') ?? '2026-12-31';
  const summary = computeWipSchedule(asOf, jobs);
  const aje = generateWipAdjustingEntries(summary);
  const out = flags.get('out-aje');
  if (out !== undefined) writeJsonAtomic(out, aje);
  return { summary, aje };
}

/** Compute Oil & Gas DOI validation, production run, JIB/LOS, and optional depletion schedule. */
export function cmdOilGas(flags: ReadonlyMap<string, string>): unknown {
  const payload = parseJsonSafe(readBoundedUtf8(requireFlag(flags, 'input'))) as {
    wellId: string;
    wellName: string;
    owners: DoiOwnerInput[];
    production?: ProductionRunInput;
    jib?: JibLosInput;
    depletion?: DepletionInput;
  };
  const deck = validateDoiDeck(payload.wellId, payload.wellName, payload.owners);
  return {
    deck,
    production: payload.production !== undefined ? computeProductionRun(deck, payload.production) : null,
    jib: payload.jib !== undefined ? computeJibAndLos(deck, payload.jib) : null,
    depletion: payload.depletion !== undefined ? computeDepletionSchedule(payload.depletion) : null,
  };
}

/** Run ERP-agnostic CSV/JSON/PDF-text tick-and-tie reconciliation against Trial Balance. */
export function cmdTickTie(flags: ReadonlyMap<string, string>): unknown {
  const subPath = requireFlag(flags, 'sub');
  const format = (flags.get('format') ?? 'csv').toLowerCase();
  const rawSub = readBoundedUtf8(subPath);
  const erp = flags.get('erp') ?? 'GENERIC';
  const ingested =
    format === 'json'
      ? ingestSubScheduleJson(rawSub, erp)
      : format === 'pdf-text'
        ? ingestSubSchedulePdfText(rawSub, erp)
        : ingestSubScheduleCsv(rawSub, erp);
  const tb = parseJsonSafe(readBoundedUtf8(requireFlag(flags, 'tb'))) as TrialBalanceAccount[];
  if (!Array.isArray(tb)) fail('INVALID_INPUT', 'Trial Balance JSON must be an array');
  assertTrialBalanceAccounts(tb);
  assertTrialBalanceBalanced(tb);
  const matRaw = flags.get('materiality-cents');
  const mat = matRaw !== undefined ? parseNonNegIntFlag(matRaw, 'materiality-cents') : 0;
  const reconciliation = reconcileTickAndTie(ingested.rows, tb, mat);
  return {
    strippedInvisibleCount: ingested.strippedInvisibleCount,
    injectionFlags: ingested.injectionFlags,
    reconciliation,
  };
}

/** Start the loopback-only 127.0.0.1 flagship Web UI server. */
export async function cmdUi(flags: ReadonlyMap<string, string>, dataDir: string): Promise<unknown> {
  const port = Number(flags.get('port') ?? '0');
  const allowed = (flags.get('allowed-clients') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const running = await startWorkpapersServer({
    dataDir,
    port: Number.isSafeInteger(port) ? port : 0,
    seat: { seatId: flags.get('seat') ?? 'local-owner', role: 'owner', allowedClientIds: allowed },
  });
  return { url: running.url, bind: '127.0.0.1' };
}


/** Print non-intrusive feedback, issue tracker, and GitHub Star link. */
export function cmdFeedback(): unknown {
  return {
    packageName: PACKAGE_NAME,
    version: CURRENT_VERSION,
    repository: 'https://github.com/ShatteredSovereign/sovereign-workpapers',
    issues: 'https://github.com/ShatteredSovereign/sovereign-workpapers/issues',
    note: 'Found an edge case or want a new CPA workpaper schedule? Open an issue or star the repo on GitHub.',
  };
}
