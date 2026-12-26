/**
 * Untrusted CSV / JSON / PDF-text sub-schedule ingestion for tick-and-tie.
 */
import {
  assertCents,
  assertNonEmptyText,
  assertSafeId,
  fail,
  neutralizeCsvCell,
  parseJsonSafe,
  parseMoneyToCents,
  parseRfc4180,
  sanitizeUntrustedText,
} from '../core/index.ts';
import type { IngestedSubSchedule, SubScheduleCategory, SubScheduleRow } from './tick-types.ts';

const MAX_DESC_LEN = 200;
const MAX_ERP_LEN = 64;
const PDF_HEADER_LABELS: ReadonlySet<string> = new Set(['account', 'accountcode']);

function unwrapNeutralizedAmount(raw: string): string {
  return raw.startsWith("'") && raw.length > 1 ? raw.slice(1) : raw;
}

function normalizeCategory(raw: string | undefined): SubScheduleCategory {
  const upper = (raw ?? 'GENERAL').trim().toUpperCase();
  if (upper === 'WIP' || upper === 'OIL_GAS' || upper === 'AP_AGING' || upper === 'AR_AGING' || upper === 'BANK_REC') {
    return upper;
  }
  return 'GENERAL';
}

function resolveRowCategory(rawCat: string | undefined, fallback: SubScheduleCategory): SubScheduleCategory {
  return rawCat !== undefined && rawCat.length > 0 ? normalizeCategory(rawCat) : fallback;
}

function parseAmount(amountRaw: string | number): number {
  return typeof amountRaw === 'number'
    ? assertCents(amountRaw, 'amountCents')
    : parseMoneyToCents(unwrapNeutralizedAmount(amountRaw), 'amount');
}

function buildRow(
  accountRaw: string,
  descRaw: string,
  amountRaw: string | number,
  meta: { erp: string; category: SubScheduleCategory },
): SubScheduleRow {
  return {
    accountCode: assertSafeId(accountRaw, 'accountCode'),
    description: neutralizeCsvCell(assertNonEmptyText(descRaw, 'description', MAX_DESC_LEN)),
    amountCents: parseAmount(amountRaw),
    sourceErp: assertNonEmptyText(meta.erp, 'sourceErp', MAX_ERP_LEN),
    category: meta.category,
  };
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

function ingestCsvRecord(
  rec: { readonly line: number; readonly cells: readonly string[] },
  erp: string,
  fallback: SubScheduleCategory,
): SubScheduleRow {
  if (rec.cells.length < 3) {
    fail('CSV_MALFORMED', 'Truncated CSV row at line ' + String(rec.line) + ': expected at least 3 columns');
  }
  return buildRowFromCells(rec.cells.map((cell) => neutralizeCsvCell(cell)), erp, fallback);
}

/** Ingest an untrusted CSV sub-schedule (columns: accountCode,description,amount[,category]). */
export function ingestSubScheduleCsv(
  rawCsv: string,
  sourceErp = 'GENERIC_CSV',
  defaultCategory: SubScheduleCategory = 'GENERAL',
): IngestedSubSchedule {
  const report = sanitizeUntrustedText(rawCsv, true);
  const parsed = parseRfc4180(report.sanitized, ',');
  if (parsed.length < 2) fail('INVALID_INPUT', 'CSV sub-schedule requires a header and at least one row');
  const rows = parsed.slice(1).map((rec) => ingestCsvRecord(rec, sourceErp, defaultCategory));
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
