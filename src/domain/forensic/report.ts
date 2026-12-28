/**
 * Human-readable CPA Exception and PBC report. Money is formatted from integer cents.
 */
import { formatCents } from '../../core/index.ts';
import { maskSensitiveDeep } from '../pii-mask.ts';
import { formatBpsAsPercent } from './percent.ts';
import type { ForensicScanResult } from './types.ts';

function line(text: string): string {
  return String(maskSensitiveDeep(text));
}

function sectionFindings(result: ForensicScanResult): string[] {
  const rows = ['CPA EXCEPTIONS AND FINDINGS', '---------------------------'];
  if (result.findings.length === 0) {
    rows.push('None.');
    return rows;
  }
  for (const f of result.findings) {
    rows.push(
      line(
        f.findingId +
          ' [' +
          f.badge +
          '] ' +
          f.family +
          ' ' +
          f.title +
          ' | ' +
          f.accountCode +
          ' ' +
          f.accountName +
          ' | ' +
          formatCents(f.amountCents),
      ),
    );
    rows.push(line('  ' + f.detail));
    for (const note of f.auditNotes) rows.push(line('  note: ' + note));
  }
  return rows;
}

function sectionPbc(result: ForensicScanResult): string[] {
  const rows = ['', 'CLIENT QUESTIONS (PBC)', '----------------------'];
  if (result.pbcQuestions.length === 0) {
    rows.push('None.');
    return rows;
  }
  for (const q of result.pbcQuestions) {
    rows.push(
      line(
        q.questionId +
          ' | ' +
          q.accountCode +
          ' ' +
          q.accountName +
          ' | ' +
          (q.date === '' ? 'n/a' : q.date) +
          ' | ' +
          q.vendorOrMemo +
          ' | ' +
          formatCents(q.amountCents) +
          ' | YoY ' +
          formatCents(q.yoyDeltaCents),
      ),
    );
    rows.push(line('  ' + q.prompt));
  }
  return rows;
}

function sectionAjes(result: ForensicScanResult): string[] {
  const rows = ['', 'PROPOSED AJEs (NOT POSTED)', '--------------------------'];
  if (result.proposedAjes.length === 0) {
    rows.push('None.');
    return rows;
  }
  for (const aje of result.proposedAjes) {
    rows.push(
      line(
        aje.ajeId +
          ' [' +
          aje.status +
          '] ' +
          aje.workpaperRef +
          ' Dr ' +
          formatCents(aje.totalDebitCents) +
          ' = Cr ' +
          formatCents(aje.totalCreditCents),
      ),
    );
    rows.push(line('  ' + aje.description));
  }
  return rows;
}

function sectionYoy(result: ForensicScanResult): string[] {
  const flagged = result.yoyLines.filter((l) => l.flag !== 'NONE');
  const rows = ['', 'YOY ANALYTICAL FLAGS', '--------------------'];
  if (flagged.length === 0) {
    rows.push('None.');
    return rows;
  }
  for (const l of flagged) {
    const pct = l.deltaBps === null ? 'n/a' : formatBpsAsPercent(l.deltaBps);
    rows.push(line(l.accountCode + ' ' + l.accountName + ' ' + l.flag + ' ' + formatCents(l.deltaCents) + ' ' + pct));
  }
  return rows;
}

/** Render a human-readable CPA Exception and PBC report. */
export function renderForensicReport(result: Omit<ForensicScanResult, 'reportText'>): string {
  const header = [
    'SOVEREIGN WORKPAPERS FORENSIC GL CLEANUP',
    'As of ' + result.asOfDate + ' | ERP ' + result.sourceErp,
    'Rounding tolerance ' + formatCents(result.config.roundingToleranceCents),
    '',
  ];
  return [...header, ...sectionFindings(result as ForensicScanResult), ...sectionYoy(result as ForensicScanResult), ...sectionPbc(result as ForensicScanResult), ...sectionAjes(result as ForensicScanResult), ''].join('\n');
}
