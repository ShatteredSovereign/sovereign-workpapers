import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ingestPdfScheduleText } from '../src/domain/pdf-schedule.ts';
import type { TrialBalanceAccount } from '../src/domain/tick-types.ts';

const cash: TrialBalanceAccount = { accountCode: '1000', accountName: 'Cash', balanceCents: 123456 };
const petty: TrialBalanceAccount = { accountCode: '1010', accountName: 'Petty cash', balanceCents: 5000 };
const equity: TrialBalanceAccount = { accountCode: '3000', accountName: 'Equity', balanceCents: -123456 };

describe('PDF schedule ingest', () => {
  it('reads pipe tables and bank-statement ending balances', () => {
    const table = ingestPdfScheduleText('1000 | Cash | 1,234.56\nAccount | Name | Amount', [cash, equity]);
    assert.equal(table.rows.length, 1);
    assert.equal(table.rows[0]?.accountCode, '1000');
    assert.equal(table.rows[0]?.amountCents, 123456);

    const statement = ingestPdfScheduleText('First National Bank\nEnding Balance $1,234.56', [cash, equity]);
    assert.equal(statement.rows.length, 1);
    assert.equal(statement.rows[0]?.accountCode, '1000');
    assert.equal(statement.rows[0]?.amountCents, 123456);
    assert.equal(statement.rows[0]?.description, 'Bank statement ending balance');

    const closing = ingestPdfScheduleText('Closing balance: 10.00', [
      { accountCode: 'CASH', accountName: 'Cash label', balanceCents: 1000 },
      cash,
    ]);
    assert.equal(closing.rows[0]?.amountCents, 1000);
  });

  it('fails closed when a statement cannot be tied to one cash account', () => {
    assert.throws(
      () => ingestPdfScheduleText('No amounts here', [cash]),
      /No schedule rows found in this PDF/,
    );
    assert.throws(
      () => ingestPdfScheduleText('Ending Balance 10.00', [cash, petty]),
      /single cash account/,
    );
    assert.throws(
      () => ingestPdfScheduleText('Ending Balance 10.00', [equity]),
      /single cash account/,
    );
  });
});
