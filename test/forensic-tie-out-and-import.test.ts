import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyExternalVariance,
  classifyInternalVariance,
  importGeneralLedgerText,
  parseForensicBundle,
  resolveForensicConfig,
} from '../src/index.ts';

describe('Forensic two-tier tie-out and GL import', () => {
  it('requires exact $0.00 internally and tags external rounding vs CPA exception', () => {
    assert.equal(classifyInternalVariance(0, 'rollforward').badge, 'TIED');
    assert.equal(classifyInternalVariance(1, 'rollforward').badge, 'CPA_EXCEPTION');
    assert.equal(classifyExternalVariance(0, 100, 'prior return').badge, 'TIED');
    const rounding = classifyExternalVariance(50, 100, 'prior return');
    assert.equal(rounding.badge, 'ROUNDING_VARIANCE');
    assert.match(rounding.auditNote, /ROUNDING_VARIANCE/);
    const over = classifyExternalVariance(150, 100, 'prior return');
    assert.equal(over.badge, 'CPA_EXCEPTION');
    assert.equal(classifyExternalVariance(-100, 100, 'prior return').badge, 'ROUNDING_VARIANCE');
  });

  it('resolves default $1.00 rounding tolerance and rejects inverted de minimis', () => {
    const cfg = resolveForensicConfig('2026-12-31', '2026-01-01');
    assert.equal(cfg.roundingToleranceCents, 100);
    assert.equal(cfg.deMinimisCapitalizationCents, 250_000);
    assert.equal(cfg.deMinimisCapitalizationHighCents, 500_000);
    assert.throws(() => resolveForensicConfig('2026-12-31', '2026-01-01', { deMinimisCapitalizationCents: 600_000 }));
    assert.throws(() => resolveForensicConfig('2026-01-01', '2026-12-31'));
  });

  it('imports GL JSON envelopes, signed amounts, and CSV debit/credit columns', () => {
    const json = importGeneralLedgerText(JSON.stringify({
      gl: [
        { date: '2026-03-01', accountCode: '1500', accountName: 'Equipment', debitCents: 250_000, creditCents: 0, memo: 'Lathe', txnId: 'T1', lineId: 'L1' },
        { date: '2026-03-01', accountCode: '1000', accountName: 'Cash', amount: '-2500.00', memo: 'Lathe', txnId: 'T1', lineId: 'L2' },
      ],
    }));
    assert.equal(json.length, 2);
    assert.equal(json[1]?.creditCents, 250_000);

    const csv = importGeneralLedgerText(
      'date,accountCode,accountName,debit,credit,memo,vendor,txnId\n' +
        '2026-04-02,6100,Repairs,3200.00,0.00,HVAC compressor,Acme HVAC,T9\n',
    );
    assert.equal(csv[0]?.debitCents, 320_000);
    assert.equal(csv[0]?.vendor, 'Acme HVAC');
  });

  it('parses a forensic bundle and overlays config thresholds', () => {
    const input = parseForensicBundle({
      asOfDate: '2026-12-31',
      periodStart: '2026-01-01',
      sourceErp: 'QUICKBOOKS',
      currentTb: [
        { accountCode: '1000', accountName: 'Cash', balanceCents: 10_000 },
        { accountCode: '3000', accountName: 'Equity', balanceCents: -10_000 },
      ],
      config: { roundingToleranceCents: 25 },
    });
    assert.equal(input.sourceErp, 'QUICKBOOKS');
    assert.equal(input.config.roundingToleranceCents, 25);
    assert.equal(input.currentTb.length, 2);
  });
});
