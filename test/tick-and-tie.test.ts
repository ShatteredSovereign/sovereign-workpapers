import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ingestSubScheduleCsv,
  ingestSubScheduleJson,
  ingestSubSchedulePdfText,
  reconcileTickAndTie,
} from '../src/index.ts';

describe('ERP-Agnostic Tick-and-Tie Reconciliation Engine', () => {
  it('ingests CSV, JSON, and PDF-text tables and reconciles TIED / VARIANCE / MISSING_TB_ACCOUNT', () => {
    const csv = [
      'accountCode,description,amount,category',
      '1250,Job 101 Underbillings,10000.00,WIP',
      '2250,Job 102 Overbillings,8333.33,WIP',
      '9999,Unmapped Suspense,500.00,GENERAL',
    ].join('\n');
    const fromCsv = ingestSubScheduleCsv(csv, 'Foundation');
    assert.equal(fromCsv.rows.length, 3);

    const fromJson = ingestSubScheduleJson(
      JSON.stringify([{ accountCode: '4100', description: 'Well #1 Net Revenue', amountCents: 8_107_500, category: 'OIL_GAS' }]),
      'BOLO',
    );
    const fromPdf = ingestSubSchedulePdfText(
      'Account | Description | Amount | Category\n1010 | Operating Checking | 25000.00 | BANK_REC',
      'QuickBooks',
    );

    const summary = reconcileTickAndTie(
      [...fromCsv.rows, ...fromJson.rows, ...fromPdf.rows],
      [
        { accountCode: '1010', accountName: 'Operating Checking', balanceCents: 25_000_00 },
        { accountCode: '1250', accountName: 'WIP Underbillings', balanceCents: 10_000_00 },
        { accountCode: '2250', accountName: 'WIP Overbillings', balanceCents: 8_300_00 },
        { accountCode: '4100', accountName: 'Oil & Gas Revenue', balanceCents: 8_107_500 },
        { accountCode: '3000', accountName: 'Equity', balanceCents: -12_437_500 },
      ],
      5_000, // $50 materiality
    );

    assert.equal(summary.tiedCount, 3);
    assert.equal(summary.varianceCount, 1);
    assert.equal(summary.missingTbCount, 1);
    assert.equal(summary.materialVarianceCount, 1); // 9999 ($500) > $50; 2250 ($33.33) <= $50
    const wipLine = summary.lines.find((l) => l.accountCode === '1250')!;
    assert.equal(wipLine.badge, 'TIED');
    assert.equal(wipLine.workpaperRef, 'WP-WIP-01');
    const ogLine = summary.lines.find((l) => l.accountCode === '4100')!;
    assert.equal(ogLine.workpaperRef, 'WP-OG-01');
    const missingLine = summary.lines.find((l) => l.accountCode === '9999')!;
    assert.equal(missingLine.badge, 'MISSING_TB_ACCOUNT');
    assert.equal(missingLine.workpaperRef, 'WP-TT-01');
  });
});
