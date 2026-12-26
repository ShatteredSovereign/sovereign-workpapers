/**
 * ERP-Agnostic PDF / Excel / CSV Tick-and-Tie Reconciliation Engine.
 * Neutralizes CSV formula injection (FM-016), runs zero-LLM invisible-Unicode/prompt-injection
 * sanitization (FM-012, FM-019), and reconciles sub-schedules against Trial Balance accounts
 * using ReadonlyMap lookups (FM-026) and penny-exact tie-out badges.
 */
import {
  assertCents,
  assertNonEmptyText,
  assertNonNegativeCents,
  assertSafeId,
  fail,
  neutralizeCsvCell,
  parseCsv,
  parseJsonSafe,
  parseMoneyToCents,
  sanitizeUntrustedText,
  sumCents,
} from '../core/index.ts';

/** Supported ERP source labels (open-ended sanitized string allowed). */
export type SubScheduleCategory = 'WIP' | 'OIL_GAS' | 'AP_AGING' | 'AR_AGING' | 'BANK_REC' | 'GENERAL';

/** Tie-out status badge emitted per control account. */
export type TieOutBadge = 'TIED' | 'VARIANCE' | 'MISSING_TB_ACCOUNT';

/** Normalized sub-schedule row after sanitization and money parsing. */
export interface SubScheduleRow {
  readonly accountCode: string;
  readonly description: string;
  readonly amountCents: number;
  readonly sourceErp: string;
  readonly category: SubScheduleCategory;
}

/** Result of ingesting an untrusted CSV, JSON, or PDF-text sub-schedule. */
export interface IngestedSubSchedule {
  readonly rows: readonly SubScheduleRow[];
  readonly strippedInvisibleCount: number;
  readonly injectionFlags: readonly string[];
}

/** Trial Balance / GL control account balance. */
export interface TrialBalanceAccount {
  readonly accountCode: string;
  readonly accountName: string;
  readonly balanceCents: number;
}

/** Single reconciled control account tie-out line. */
export interface TickAndTieLine {
  readonly workpaperRef: string;
  readonly accountCode: string;
  readonly accountName: string;
  readonly category: SubScheduleCategory;
  readonly subScheduleTotalCents: number;
  readonly trialBalanceCents: number | null;
  readonly varianceCents: number;
  readonly isMaterial: boolean;
  readonly badge: TieOutBadge;
}

/** Full tick-and-tie reconciliation summary. */
export interface TickAndTieSummary {
  readonly materialityCents: number;
  readonly lines: readonly TickAndTieLine[];
  readonly tiedCount: number;
  readonly varianceCount: number;
  readonly missingTbCount: number;
  readonly materialVarianceCount: number;
}

const MAX_DESC_LEN = 200;
const MAX_ERP_LEN = 64;
const MAX_ACCOUNT_NAME_LEN = 160;
const CATEGORY_PREFIX: ReadonlyMap<SubScheduleCategory, string> = new Map([
  ['WIP', 'WP-WIP'],
  ['OIL_GAS', 'WP-OG'],
  ['AP_AGING', 'WP-AP'],
  ['AR_AGING', 'WP-AR'],
  ['BANK_REC', 'WP-BNK'],
  ['GENERAL', 'WP-TT'],
]);

function normalizeCategory(raw: string | undefined): SubScheduleCategory {
  const upper = (raw ?? 'GENERAL').trim().toUpperCase();
  if (upper === 'WIP' || upper === 'OIL_GAS' || upper === 'AP_AGING' || upper === 'AR_AGING' || upper === 'BANK_REC') {
    return upper;
  }
  return 'GENERAL';
}

function buildRow(
  accountRaw: string,
  descRaw: string,
  amountRaw: string | number,
  meta: { erp: string; category: SubScheduleCategory },
): SubScheduleRow {
  const accountCode = assertSafeId(accountRaw, 'accountCode');
  const description = neutralizeCsvCell(assertNonEmptyText(descRaw, 'description', MAX_DESC_LEN));
  const amountCents =
    typeof amountRaw === 'number'
      ? assertCents(amountRaw, 'amountCents')
      : parseMoneyToCents(amountRaw, 'amount');
  return {
    accountCode,
    description,
    amountCents,
    sourceErp: assertNonEmptyText(meta.erp, 'sourceErp', MAX_ERP_LEN),
    category: meta.category,
  };
}

/** Ingest an untrusted CSV sub-schedule (columns: accountCode,description,amount[,category]). */
function resolveRowCategory(rawCat: string | undefined, fallback: SubScheduleCategory): SubScheduleCategory {
  return rawCat !== undefined && rawCat.length > 0 ? normalizeCategory(rawCat) : fallback;
}

function extractAmountRaw(rec: Record<string, unknown>): string | number {
  if (typeof rec['amountCents'] === 'number') return rec['amountCents'];
  return typeof rec['amount'] === 'string' ? rec['amount'] : '';
}

function parseJsonRow(item: unknown, erp: string, fallback: SubScheduleCategory): SubScheduleRow {
  if (item === null || typeof item !== 'object') fail('INVALID_INPUT', 'Each JSON row must be an object');
  const rec = item as Record<string, unknown>;
  const acc = typeof rec['accountCode'] === 'string' ? rec['accountCode'] : '';
  const desc = typeof rec['description'] === 'string' ? rec['description'] : '';
  const catRaw = typeof rec['category'] === 'string' ? rec['category'] : undefined;
  return buildRow(acc, desc, extractAmountRaw(rec), { erp, category: resolveRowCategory(catRaw, fallback) });
}

const PDF_HEADER_LABELS: ReadonlySet<string> = new Set(['account', 'accountcode']);

function buildRowFromCells(
  cells: readonly string[],
  erp: string,
  fallback: SubScheduleCategory,
): SubScheduleRow {
  return buildRow(cells[0] ?? '', cells[1] ?? '', cells[2] ?? '', {
    erp,
    category: resolveRowCategory(cells[3], fallback),
  });
}

function parsePdfTableLine(line: string, erp: string, fallback: SubScheduleCategory): SubScheduleRow | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;
  const parts = trimmed.split('|').map((p) => p.trim());
  if (parts.length < 3 || PDF_HEADER_LABELS.has((parts[0] ?? '').toLowerCase())) return null;
  return buildRowFromCells(parts, erp, fallback);
}

/** Ingest an untrusted CSV sub-schedule (columns: accountCode,description,amount[,category]). */
export function ingestSubScheduleCsv(
  rawCsv: string,
  sourceErp = 'GENERIC_CSV',
  defaultCategory: SubScheduleCategory = 'GENERAL',
): IngestedSubSchedule {
  const report = sanitizeUntrustedText(rawCsv, true);
  const parsed = parseCsv(report.sanitized);
  if (parsed.length < 2) fail('INVALID_INPUT', 'CSV sub-schedule requires a header and at least one row');
  const rows = parsed
    .slice(1)
    .filter((cols) => cols.length >= 3)
    .map((cols) => buildRowFromCells(cols, sourceErp, defaultCategory));
  return { rows, strippedInvisibleCount: report.strippedInvisibleCount, injectionFlags: report.injectionFlags };
}

/** Ingest a normalized JSON sub-schedule array safely (FM-014). */
export function ingestSubScheduleJson(
  rawJson: string,
  sourceErp = 'GENERIC_JSON',
  defaultCategory: SubScheduleCategory = 'GENERAL',
): IngestedSubSchedule {
  const report = sanitizeUntrustedText(rawJson, true);
  const parsed = parseJsonSafe(report.sanitized);
  if (!Array.isArray(parsed)) fail('INVALID_INPUT', 'JSON sub-schedule must be an array');
  const rows = parsed.map((item) => parseJsonRow(item, sourceErp, defaultCategory));
  return { rows, strippedInvisibleCount: report.strippedInvisibleCount, injectionFlags: report.injectionFlags };
}

/** Ingest a pre-extracted PDF text table (pipe-delimited: "1250 | Underbillings | 45000.00 | WIP"). */
export function ingestSubSchedulePdfText(
  rawPdfText: string,
  sourceErp = 'PDF_TABLE',
  defaultCategory: SubScheduleCategory = 'GENERAL',
): IngestedSubSchedule {
  const report = sanitizeUntrustedText(rawPdfText, true);
  const rows: SubScheduleRow[] = [];
  for (const line of report.sanitized.split(/\r?\n/)) {
    const row = parsePdfTableLine(line, sourceErp, defaultCategory);
    if (row !== null) rows.push(row);
  }
  return { rows, strippedInvisibleCount: report.strippedInvisibleCount, injectionFlags: report.injectionFlags };
}

interface GroupedAccount {
  readonly amounts: number[];
  readonly category: SubScheduleCategory;
}

function groupRowsByAccount(rows: readonly SubScheduleRow[]): Map<string, GroupedAccount> {
  const grouped = new Map<string, GroupedAccount>();
  for (const row of rows) {
    const existing = grouped.get(row.accountCode);
    if (existing !== undefined) {
      existing.amounts.push(row.amountCents);
    } else {
      grouped.set(row.accountCode, { amounts: [row.amountCents], category: row.category });
    }
  }
  return grouped;
}

function evaluateTieOutLine(
  accountCode: string,
  group: GroupedAccount,
  tbMap: ReadonlyMap<string, TrialBalanceAccount>,
  meta: { refIndex: number; materialityCents: number },
): TickAndTieLine {
  const subTotal = sumCents(group.amounts);
  const tb = tbMap.get(accountCode);
  const prefix = CATEGORY_PREFIX.get(group.category) ?? 'WP-TT';
  const workpaperRef = `${prefix}-${String(meta.refIndex).padStart(2, '0')}`;
  if (tb === undefined) {
    return {
      workpaperRef,
      accountCode,
      accountName: '(Missing in Trial Balance)',
      category: group.category,
      subScheduleTotalCents: subTotal,
      trialBalanceCents: null,
      varianceCents: subTotal,
      isMaterial: Math.abs(subTotal) > meta.materialityCents,
      badge: 'MISSING_TB_ACCOUNT',
    };
  }
  const variance = subTotal - tb.balanceCents;
  const badge: TieOutBadge = variance === 0 ? 'TIED' : 'VARIANCE';
  return {
    workpaperRef,
    accountCode,
    accountName: tb.accountName,
    category: group.category,
    subScheduleTotalCents: subTotal,
    trialBalanceCents: tb.balanceCents,
    varianceCents: variance,
    isMaterial: Math.abs(variance) > meta.materialityCents,
    badge,
  };
}

/** Deterministically tick-and-tie sub-schedule totals against Trial Balance control accounts. */
export function reconcileTickAndTie(
  subRows: readonly SubScheduleRow[],
  trialBalance: readonly TrialBalanceAccount[],
  materialityCents = 0,
): TickAndTieSummary {
  const safeMat = assertNonNegativeCents(materialityCents, 'materialityCents');
  const tbMap = new Map<string, TrialBalanceAccount>();
  for (const acc of trialBalance) {
    const code = assertSafeId(acc.accountCode, 'accountCode');
    tbMap.set(code, {
      accountCode: code,
      accountName: assertNonEmptyText(acc.accountName, 'accountName', MAX_ACCOUNT_NAME_LEN),
      balanceCents: assertCents(acc.balanceCents, 'balanceCents'),
    });
  }
  const grouped = groupRowsByAccount(subRows);
  const categoryCounters = new Map<SubScheduleCategory, number>();
  const lines: TickAndTieLine[] = [];
  for (const [accountCode, group] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const nextIdx = (categoryCounters.get(group.category) ?? 0) + 1;
    categoryCounters.set(group.category, nextIdx);
    lines.push(evaluateTieOutLine(accountCode, group, tbMap, { refIndex: nextIdx, materialityCents: safeMat }));
  }
  return {
    materialityCents: safeMat,
    lines,
    tiedCount: lines.filter((l) => l.badge === 'TIED').length,
    varianceCount: lines.filter((l) => l.badge === 'VARIANCE').length,
    missingTbCount: lines.filter((l) => l.badge === 'MISSING_TB_ACCOUNT').length,
    materialVarianceCount: lines.filter((l) => l.badge !== 'TIED' && l.isMaterial).length,
  };
}
