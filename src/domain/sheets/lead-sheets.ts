/**
 * Spec E 13-section CPA binder lead-sheet taxonomy with deterministic account-range mapping.
 */

/** Canonical Spec E lead-sheet section. */
export interface LeadSheetSection {
  readonly alpha: string;
  readonly numeric: string;
  readonly title: string;
  readonly accountFrom: number;
  readonly accountTo: number;
}

const SECTIONS: readonly LeadSheetSection[] = [
  { alpha: 'A', numeric: '10', title: 'Cash & Equivalents', accountFrom: 1000, accountTo: 1099 },
  { alpha: 'B', numeric: '15', title: 'Receivables', accountFrom: 1100, accountTo: 1199 },
  { alpha: 'C', numeric: '20', title: 'Inventory', accountFrom: 1300, accountTo: 1399 },
  { alpha: 'D', numeric: '25', title: 'Prepaids & Other Current Assets', accountFrom: 1200, accountTo: 1299 },
  { alpha: 'E', numeric: '30', title: 'Fixed Assets & Accumulated Depreciation', accountFrom: 1500, accountTo: 1799 },
  { alpha: 'F', numeric: '35', title: 'Other Non-Current Assets', accountFrom: 1800, accountTo: 1999 },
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

/** Map a TB account onto a Spec E section using explicit codes first, then account ranges. */
export function mapAccountToLeadSheet(
  accountCode: string,
  explicitMappings?: Readonly<Record<string, string>>,
): LeadSheetSection | undefined {
  const explicit = explicitMappings?.[accountCode];
  if (explicit !== undefined) return resolveLeadSheetSection(explicit);
  const accountNumber = parseAccountNumber(accountCode);
  if (accountNumber === undefined) return undefined;
  return sectionForAccountNumber(accountNumber);
}
