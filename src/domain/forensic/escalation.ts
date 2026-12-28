/**
 * Optional sovereign-model-router escalation hooks. Deterministic scan never requires AI.
 * Payloads are PII-redacted: zero SSNs, EINs, or bank numbers.
 */
import { assertNoUnmaskedPii, maskSensitiveDeep } from '../pii-mask.ts';
import type { EscalationCandidate, ForensicFinding } from './types.ts';

function redactFinding(finding: ForensicFinding): string {
  const raw =
    finding.findingId +
    ' ' +
    finding.badge +
    ' ' +
    finding.title +
    ' acct ' +
    finding.accountCode +
    ' ' +
    finding.accountName +
    ' amtCents=' +
    String(finding.amountCents) +
    ' ' +
    finding.detail;
  return String(maskSensitiveDeep(raw));
}

/** Build PII-redacted escalation candidates for CPA_EXCEPTION findings. */
export function buildEscalationCandidates(findings: readonly ForensicFinding[]): EscalationCandidate[] {
  const exceptions = findings.filter((f) => f.badge === 'CPA_EXCEPTION');
  const candidates: EscalationCandidate[] = [];
  let n = 1;
  for (const finding of exceptions) {
    const candidate: EscalationCandidate = {
      candidateId: 'ESC-' + String(n).padStart(3, '0'),
      reason: finding.family + ':' + finding.title,
      redactedPrompt:
        'CPA forensic exception (deterministic). Review and suggest inquiry language only. ' + redactFinding(finding),
      findingIds: [finding.findingId],
    };
    assertNoUnmaskedPii(candidate);
    candidates.push(candidate);
    n += 1;
  }
  return candidates;
}
