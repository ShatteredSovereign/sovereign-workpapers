/**
 * Server-rendered Trial Balance rows and Spec E lead-sheet sections for the
 * Tick-and-Tie dashboard tab.
 */
import { formatCents } from '../core/index.ts';
import {
  assembleLeadSheets,
  getClientBooks,
  type LeadSheetBinder,
  type TrialBalanceAccount,
  type WorkpapersStore,
} from '../domain/index.ts';
import { escapeHtml } from './brand.ts';

const EMPTY_TB_ROW = '<tr><td colspan="3" class="muted">Import a client Trial Balance to populate lead schedules.</td></tr>';
const EMPTY_LEAD_ROW = '<tr><td colspan="3" class="muted">Lead sheets appear after a mapped Trial Balance is loaded.</td></tr>';

function tbRowHtml(account: TrialBalanceAccount): string {
  return (
    '<tr><td>' + escapeHtml(account.accountCode) + '</td><td>' + escapeHtml(account.accountName) +
    '</td><td class="num">' + escapeHtml(formatCents(account.balanceCents)) + '</td></tr>'
  );
}

function leadSheetRowHtml(section: LeadSheetBinder['sections'][number]): string {
  return (
    '<tr><td>' + escapeHtml(section.section.alpha) + '</td><td>' + escapeHtml(section.section.title) +
    '</td><td class="num">' + escapeHtml(formatCents(section.totalCents)) + '</td></tr>'
  );
}

function assembledLeadSheets(accounts: readonly TrialBalanceAccount[]): {
  readonly binder?: LeadSheetBinder;
  readonly error?: string;
} {
  if (accounts.length === 0) return {};
  try {
    return { binder: assembleLeadSheets(accounts) };
  } catch (err: unknown) {
    // intentional-fallback: dashboard still renders TB rows when lead-sheet assembly fails closed.
    return { error: err instanceof Error ? err.message : 'Lead sheet assembly failed' };
  }
}

/** Trial Balance rows for the first authorized client, or the empty-state placeholder. */
export function renderTrialBalanceRows(store: WorkpapersStore, clientId: string | undefined): string {
  if (clientId === undefined) return EMPTY_TB_ROW;
  const accounts = getClientBooks(store, clientId)?.trialBalance ?? [];
  if (accounts.length === 0) return EMPTY_TB_ROW;
  return accounts.map(tbRowHtml).join('');
}

/** Spec E lead-sheet totals for the first authorized client, or the empty-state placeholder. */
export function renderLeadSheetRows(store: WorkpapersStore, clientId: string | undefined): string {
  if (clientId === undefined) return EMPTY_LEAD_ROW;
  const accounts = getClientBooks(store, clientId)?.trialBalance ?? [];
  const assembled = assembledLeadSheets(accounts);
  if (assembled.error !== undefined) {
    return '<tr><td colspan="3" class="muted">' + escapeHtml(assembled.error) + '</td></tr>';
  }
  if (assembled.binder === undefined) return EMPTY_LEAD_ROW;
  const rows = assembled.binder.sections.filter((section) => section.accounts.length > 0).map(leadSheetRowHtml);
  return rows.length === 0 ? EMPTY_LEAD_ROW : rows.join('');
}
