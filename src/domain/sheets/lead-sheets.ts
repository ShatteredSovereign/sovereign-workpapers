/**
 * Spec E 13-section CPA binder lead-sheet taxonomy with deterministic account-range mapping.
 * Balance-sheet sections use alpha codes; income-statement sections use `10`–`40`.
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
  | Readonly<Record<string, unknown>>
  | readonly LeadSheetMappingRow[];

/** One row in a lead-sheet mapping table. */
export interface LeadSheetMappingRow {
  readonly accountCode: string;
  readonly leadSheetCode: string;
}

const SECTIONS: readonly LeadSheetSection[] = [
  { alpha: 'A', numeric: 'A', title: 'Cash and Cash Equivalents', accountFrom: 1000, accountTo: 1099 },
  { alpha: 'B', numeric: 'B', title: 'Accounts Receivable and Allowance', accountFrom: 1100, accountTo: 1199 },
  { alpha: 'C', numeric: 'C', title: 'Inventory', accountFrom: 1200, accountTo: 1299 },
  { alpha: 'D', numeric: 'D', title: 'Prepaid Expenses and Other Current Assets', accountFrom: 1300, accountTo: 1499 },
  { alpha: 'E', numeric: 'E', title: 'Property, Plant, and Equipment (Net)', accountFrom: 1500, accountTo: 1998 },
  { alpha: 'AA', numeric: 'AA', title: 'Accounts Payable', accountFrom: 2000, accountTo: 2099 },
  { alpha: 'BB', numeric: 'BB', title: 'Accrued Liabilities and Payroll Taxes', accountFrom: 2100, accountTo: 2399 },
  { alpha: 'CC', numeric: 'CC', title: 'Notes Payable and Long-Term Debt', accountFrom: 2400, accountTo: 2999 },
  { alpha: 'EE', numeric: 'EE', title: 'Stockholders / Members Equity', accountFrom: 3000, accountTo: 3999 },
  { alpha: '10', numeric: '10', title: 'Revenue (Net)', accountFrom: 4000, accountTo: 4999 },
  { alpha: '20', numeric: '20', title: 'Cost of Goods Sold', accountFrom: 5000, accountTo: 5999 },
  { alpha: '30', numeric: '30', title: 'Operating Expenses', accountFrom: 6000, accountTo: 6999 },
  { alpha: '40', numeric: '40', title: 'Other Income / Expense and Income Taxes', accountFrom: 7000, accountTo: 9999 },
];

const BY_CODE: ReadonlyMap<string, LeadSheetSection> = new Map(SECTIONS.map((s) => [s.alpha, s]));
const ACCOUNT_DIGITS_RE = /^(\d{3,6})/;
const FOUR_DIGIT_MIN = 1000;
const FOUR_DIGIT_MAX = 9999;

/** List the canonical 13-section Spec E CPA binder library. */
export function listLeadSheetSections(): readonly LeadSheetSection[] {
  return SECTIONS;
}

/** Resolve a lead-sheet code in Spec E alpha or numeric form. */
export function resolveLeadSheetSection(code: string): LeadSheetSection | undefined {
  return BY_CODE.get(code.trim().toUpperCase());
}

/** True when `code` is a recognized Spec E lead-sheet section. */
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

function rangeMapAccount(accountCode: string): LeadSheetSection | undefined {
  const accountNumber = parseAccountNumber(accountCode);
  if (accountNumber === undefined) return undefined;
  return SECTIONS.find((s) => accountNumber >= s.accountFrom && accountNumber <= s.accountTo);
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

function assertExplicitCode(accountCode: string, value: unknown): string {
  if (value === null || value === undefined || value === '') {
    fail('UNMAPPED_ACCOUNTS', 'Explicit mapping for ' + accountCode + ' is empty');
  }
  if (Array.isArray(value)) return codeFromArray(accountCode, value);
  if (typeof value !== 'string') fail('UNMAPPED_ACCOUNTS', 'Explicit mapping for ' + accountCode + ' is invalid');
  return value;
}

function codeFromArray(accountCode: string, value: readonly unknown[]): string {
  if (value.length > 1) fail('DUPLICATE_MAPPING', 'Account ' + accountCode + ' maps to multiple lead sheets');
  const only = value[0];
  if (typeof only !== 'string' || only.trim() === '') {
    fail('UNMAPPED_ACCOUNTS', 'Explicit mapping for ' + accountCode + ' is empty');
  }
  return only;
}

function mappingFromDict(raw: Readonly<Record<string, unknown>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const accountCode of Object.keys(raw)) {
    if (accountCode === '__proto__' || accountCode === 'constructor' || accountCode === 'prototype') {
      fail('INVALID_INPUT', 'Forbidden JSON key: ' + accountCode);
    }
    out[accountCode] = assertExplicitCode(accountCode, raw[accountCode]);
  }
  return out;
}

function asMappingDict(raw: object): Readonly<Record<string, unknown>> {
  return raw as Readonly<Record<string, unknown>>;
}

/** Normalize a mapping dictionary or table; null/array collisions fail closed. */
export function normalizeLeadSheetMappings(
  raw: LeadSheetMappingInput | undefined,
): Readonly<Record<string, string>> | undefined {
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) return mappingFromRows(raw);
  return mappingFromDict(asMappingDict(raw));
}

/** Map a TB account onto a Spec E section using explicit codes first, then account ranges. */
export function mapAccountToLeadSheet(
  accountCode: string,
  explicitMappings?: LeadSheetMappingInput,
): LeadSheetSection | undefined {
  const mappings = normalizeLeadSheetMappings(explicitMappings);
  const explicit = mappings?.[accountCode];
  if (explicit !== undefined) return resolveLeadSheetSection(explicit);
  return rangeMapAccount(accountCode);
}
