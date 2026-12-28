/**
 * ERP-agnostic account classification from Spec E code ranges plus name heuristics.
 */
import type { AccountKind } from './types.ts';

const ACCOUNT_DIGITS_RE = /^(\d{3,6})/;
const FOUR_DIGIT_MIN = 1000;
const FOUR_DIGIT_MAX = 9999;

const NAME_RULES: readonly { readonly kind: AccountKind; readonly needles: readonly string[] }[] = [
  { kind: 'accum_dep', needles: ['accum', 'accumulated dep', 'a/d ', 'allowance for dep'] },
  { kind: 'fixed_asset_cost', needles: ['fixed asset', 'equipment', 'vehicle', 'furniture', 'building', 'machinery'] },
  { kind: 'retained_earnings', needles: ['retained earning', 'members equity', 'owner equity'] },
  { kind: 'distribution', needles: ['distribution', 'dividend', 'owner draw', 'shareholder draw', 'member draw'] },
  { kind: 'payroll_liability', needles: ['payroll liab', 'payroll tax', 'fica', 'withholding', '941'] },
  { kind: 'loan', needles: ['loan payable', 'note payable', 'notes payable', 'line of credit', 'mortgage'] },
  { kind: 'interest_expense', needles: ['interest expense', 'interest exp'] },
  { kind: 'repairs', needles: ['repair', 'maintenance', 'supplies'] },
  { kind: 'misc_income', needles: ['miscellaneous income', 'misc income', 'other income'] },
  { kind: 'misc_expense', needles: ['miscellaneous expense', 'misc expense', 'other expense'] },
  { kind: 'gain_loss', needles: ['gain on', 'loss on', 'gain/loss', 'disposal'] },
  { kind: 'cash', needles: ['cash', 'checking', 'savings', 'operating account'] },
];

const CODE_BANDS: readonly { readonly from: number; readonly to: number; readonly kind: AccountKind }[] = [
  { from: 1000, to: 1099, kind: 'cash' },
  { from: 1100, to: 1499, kind: 'asset' },
  { from: 1500, to: 1899, kind: 'fixed_asset_cost' },
  { from: 1900, to: 1998, kind: 'accum_dep' },
  { from: 2000, to: 2099, kind: 'liability' },
  { from: 2100, to: 2199, kind: 'payroll_liability' },
  { from: 2200, to: 2399, kind: 'liability' },
  { from: 2400, to: 2999, kind: 'loan' },
  { from: 3000, to: 3199, kind: 'equity' },
  { from: 3200, to: 3299, kind: 'retained_earnings' },
  { from: 3300, to: 3399, kind: 'distribution' },
  { from: 3400, to: 3999, kind: 'equity' },
  { from: 4000, to: 4999, kind: 'revenue' },
  { from: 5000, to: 5999, kind: 'cogs' },
  { from: 6000, to: 6999, kind: 'expense' },
  { from: 7000, to: 7999, kind: 'misc_income' },
  { from: 8000, to: 9999, kind: 'expense' },
];

const DEBIT_KINDS: ReadonlySet<AccountKind> = new Set([
  'cash', 'asset', 'fixed_asset_cost', 'cogs', 'expense', 'repairs', 'interest_expense', 'misc_expense', 'distribution',
]);

const PL_KINDS: ReadonlySet<AccountKind> = new Set([
  'revenue', 'cogs', 'expense', 'repairs', 'misc_income', 'misc_expense', 'interest_expense', 'gain_loss',
]);

const EXPENSE_KINDS: ReadonlySet<AccountKind> = new Set([
  'expense', 'repairs', 'cogs', 'misc_expense', 'interest_expense',
]);

function parseAccountNumber(accountCode: string): number | undefined {
  const match = ACCOUNT_DIGITS_RE.exec(accountCode.trim());
  if (match === null || match[1] === undefined) return undefined;
  const raw = Number(match[1]);
  if (!Number.isSafeInteger(raw)) return undefined;
  if (raw >= FOUR_DIGIT_MIN && raw <= FOUR_DIGIT_MAX) return raw;
  if (raw > FOUR_DIGIT_MAX) return Math.trunc(raw / 10 ** (String(raw).length - 4));
  return raw;
}

function kindFromCode(num: number): AccountKind {
  const band = CODE_BANDS.find((b) => num >= b.from && num <= b.to);
  return band?.kind ?? 'other';
}

function kindFromName(accountName: string): AccountKind | undefined {
  const lower = accountName.toLowerCase();
  for (const rule of NAME_RULES) {
    if (rule.needles.some((n) => lower.includes(n))) return rule.kind;
  }
  return undefined;
}

/** Classify an account using name heuristics first, then Spec E numeric ranges. */
export function classifyAccount(accountCode: string, accountName: string): AccountKind {
  const named = kindFromName(accountName);
  if (named !== undefined) return named;
  const num = parseAccountNumber(accountCode);
  return num === undefined ? 'other' : kindFromCode(num);
}

/** Normal balance side for a classified account. */
export function normalBalance(kind: AccountKind): 'debit' | 'credit' {
  return DEBIT_KINDS.has(kind) ? 'debit' : 'credit';
}

/** True when the account is a P&L (income statement) account. */
export function isProfitAndLoss(kind: AccountKind): boolean {
  if (kind === 'other' || kind === 'cash') return false;
  return PL_KINDS.has(kind);
}

/** True when the account is an operating-expense style account. */
export function isExpenseLike(kind: AccountKind): boolean {
  if (kind === 'revenue' || kind === 'cash') return false;
  return EXPENSE_KINDS.has(kind);
}
