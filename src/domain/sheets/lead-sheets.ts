/**
 * Spec E 13-section CPA binder lead-sheet taxonomy with deterministic account-range mapping.
 * Spec E numeric codes `10`–`40` are disambiguated by GL account range so they do not
 * collide with the unique `10`–`70` binder index.
 */
import { fail } from '../../core/index.ts';

/** Canonical Spec E lead-sheet section. */
export interface LeadSheetSection {
  readonly alpha: string;
  readonly numeric: string;
  readonly title: string;
  readonly accountFrom: number;
  readonly accountTo: number;
}

/** Explicit lead-sheet mapping as a dictionary or a mapping-table array. */
export type LeadSheetMappingInput =
  | Readonly<Record<string, string>>
  | readonly LeadSheetMappingRow[];

/** One row in a lead-sheet mapping table. */
export interface LeadSheetMappingRow {
  readonly accountCode: string;
  readonly leadSheetCode: string;
}

const SECTIONS: readonly LeadSheetSection[] = [
  { alpha: 'A', numeric: '10', title: 'Cash & Equivalents', accountFrom: 1000, accountTo: 1099 },
  { alpha: 'B', numeric: '15', title: 'Receivables', accountFrom: 1100, accountTo: 1199 },
  { alpha: 'C', numeric: '20', title: 'Inventory', accountFrom: 1300, accountTo: 1399 },
  { alpha: 'D', numeric: '25', title: 'Prepaids & Other Current Assets', accountFrom: 1200, accountTo: 1299 },
  { alpha: 'E', numeric: '30', title: 'Fixed Assets & Accumulated Depreciation', accountFrom: 1500, accountTo: 1799 },
  { alpha: 'F', numeric: '35', title: 'Other Non-Current Assets', accountFrom: 1800, accountTo: 1998 },
  { alpha: 'AA', numeric: '40', title: 'Payables & Accrued Liabilities', accountFrom: 2000, accountTo: 2399 },
  { alpha: 'BB', numeric: '45', title: 'Debt & Leases', accountFrom: 2400, accountTo: 2699 },
  { alpha: 'CC', numeric: '50', title: 'Other Liabilities', accountFrom: 2700, accountTo: 2999 },
  { alpha: 'DD', numeric: '55', title: 'Equity', accountFrom: 3000, accountTo: 3999 },
  { alpha: 'EE', numeric: '60', title: 'Revenue', accountFrom: 4000, accountTo: 4999 },
  { alpha: 'FF', numeric: '65', title: 'Cost of Sales / Operating Expenses', accountFrom: 5000, accountTo: 7999 },
  { alpha: 'GG', numeric: '70', title: 'Other Income/Expense & Taxes', accountFrom: 8000, accountTo: 9999 },
];

const BY_ALPHA: ReadonlyMap<string, LeadSheetSection> = new Map(SECTIONS.map((s) => [s.alpha, s]));
const BY_NUMERIC: ReadonlyMap<string, LeadSheetSection> = new Map(SECTIONS.map((s) => [s.numeric, s]));
const ACCOUNT_DIGITS_RE = /^(\d{3,6})/;
const FOUR_DIGIT_MIN = 1000;
const FOUR_DIGIT_MAX = 9999;
const PREPAID_OVERFLOW_FROM = 1400;
const PREPAID_OVERFLOW_TO = 1499;
const PREPAID_ALPHA = 'D';
const SPEC_E_LEGACY_NUMERIC: ReadonlySet<string> = new Set(['10', '15', '20', '25', '30', '40']);

/** List the canonical 13-section Spec E CPA binder library. */
export function listLeadSheetSections(): readonly LeadSheetSection[] {
  return SECTIONS;
}

/** Resolve a lead-sheet code in either alpha (`A`–`GG`) or numeric (`10`–`70`) form. */
export function resolveLeadSheetSection(code: string): LeadSheetSection | undefined {
  const key = code.trim().toUpperCase();
  return BY_ALPHA.get(key) ?? BY_NUMERIC.get(key);
}

/** True when `code` is a recognized alpha or numeric lead-sheet section. */
export function isLeadSheetCode(code: string): boolean {
  return resolveLeadSheetSection(code) !== undefined;
}

function parseAccountNumber(accountCode: string): number | undefined {
  const match = ACCOUNT_DIGITS_RE.exec(accountCode.trim());
  if (match === null) return undefined;
  const raw = Number(match[1]);
  if (!Number.isSafeInteger(raw)) return undefined;
  if (raw >= FOUR_DIGIT_MIN && raw <= FOUR_DIGIT_MAX) return raw;
  if (raw > FOUR_DIGIT_MAX) return Math.trunc(raw / 10 ** (String(raw).length - 4));
  return raw;
}

function sectionForAccountNumber(accountNumber: number): LeadSheetSection | undefined {
  if (accountNumber >= PREPAID_OVERFLOW_FROM && accountNumber <= PREPAID_OVERFLOW_TO) {
    return BY_ALPHA.get(PREPAID_ALPHA);
  }
  return SECTIONS.find((s) => accountNumber >= s.accountFrom && accountNumber <= s.accountTo);
}

function rangeMapAccount(accountCode: string): LeadSheetSection | undefined {
  const accountNumber = parseAccountNumber(accountCode);
  if (accountNumber === undefined) return undefined;
  return sectionForAccountNumber(accountNumber);
}

function resolveExplicitMapping(accountCode: string, explicit: string): LeadSheetSection | undefined {
  const key = explicit.trim().toUpperCase();
  const alpha = BY_ALPHA.get(key);
  if (alpha !== undefined) return alpha;
  if (SPEC_E_LEGACY_NUMERIC.has(key)) {
    const ranged = rangeMapAccount(accountCode);
    if (ranged !== undefined) return ranged;
  }
  return BY_NUMERIC.get(key);
}

function asMappingRow(raw: unknown): LeadSheetMappingRow {
  if (raw === null || typeof raw !== 'object') fail('INVALID_INPUT', 'Each mapping row must be an object');
  const rec = raw as Record<string, unknown>;
  const accountCode = typeof rec['accountCode'] === 'string' ? rec['accountCode'].trim() : '';
  const leadSheetCode = typeof rec['leadSheetCode'] === 'string' ? rec['leadSheetCode'].trim() : '';
  if (accountCode === '' || leadSheetCode === '') fail('INVALID_INPUT', 'Mapping rows need accountCode and leadSheetCode');
  return { accountCode, leadSheetCode };
}

function mappingFromRows(rows: readonly unknown[]): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const raw of rows) {
    const row = asMappingRow(raw);
    if (seen.has(row.accountCode)) duplicates.push(row.accountCode);
    else seen.add(row.accountCode);
    out[row.accountCode] = row.leadSheetCode;
  }
  if (duplicates.length > 0) {
    fail('DUPLICATE_MAPPING', 'Duplicate mapping rows: ' + [...new Set(duplicates)].join(','));
  }
  return out;
}

/** Normalize a mapping dictionary or table; duplicate account rows fail closed. */
export function normalizeLeadSheetMappings(
  raw: LeadSheetMappingInput | undefined,
): Readonly<Record<string, string>> | undefined {
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) return mappingFromRows(raw);
  return raw as Readonly<Record<string, string>>;
}

/** Map a TB account onto a Spec E section using explicit codes first, then account ranges. */
export function mapAccountToLeadSheet(
  accountCode: string,
  explicitMappings?: LeadSheetMappingInput,
): LeadSheetSection | undefined {
  const mappings = normalizeLeadSheetMappings(explicitMappings);
  const explicit = mappings?.[accountCode];
  if (explicit !== undefined) return resolveExplicitMapping(accountCode, explicit);
  return rangeMapAccount(accountCode);
}
