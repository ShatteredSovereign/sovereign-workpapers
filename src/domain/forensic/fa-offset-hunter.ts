/**
 * Hunt imported GL for botched disposal / capitalization offsets and draft balanced AJEs.
 */
import { formatCents } from '../../core/index.ts';
import { classifyAccount, isExpenseLike } from './account-class.ts';
import { draftProposedAje } from './aje-draft.ts';
import { findingId, makeFinding } from './findings.ts';
import { glAbsCents } from './gl-math.ts';
import type { ForensicFinding, ForensicGlLine, ForensicScanInput, ProposedForensicAje } from './types.ts';

const CAPITAL_NEEDLES: readonly string[] = [
  'equipment', 'computer', 'laptop', 'vehicle', 'truck', 'furniture', 'machine', 'hvac', 'roof', 'improvement',
];

function linesForTxn(gl: readonly ForensicGlLine[], txnId: string): ForensicGlLine[] {
  return gl.filter((l) => l.txnId === txnId);
}

function looksCapital(line: ForensicGlLine): boolean {
  const text = (line.memo + ' ' + line.vendor + ' ' + line.accountName).toLowerCase();
  return CAPITAL_NEEDLES.some((n) => text.includes(n));
}

function disposalFinding(line: ForensicGlLine, peers: readonly ForensicGlLine[], n: number): ForensicFinding {
  return makeFinding({
    findingId: findingId('FAO', n),
    family: 'FIXED_ASSET',
    badge: 'CPA_EXCEPTION',
    title: 'Disposal proceeds credited to Fixed Assets',
    detail: 'Txn ' + line.txnId + ' credited FA ' + formatCents(line.creditCents) + ' with cash debit; cost/accum-dep disposal not recorded.',
    amountCents: line.creditCents,
    accountCode: line.accountCode,
    accountName: line.accountName,
    supportingLineIds: peers.map((p) => p.lineId),
    auditNotes: ['GL offset hunter: cash proceeds posted directly against Fixed Assets'],
  });
}

function disposalAje(input: ForensicScanInput, line: ForensicGlLine, peers: readonly ForensicGlLine[]): ProposedForensicAje {
  return draftProposedAje({
    detector: 'FA_DISPOSAL_PROCEEDS',
    workpaperRef: 'WP-FA-01',
    entryDate: input.config.asOfDate,
    description: 'Reclass botched FA disposal proceeds for txn ' + line.txnId,
    pairs: [{
      debitCode: line.accountCode,
      debitName: line.accountName,
      creditCode: '7900',
      creditName: 'Gain on Disposal of Assets',
      amountCents: line.creditCents,
      memo: 'Restore FA cost; recognize proceeds as gain pending cost/accum-dep support (' + line.lineId + ')',
    }],
    supportingLineIds: peers.map((p) => p.lineId),
    auditNotes: ['Proposed only; CPA must confirm original cost and accum dep before posting'],
  });
}

function huntDisposalProceeds(input: ForensicScanInput): { findings: ForensicFinding[]; ajes: ProposedForensicAje[] } {
  const findings: ForensicFinding[] = [];
  const ajes: ProposedForensicAje[] = [];
  const seen = new Set<string>();
  for (const line of input.gl) {
    if (classifyAccount(line.accountCode, line.accountName) !== 'fixed_asset_cost' || line.creditCents <= 0) continue;
    if (seen.has(line.txnId)) continue;
    const peers = linesForTxn(input.gl, line.txnId);
    const cash = peers.find((p) => classifyAccount(p.accountCode, p.accountName) === 'cash' && p.debitCents > 0);
    if (cash === undefined) continue;
    seen.add(line.txnId);
    findings.push(disposalFinding(line, peers, findings.length + 1));
    ajes.push(disposalAje(input, line, peers));
  }
  return { findings, ajes };
}

function shouldFlagCapital(input: ForensicScanInput, line: ForensicGlLine): boolean {
  const kind = classifyAccount(line.accountCode, line.accountName);
  if (!isExpenseLike(kind) && kind !== 'repairs') return false;
  if (line.debitCents < input.config.deMinimisCapitalizationCents) return false;
  if (kind === 'repairs') return looksCapital(line) || line.debitCents >= input.config.deMinimisCapitalizationHighCents;
  return looksCapital(line);
}

function capitalFinding(line: ForensicGlLine, n: number): ForensicFinding {
  return makeFinding({
    findingId: findingId('FAC', n),
    family: 'FIXED_ASSET',
    badge: 'CPA_EXCEPTION',
    title: 'Possible capitalizable cost expensed',
    detail: line.accountName + ' debit ' + formatCents(line.debitCents) + ' on ' + line.date + ' exceeds de minimis.',
    amountCents: line.debitCents,
    accountCode: line.accountCode,
    accountName: line.accountName,
    supportingLineIds: [line.lineId],
    auditNotes: ['GL offset hunter: asset purchase posted to repairs/supplies/expense'],
  });
}

function capitalAje(input: ForensicScanInput, line: ForensicGlLine): ProposedForensicAje {
  return draftProposedAje({
    detector: 'FA_EXPENSED_CAPITAL',
    workpaperRef: 'WP-FA-01',
    entryDate: input.config.asOfDate,
    description: 'Capitalize cost previously expensed on ' + line.lineId,
    pairs: [{
      debitCode: '1500',
      debitName: 'Fixed Assets',
      creditCode: line.accountCode,
      creditName: line.accountName,
      amountCents: line.debitCents,
      memo: 'Reclass capitalizable cost from ' + line.accountCode + ' (' + line.lineId + ')',
    }],
    supportingLineIds: [line.lineId],
    auditNotes: ['Proposed capitalization; CPA sign-off required'],
  });
}

function huntExpensedCapital(input: ForensicScanInput): { findings: ForensicFinding[]; ajes: ProposedForensicAje[] } {
  const findings: ForensicFinding[] = [];
  const ajes: ProposedForensicAje[] = [];
  for (const line of input.gl) {
    if (!shouldFlagCapital(input, line)) continue;
    findings.push(capitalFinding(line, findings.length + 1));
    ajes.push(capitalAje(input, line));
  }
  return { findings, ajes };
}

function isMiscKind(kind: string): boolean {
  return kind === 'misc_income' || kind === 'misc_expense';
}

function looksLikeDisposalMemo(line: ForensicGlLine): boolean {
  const text = (line.memo + ' ' + line.vendor).toLowerCase();
  return ['sale', 'sold', 'dispos', 'trade'].some((n) => text.includes(n));
}

function huntBuriedGainLoss(input: ForensicScanInput): ForensicFinding[] {
  const findings: ForensicFinding[] = [];
  for (const line of input.gl) {
    if (!isMiscKind(classifyAccount(line.accountCode, line.accountName))) continue;
    if (!looksLikeDisposalMemo(line)) continue;
    findings.push(makeFinding({
      findingId: findingId('FAG', findings.length + 1),
      family: 'FIXED_ASSET',
      badge: 'PBC_INQUIRY',
      title: 'Gain/loss possibly buried in miscellaneous',
      detail: line.accountName + ' ' + formatCents(glAbsCents(line)) + ' memo suggests asset sale/disposal.',
      amountCents: glAbsCents(line),
      accountCode: line.accountCode,
      accountName: line.accountName,
      supportingLineIds: [line.lineId],
      auditNotes: ['Ask client for disposal worksheet and original cost'],
    }));
  }
  return findings;
}

/** Hunt GL offsets for FA mismatches and draft proposed reclassifying AJEs. */
export function huntFixedAssetOffsets(input: ForensicScanInput): {
  readonly findings: readonly ForensicFinding[];
  readonly proposedAjes: readonly ProposedForensicAje[];
} {
  const disposal = huntDisposalProceeds(input);
  const capital = huntExpensedCapital(input);
  return {
    findings: [...disposal.findings, ...capital.findings, ...huntBuriedGainLoss(input)],
    proposedAjes: [...disposal.ajes, ...capital.ajes],
  };
}
