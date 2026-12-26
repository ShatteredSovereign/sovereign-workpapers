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
  sumCents,
} from '../core/index.ts';
import { assertTrialBalanceBalanced, assertUniqueTrialBalanceAccounts, detectUnmappedTbAccounts } from './trial-balance.ts';
import type {
  SubScheduleCategory,
  SubScheduleRow,
  TickAndTieLine,
  TickAndTieSummary,
  TrialBalanceAccount,
} from './tick-types.ts';

export type {
  IngestedSubSchedule,
  SubScheduleCategory,
  SubScheduleRow,
  TickAndTieLine,
  TickAndTieSummary,
  TieOutBadge,
  TrialBalanceAccount,
} from './tick-types.ts';

const MAX_ACCOUNT_NAME_LEN = 160;
const CATEGORY_PREFIX: ReadonlyMap<SubScheduleCategory, string> = new Map([
  ['WIP', 'WP-WIP'],
  ['OIL_GAS', 'WP-OG'],
  ['AP_AGING', 'WP-AP'],
  ['AR_AGING', 'WP-AR'],
  ['BANK_REC', 'WP-BNK'],
  ['GENERAL', 'WP-TT'],
]);

interface GroupedAccount {
  readonly amounts: number[];
  readonly category: SubScheduleCategory;
}

function groupRowsByAccount(rows: readonly SubScheduleRow[]): Map<string, GroupedAccount> {
  const grouped = new Map<string, GroupedAccount>();
  for (const row of rows) {
    const existing = grouped.get(row.accountCode);
    if (existing !== undefined) existing.amounts.push(row.amountCents);
    else grouped.set(row.accountCode, { amounts: [row.amountCents], category: row.category });
  }
  return grouped;
}

function missingTbLine(
  accountCode: string,
  group: GroupedAccount,
  meta: { refIndex: number; materialityCents: number },
): TickAndTieLine {
  const subTotal = sumCents(group.amounts);
  const prefix = CATEGORY_PREFIX.get(group.category) ?? 'WP-TT';
  return {
    workpaperRef: `${prefix}-${String(meta.refIndex).padStart(2, '0')}`,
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

function evaluateTieOutLine(
  accountCode: string,
  group: GroupedAccount,
  tbMap: ReadonlyMap<string, TrialBalanceAccount>,
  meta: { refIndex: number; materialityCents: number },
): TickAndTieLine {
  const tb = tbMap.get(accountCode);
  if (tb === undefined) return missingTbLine(accountCode, group, meta);
  const subTotal = sumCents(group.amounts);
  const prefix = CATEGORY_PREFIX.get(group.category) ?? 'WP-TT';
  const variance = subTotal - tb.balanceCents;
  return {
    workpaperRef: `${prefix}-${String(meta.refIndex).padStart(2, '0')}`,
    accountCode,
    accountName: tb.accountName,
    category: group.category,
    subScheduleTotalCents: subTotal,
    trialBalanceCents: tb.balanceCents,
    varianceCents: variance,
    isMaterial: Math.abs(variance) > meta.materialityCents,
    badge: variance === 0 ? 'TIED' : 'VARIANCE',
  };
}

function buildTbMap(trialBalance: readonly TrialBalanceAccount[]): Map<string, TrialBalanceAccount> {
  const tbMap = new Map<string, TrialBalanceAccount>();
  for (const acc of trialBalance) {
    const code = assertSafeId(acc.accountCode, 'accountCode');
    tbMap.set(code, {
      accountCode: code,
      accountName: assertNonEmptyText(acc.accountName, 'accountName', MAX_ACCOUNT_NAME_LEN),
      balanceCents: assertCents(acc.balanceCents, 'balanceCents'),
    });
  }
  return tbMap;
}

function summarizeLines(
  lines: readonly TickAndTieLine[],
): Pick<TickAndTieSummary, 'tiedCount' | 'varianceCount' | 'missingTbCount' | 'materialVarianceCount'> {
  return {
    tiedCount: lines.filter((l) => l.badge === 'TIED').length,
    varianceCount: lines.filter((l) => l.badge === 'VARIANCE').length,
    missingTbCount: lines.filter((l) => l.badge === 'MISSING_TB_ACCOUNT').length,
    materialVarianceCount: lines.filter((l) => l.badge !== 'TIED' && l.isMaterial).length,
  };
}

/** Deterministically tick-and-tie sub-schedule totals against Trial Balance control accounts. */
export function reconcileTickAndTie(
  subRows: readonly SubScheduleRow[],
  trialBalance: readonly TrialBalanceAccount[],
  materialityCents = 0,
): TickAndTieSummary {
  const safeMat = assertNonNegativeCents(materialityCents, 'materialityCents');
  assertUniqueTrialBalanceAccounts(trialBalance);
  assertTrialBalanceBalanced(trialBalance);
  const tbMap = buildTbMap(trialBalance);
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
    ...summarizeLines(lines),
    unmappedTbAccounts: detectUnmappedTbAccounts(trialBalance, new Set(grouped.keys())),
  };
}
