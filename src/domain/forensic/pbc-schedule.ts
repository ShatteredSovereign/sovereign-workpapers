/**
 * Merge detector PBC questions into a deterministic Client Questions schedule.
 */
import type { ForensicFinding, PbcQuestion } from './types.ts';

/** Build PBC rows from findings that lack a dedicated question (exceptions without inquiry text). */
export function pbcFromFindings(findings: readonly ForensicFinding[], existing: readonly PbcQuestion[]): PbcQuestion[] {
  const covered = new Set(existing.map((q) => q.accountCode + '|' + String(q.amountCents)));
  const extra: PbcQuestion[] = [];
  let n = 1;
  for (const f of findings) {
    if (f.badge !== 'CPA_EXCEPTION' && f.badge !== 'PBC_INQUIRY') continue;
    const key = f.accountCode + '|' + String(f.amountCents);
    if (covered.has(key)) continue;
    extra.push({
      questionId: 'PBC-EX-' + String(n).padStart(3, '0'),
      accountCode: f.accountCode,
      accountName: f.accountName,
      date: '',
      vendorOrMemo: f.title,
      amountCents: f.amountCents,
      yoyDeltaCents: 0,
      prompt: f.detail + ' Please provide supporting documents and an explanation for the CPA file.',
    });
    covered.add(key);
    n += 1;
  }
  return [...existing, ...extra];
}
