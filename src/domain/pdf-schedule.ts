/**
 * Turn extracted PDF text into tick-and-tie rows. Supports pipe tables and
 * ordinary bank-statement ending balances tied to a single cash account.
 */
import { fail, parseMoneyToCents } from '../core/index.ts';
import { ingestSubSchedulePdfText } from './tick-ingest.ts';
import type { IngestedSubSchedule, SubScheduleRow, TrialBalanceAccount } from './tick-types.ts';

const ENDING_BALANCE_RE = /(?:ending|closing)\s+balance[:\s$]*(-?\$?[\d,]+\.\d{2})/i;
const CASH_FROM = 1000;
const CASH_TO = 1099;

function cashAccounts(trialBalance: readonly TrialBalanceAccount[]): TrialBalanceAccount[] {
  return trialBalance.filter((row) => {
    const code = Number(row.accountCode);
    return Number.isInteger(code) && code >= CASH_FROM && code <= CASH_TO;
  });
}

function statementRow(account: TrialBalanceAccount, amountCents: number): SubScheduleRow {
  return {
    accountCode: account.accountCode,
    description: 'Bank statement ending balance',
    amountCents,
    sourceErp: 'PDF_STATEMENT',
    category: 'BANK_REC',
  };
}

function endingBalanceCents(text: string): number | undefined {
  const match = ENDING_BALANCE_RE.exec(text);
  if (match === null || match[1] === undefined) return undefined;
  return parseMoneyToCents(match[1], 'ending balance');
}

/** Ingest PDF text as a supporting schedule, including bank-statement balances. */
export function ingestPdfScheduleText(
  text: string,
  trialBalance: readonly TrialBalanceAccount[],
): IngestedSubSchedule {
  const table = ingestSubSchedulePdfText(text, 'PDF_TABLE');
  if (table.rows.length > 0) return table;
  const ending = endingBalanceCents(text);
  if (ending === undefined) {
    fail('INVALID_INPUT', 'No schedule rows found in this PDF. Use a table with account codes, or a bank statement that shows an ending balance.');
  }
  const cash = cashAccounts(trialBalance);
  if (cash.length !== 1 || cash[0] === undefined) {
    fail('INVALID_INPUT', 'This bank statement has no account codes. Keep a single cash account (1000-1099) on the trial balance so the ending balance can be tied.');
  }
  return {
    rows: [statementRow(cash[0], ending)],
    strippedInvisibleCount: table.strippedInvisibleCount,
    injectionFlags: table.injectionFlags,
  };
}
