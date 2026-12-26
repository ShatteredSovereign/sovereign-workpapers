/**
 * Standard CPA lead-sheet section codes (A–EE and 10–40) for workpaper indexing.
 */

/** Canonical lead-sheet section. */
export interface LeadSheetSection {
  readonly alpha: string;
  readonly numeric: string;
  readonly title: string;
}

const SECTIONS: readonly LeadSheetSection[] = [
  { alpha: 'A', numeric: '10', title: 'Cash' },
  { alpha: 'B', numeric: '15', title: 'Receivables' },
  { alpha: 'C', numeric: '20', title: 'Inventory' },
  { alpha: 'D', numeric: '20', title: 'Prepaid Expenses' },
  { alpha: 'E', numeric: '25', title: 'Other Current Assets' },
  { alpha: 'F', numeric: '40', title: 'Property, Plant & Equipment' },
  { alpha: 'G', numeric: '20', title: 'Investments & Other Assets' },
  { alpha: 'AA', numeric: '30', title: 'Accounts Payable' },
  { alpha: 'BB', numeric: '30', title: 'Accrued Liabilities' },
  { alpha: 'CC', numeric: '40', title: 'Debt & Notes Payable' },
  { alpha: 'DD', numeric: '40', title: 'Equity' },
  { alpha: 'EE', numeric: '40', title: 'Income Taxes & Other' },
];

const BY_ALPHA: ReadonlyMap<string, LeadSheetSection> = new Map(SECTIONS.map((s) => [s.alpha, s]));
const BY_NUMERIC: ReadonlyMap<string, LeadSheetSection> = new Map(SECTIONS.map((s) => [s.numeric, s]));

/** List the built-in CPA lead-sheet catalog (A–EE and 10–40). */
export function listLeadSheetSections(): readonly LeadSheetSection[] {
  return SECTIONS;
}

/** Resolve a lead-sheet code in either alpha (`A`–`EE`) or numeric (`10`–`40`) form. */
export function resolveLeadSheetSection(code: string): LeadSheetSection | undefined {
  const key = code.trim().toUpperCase();
  return BY_ALPHA.get(key) ?? BY_NUMERIC.get(key);
}

/** True when `code` is a recognized alpha or numeric lead-sheet section. */
export function isLeadSheetCode(code: string): boolean {
  return resolveLeadSheetSection(code) !== undefined;
}
