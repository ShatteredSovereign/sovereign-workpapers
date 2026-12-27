/**
 * Year-end closing: roll from the Adjusted TB, close P&L into Retained Earnings,
 * and reset revenue and expense accounts to zero for the next opening TB.
 */
import { fail, sumCents } from '../core/index.ts';
import { mapAccountToLeadSheet, type LeadSheetMappingInput } from './sheets/lead-sheets.ts';
import type { TrialBalanceAccount } from './tick-types.ts';

const PL_ALPHAS: ReadonlySet<string> = new Set(['10', '20', '30', '40']);
const RE_NAME_RE = /retained earnings/i;
const RE_ACCOUNT_CODES: readonly string[] = ['3100', '3900'];
const PL_ACCOUNT_MIN = 4000;
const PL_ACCOUNT_MAX = 9999;
const FOUR_DIGIT_MAX = 9999;
const FOUR_DIGIT_LEN = 4;
const ACCOUNT_DIGITS_RE = /^(\d{3,6})/;

function cloneRow(row: TrialBalanceAccount, balanceCents: number): TrialBalanceAccount {
  return {
    accountCode: row.accountCode,
    accountName: row.accountName,
    balanceCents,
    ...(row.clientId !== undefined ? { clientId: row.clientId } : {}),
    ...(row.engagementId !== undefined ? { engagementId: row.engagementId } : {}),
  };
}

function accountNumber(accountCode: string): number | undefined {
  const match = ACCOUNT_DIGITS_RE.exec(accountCode.trim());
  if (match === null) return undefined;
  const raw = Number(match[1]);
  if (!Number.isSafeInteger(raw)) return undefined;
  if (raw > FOUR_DIGIT_MAX) return Math.trunc(raw / 10 ** (String(raw).length - FOUR_DIGIT_LEN));
  return raw;
}

/** True when the account is a revenue or expense P&L account. */
export function isProfitAndLossAccount(
  account: TrialBalanceAccount,
  mappings?: LeadSheetMappingInput,
): boolean {
  const section = mapAccountToLeadSheet(account.accountCode, mappings);
  if (section !== undefined) return PL_ALPHAS.has(section.alpha);
  const number = accountNumber(account.accountCode);
  return number !== undefined && number >= PL_ACCOUNT_MIN && number <= PL_ACCOUNT_MAX;
}

function retainedEarningsIndex(rows: readonly TrialBalanceAccount[]): number {
  const named = rows.findIndex((row) => RE_NAME_RE.test(row.accountName));
  if (named >= 0) return named;
  return rows.findIndex((row) => RE_ACCOUNT_CODES.includes(row.accountCode));
}

function plBalanceCents(
  rows: readonly TrialBalanceAccount[],
  mappings?: LeadSheetMappingInput,
): number {
  return sumCents(rows.filter((row) => isProfitAndLossAccount(row, mappings)).map((row) => row.balanceCents));
}

/** Close P&L into Retained Earnings and zero revenue/expense accounts. */
export function closeProfitAndLossIntoRetainedEarnings(
  rows: readonly TrialBalanceAccount[],
  mappings?: LeadSheetMappingInput,
): TrialBalanceAccount[] {
  const plSum = plBalanceCents(rows, mappings);
  const hasPl = rows.some((row) => isProfitAndLossAccount(row, mappings) && row.balanceCents !== 0);
  if (!hasPl) return rows.map((row) => cloneRow(row, row.balanceCents));
  const reIndex = retainedEarningsIndex(rows);
  if (reIndex < 0) fail('INVALID_INPUT', 'Year-end close requires a Retained Earnings account');
  return rows.map((row, index) => closedRow({ row, index, reIndex, plSum, mappings }));
}

function closedRow(input: {
  readonly row: TrialBalanceAccount;
  readonly index: number;
  readonly reIndex: number;
  readonly plSum: number;
  readonly mappings?: LeadSheetMappingInput | undefined;
}): TrialBalanceAccount {
  if (input.index === input.reIndex) return cloneRow(input.row, input.row.balanceCents + input.plSum);
  if (isProfitAndLossAccount(input.row, input.mappings)) return cloneRow(input.row, 0);
  return cloneRow(input.row, input.row.balanceCents);
}

/** Rollover TB sources: Adjusted / Unadjusted only; Final FS (RJE) is never used. */
export interface RolloverTbSources {
  readonly trialBalance?: readonly TrialBalanceAccount[];
  readonly unadjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly adjustedTrialBalance?: readonly TrialBalanceAccount[];
  readonly finalFsTrialBalance?: readonly TrialBalanceAccount[];
}

function nonEmpty(rows: readonly TrialBalanceAccount[] | undefined): rows is readonly TrialBalanceAccount[] {
  return rows !== undefined && rows.length > 0;
}

function sameTb(
  left: readonly TrialBalanceAccount[],
  right: readonly TrialBalanceAccount[] | undefined,
): boolean {
  if (right === undefined || right.length !== left.length) return false;
  return left.every((row, index) => {
    const other = right[index];
    return other !== undefined && row.accountCode === other.accountCode && row.balanceCents === other.balanceCents;
  });
}

function legacyUnadjusted(sources: RolloverTbSources): readonly TrialBalanceAccount[] | undefined {
  if (!nonEmpty(sources.trialBalance)) return undefined;
  if (sameTb(sources.trialBalance, sources.finalFsTrialBalance)) return undefined;
  return sources.trialBalance;
}

function adjustedLooksLikeFinalFs(sources: RolloverTbSources): boolean {
  if (!nonEmpty(sources.adjustedTrialBalance) || !nonEmpty(sources.finalFsTrialBalance)) return false;
  return sameTb(sources.adjustedTrialBalance, sources.finalFsTrialBalance);
}

function unadjustedWithoutRje(sources: RolloverTbSources): readonly TrialBalanceAccount[] | undefined {
  if (!adjustedLooksLikeFinalFs(sources) || !nonEmpty(sources.unadjustedTrialBalance)) return undefined;
  if (sameTb(sources.unadjustedTrialBalance, sources.finalFsTrialBalance)) return undefined;
  return sources.unadjustedTrialBalance;
}

function pickRolloverSource(sources: RolloverTbSources): readonly TrialBalanceAccount[] | undefined {
  const reversed = unadjustedWithoutRje(sources);
  if (reversed !== undefined) return reversed;
  if (nonEmpty(sources.adjustedTrialBalance) && !adjustedLooksLikeFinalFs(sources)) {
    return sources.adjustedTrialBalance;
  }
  if (nonEmpty(sources.unadjustedTrialBalance)) return sources.unadjustedTrialBalance;
  return legacyUnadjusted(sources);
}

/** Prefer the Adjusted TB, then Unadjusted; never fall back to Final FS TB. */
export function selectRolloverTrialBalance(sources: RolloverTbSources): readonly TrialBalanceAccount[] {
  const picked = pickRolloverSource(sources);
  if (picked === undefined) fail('INVALID_INPUT', 'Year-end rollover requires an Adjusted or Unadjusted Trial Balance');
  return picked;
}
