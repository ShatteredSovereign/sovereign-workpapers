/**
 * Human sign-off gate: proposed AJEs export only after explicit CPA approval.
 */
import { fail } from '../../core/index.ts';
import type { SovereignAccountingAje } from '../wip.ts';
import { assertAjeBalanced } from './aje-draft.ts';
import type { ApprovedAjeExport, ProposedForensicAje } from './types.ts';

/** Mark selected proposed AJEs as CPA-approved. Unknown ids fail closed. */
export function approveForensicAjes(
  ajes: readonly ProposedForensicAje[],
  approvedIds: readonly string[],
  cpaSeat: string,
): ProposedForensicAje[] {
  if (cpaSeat.trim().length === 0) fail('SIGNOFF_BLOCKED', 'CPA seat is required to approve AJEs');
  if (approvedIds.length === 0) fail('SIGNOFF_BLOCKED', 'At least one AJE id is required for approval');
  const wanted = new Set(approvedIds);
  const known = new Set(ajes.map((a) => a.ajeId));
  for (const id of wanted) {
    if (!known.has(id)) fail('NOT_FOUND', 'Unknown proposed AJE id ' + id);
  }
  return ajes.map((aje) => (wanted.has(aje.ajeId) ? { ...aje, status: 'approved' as const } : aje));
}

function toAccountingAje(aje: ProposedForensicAje): SovereignAccountingAje {
  if (aje.status !== 'approved') fail('SIGNOFF_BLOCKED', 'AJE ' + aje.ajeId + ' is not CPA-approved');
  const totals = assertAjeBalanced(aje.lines);
  return {
    schema: 'sovereign.accounting.aje.v1',
    idempotencyKey: aje.ajeId,
    entryDate: aje.entryDate,
    workpaperRef: aje.workpaperRef,
    description: aje.description,
    lines: aje.lines,
    totalDebitCents: totals.debit,
    totalCreditCents: totals.credit,
  };
}

/** Export only CPA-approved AJEs as sovereign-accounting payloads. Proposed entries are refused. */
export function exportApprovedAjes(
  ajes: readonly ProposedForensicAje[],
  approvedBySeat: string,
): ApprovedAjeExport {
  if (approvedBySeat.trim().length === 0) fail('SIGNOFF_BLOCKED', 'CPA seat is required to export AJEs');
  const approved = ajes.filter((a) => a.status === 'approved');
  if (approved.length === 0) fail('SIGNOFF_BLOCKED', 'No CPA-approved AJEs to export');
  return {
    schema: 'sovereign.workpapers.forensic-aje-export.v1',
    approvedBySeat,
    entries: approved.map(toAccountingAje),
  };
}
