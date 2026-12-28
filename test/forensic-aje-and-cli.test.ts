import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  approveForensicAjes,
  assertAjeBalanced,
  draftProposedAje,
  exportApprovedAjes,
  parseForensicBundle,
  runForensicScan,
} from '../src/index.ts';
import { runCli } from '../src/cli/main.ts';

describe('Forensic AJE sign-off gate and CLI', () => {
  it('drafts balanced proposed AJEs and refuses export until CPA approval', () => {
    const proposed = draftProposedAje({
      detector: 'TEST',
      workpaperRef: 'WP-FA-01',
      entryDate: '2026-12-31',
      description: 'Test reclass',
      pairs: [{
        debitCode: '1500', debitName: 'Equipment', creditCode: '6200', creditName: 'Repairs',
        amountCents: 250_000, memo: 'capitalize',
      }],
      supportingLineIds: ['L1'],
      auditNotes: ['proposed'],
    });
    assert.equal(proposed.status, 'proposed');
    assert.equal(proposed.totalDebitCents, proposed.totalCreditCents);
    assert.throws(() => exportApprovedAjes([proposed], 'cpa-1'));
    const approved = approveForensicAjes([proposed], [proposed.ajeId], 'cpa-1');
    const exported = exportApprovedAjes(approved, 'cpa-1');
    assert.equal(exported.entries[0]?.schema, 'sovereign.accounting.aje.v1');
    assert.equal(exported.entries[0]?.totalDebitCents, exported.entries[0]?.totalCreditCents);
    assert.throws(() => assertAjeBalanced([
      { accountCode: '1500', accountName: 'FA', debitCents: 100, creditCents: 0, memo: 'x' },
      { accountCode: '6200', accountName: 'Rep', debitCents: 0, creditCents: 90, memo: 'x' },
    ]));
    assert.throws(() => approveForensicAjes([proposed], ['missing'], 'cpa-1'));
  });

  it('redacts PII from escalation candidates and never requires an AI provider', () => {
    const result = runForensicScan(parseForensicBundle({
      asOfDate: '2026-12-31',
      currentTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 5_000_00 },
        { accountCode: '3000', accountName: 'Members Equity', balanceCents: -5_000_00 },
      ],
      retainedEarnings: {
        priorEndingRetainedEarningsCents: 10_000_00,
        priorNetIncomeCents: 0,
        distributionsCents: 0,
        currentBeginningRetainedEarningsCents: 9_000_00,
      },
      gl: [
        {
          lineId: 'PII1', txnId: 'PII', date: '2025-12-15', accountCode: '3200',
          accountName: 'Retained Earnings', debitCents: 100_00, creditCents: 0,
          memo: 'SSN 123-45-6789 EIN 12-3456789 routing 021000021', vendor: '',
        },
      ],
    }));
    assert.ok(result.escalationCandidates.length > 0);
    const blob = JSON.stringify(result.escalationCandidates);
    assert.equal(blob.includes('123-45-6789'), false);
    assert.equal(blob.includes('12-3456789'), false);
    assert.equal(result.schema, 'sovereign.workpapers.forensic.v1');
  });

  it('runs forensic-scan, forensic-report, and forensic-export-aje from the CLI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swp-forensic-'));
    try {
      const bundlePath = join(dir, 'bundle.json');
      const reportPath = join(dir, 'scan.json');
      const textPath = join(dir, 'report.txt');
      const ajePath = join(dir, 'aje.json');
      writeFileSync(bundlePath, JSON.stringify({
        asOfDate: '2026-12-31',
        currentTb: [
          { accountCode: '1000', accountName: 'Cash', balanceCents: 20_000_00 },
          { accountCode: '3000', accountName: 'Members Equity', balanceCents: -20_000_00 },
        ],
        gl: [
          { lineId: 'R1', txnId: 'R1', date: '2026-05-01', accountCode: '6200', accountName: 'Repairs & Maintenance', debitCents: 6_000_00, creditCents: 0, memo: 'roof improvement', vendor: 'Roofer' },
          { lineId: 'R2', txnId: 'R1', date: '2026-05-01', accountCode: '1000', accountName: 'Cash', debitCents: 0, creditCents: 6_000_00, memo: 'roof improvement', vendor: 'Roofer' },
        ],
      }));
      const scan = await runCli(['forensic-scan', '--input', bundlePath, '--out', reportPath]);
      assert.equal(scan.exitCode, 0);
      const parsed = JSON.parse(scan.stdout) as { proposedAjes: { ajeId: string; status: string }[]; reportText: string };
      assert.ok(parsed.proposedAjes.length >= 1);
      assert.equal(parsed.proposedAjes[0]?.status, 'proposed');
      const text = await runCli(['forensic-report', '--input', bundlePath, '--out', textPath]);
      assert.equal(text.exitCode, 0);
      assert.match(text.stdout, /SOVEREIGN WORKPAPERS FORENSIC GL CLEANUP/);
      assert.match(readFileSync(textPath, 'utf8'), /PROPOSED AJEs/);
      const blocked = await runCli(['forensic-export-aje', '--input', reportPath]);
      assert.equal(blocked.exitCode, 1);
      const exported = await runCli([
        'forensic-export-aje', '--input', reportPath, '--approved-ids', parsed.proposedAjes[0]?.ajeId ?? '',
        '--cpa-seat', 'partner-1', '--out', ajePath,
      ]);
      assert.equal(exported.exitCode, 0);
      const payload = JSON.parse(readFileSync(ajePath, 'utf8')) as { entries: { schema: string; totalDebitCents: number; totalCreditCents: number }[] };
      assert.equal(payload.entries[0]?.schema, 'sovereign.accounting.aje.v1');
      assert.equal(payload.entries[0]?.totalDebitCents, payload.entries[0]?.totalCreditCents);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
