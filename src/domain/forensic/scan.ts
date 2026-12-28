/**
 * Deterministic forensic scan orchestrator: GL cleanup, YoY/PBC, and proposed AJEs.
 */
import { assertTrialBalanceBalanced } from '../trial-balance.ts';
import { huntFixedAssetOffsets } from './fa-offset-hunter.ts';
import { hasFixedAssetAccounts, reconcileFixedAssetRollforward } from './fa-rollforward.ts';
import { buildEscalationCandidates } from './escalation.ts';
import { runLoanAbnormalDetectors } from './loan-detectors.ts';
import { pbcFromFindings } from './pbc-schedule.ts';
import { detectRetainedEarningsBreak } from './re-rollforward.ts';
import { renderForensicReport } from './report.ts';
import type { ForensicScanInput, ForensicScanResult } from './types.ts';
import { runYoyAnalytics } from './yoy-analytics.ts';

/** Run the full deterministic forensic scan. Auto-drafted AJEs remain `proposed`. */
export function runForensicScan(input: ForensicScanInput): ForensicScanResult {
  assertTrialBalanceBalanced(input.currentTb);
  if (input.priorTb.length > 0) assertTrialBalanceBalanced(input.priorTb);
  const fa = hasFixedAssetAccounts(input) ? reconcileFixedAssetRollforward(input) : null;
  const offsets = huntFixedAssetOffsets(input);
  const re = detectRetainedEarningsBreak(input);
  const yoy = runYoyAnalytics(input);
  const loans = runLoanAbnormalDetectors(input);
  const findings = [
    ...(fa?.findings ?? []),
    ...offsets.findings,
    ...re.findings,
    ...yoy.findings,
    ...loans.findings,
  ];
  const pbcQuestions = pbcFromFindings(findings, [...yoy.pbcQuestions, ...loans.pbcQuestions]);
  const proposedAjes = [...offsets.proposedAjes, ...re.proposedAjes];
  const draft = {
    schema: 'sovereign.workpapers.forensic.v1' as const,
    asOfDate: input.config.asOfDate,
    sourceErp: input.sourceErp,
    config: input.config,
    findings,
    pbcQuestions,
    proposedAjes,
    yoyLines: yoy.yoyLines,
    faRollforward: fa?.result ?? null,
    reRollforward: re.result,
    escalationCandidates: buildEscalationCandidates(findings),
  };
  return { ...draft, reportText: renderForensicReport(draft) };
}
