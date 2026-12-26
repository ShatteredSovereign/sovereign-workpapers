import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FP_SCALE,
  buildSheetDataContext,
  centsToFixed8,
  colIndexToLetters,
  evaluateWorkbook,
  exportSheetToDelimited,
  fixed8ToCents,
  fixed8ToDecimalString,
  importDelimitedToCells,
  lettersToColIndex,
  matchWildcard,
  parseDecimalToFixed8,
  parseFormula,
  parseLocalCellRef,
  powFixed8,
  roundFixed8,
  tokenizeFormula,
  validateDoiDeck,
  type ClientBooks,
  type CustomSheet,
  type SheetCell,
} from '../src/index.ts';

function makeSheet(wpRef: string, title: string, cells: Record<string, SheetCell>): CustomSheet {
  const now = '2026-12-26T20:00:00.000Z';
  return {
    schemaVersion: '1.0',
    kind: 'sovereign.workpapers.custom-sheet',
    wpRef,
    clientId: 'acme',
    title,
    periodEnd: '2026-12-31',
    revision: 1,
    grid: { rowCount: 60, colCount: 16, frozenRows: 1, frozenCols: 0 },
    cells,
    columns: {},
    rows: {},
    review: { tickmarks: {}, notes: [], signOffs: {}, lockedAfterPartnerSignOff: true },
    tieBindings: [],
    ajeMappings: [],
    print: {
      orientation: 'portrait',
      paper: 'letter',
      fitToWidth: true,
      showFormulas: false,
      showTickmarks: true,
      showNotes: true,
      headerLines: [],
    },
    provenance: { createdBySeatId: 's1', createdAtUtc: now, updatedBySeatId: 's1', updatedAtUtc: now },
  };
}

test('fixed-point math: exact 0.1+0.2, Excel half-away ROUND, money decorators, and bounds', () => {
  const a = parseDecimalToFixed8('0.1')!;
  const b = parseDecimalToFixed8('0.2')!;
  assert.equal(fixed8ToDecimalString(a + b), '0.3');
  assert.equal(fixed8ToDecimalString(parseDecimalToFixed8('$1,234.56')!), '1234.56');
  assert.equal(fixed8ToDecimalString(parseDecimalToFixed8('(45.10)')!), '-45.1');
  assert.equal(fixed8ToDecimalString(parseDecimalToFixed8('12.5%')!), '0.125');
  assert.equal(fixed8ToDecimalString(parseDecimalToFixed8('1.000000006')!), '1.00000001');
  assert.equal(fixed8ToDecimalString(parseDecimalToFixed8('0.999999999')!), '1');
  assert.equal(parseDecimalToFixed8('not-a-num'), null);
  assert.equal(fixed8ToDecimalString(roundFixed8(parseDecimalToFixed8('2.345')!, 2)!), '2.35');
  assert.equal(fixed8ToDecimalString(roundFixed8(parseDecimalToFixed8('-2.345')!, 2)!), '-2.35');
  assert.equal(roundFixed8(FP_SCALE, 9), null);
  assert.equal(fixed8ToCents(parseDecimalToFixed8('12.345')!), 1235);
  assert.equal(centsToFixed8(1235), 1_235_000_000n);
  assert.equal(fixed8ToDecimalString(powFixed8(2n * FP_SCALE, 3n * FP_SCALE)!), '8');
  assert.equal(fixed8ToDecimalString(powFixed8(2n * FP_SCALE, -1n * FP_SCALE)!), '0.5');
  assert.equal(powFixed8(2n * FP_SCALE, 150_000_000n), null);
  assert.equal(powFixed8(0n, -1n * FP_SCALE), null);
  assert.equal(fixed8ToDecimalString(parseDecimalToFixed8('12.3')!, 2), '12.30');
});

test('cell refs, tokenizer, parser precedence, and wildcard matching', () => {
  assert.equal(colIndexToLetters(1), 'A');
  assert.equal(colIndexToLetters(27), 'AA');
  assert.equal(colIndexToLetters(200), 'GR');
  assert.equal(lettersToColIndex('GR'), 200);
  assert.equal(lettersToColIndex('GS'), -1);
  assert.equal(lettersToColIndex('1A'), -1);
  const ref = parseLocalCellRef('$C$12', 'Prepaids');
  assert.deepEqual(ref, { sheet: 'Prepaids', row: 12, col: 3, absRow: true, absCol: true });
  assert.equal(parseLocalCellRef('ZZ9999'), null);

  const tok = tokenizeFormula("='Oil & Gas'!C12 + Prepaids!B2 * 10%");
  assert.equal(tok.ok, true);
  assert.equal(parseFormula('=1+2*3').t, 'bin');
  assert.equal(parseFormula('=#DIV/0!').t, 'err');
  assert.equal(parseFormula('="unterminated').t, 'err');
  assert.equal(parseFormula('=').t, 'err');

  assert.equal(matchWildcard('Prepaid Insurance', 'prepaid*'), true);
  assert.equal(matchWildcard('Accrued Tax', 'accrued ???'), true);
  assert.equal(matchWildcard('Cash', 'Debt*'), false);
});

test('all v1 built-in functions, lazy IF, cross-sheet refs, and double-run determinism (FM-018)', () => {
  const s1 = makeSheet('WP-CUST-01', 'Prepaids', {
    A1: { input: 'Rent', kind: 'text' },
    B1: { input: '100', kind: 'number' },
    A2: { input: 'Insurance', kind: 'text' },
    B2: { input: '250.5', kind: 'number' },
    A3: { input: 'Rent Bonus', kind: 'text' },
    B3: { input: '50', kind: 'number' },
    C1: { input: '=SUM(B1:B3)', kind: 'formula' },
    C2: { input: '=AVERAGE(B1:B3)', kind: 'formula' },
    C3: { input: '=MIN(B1:B3)', kind: 'formula' },
    C4: { input: '=MAX(B1:B3)', kind: 'formula' },
    C5: { input: '=COUNT(A1:B3)', kind: 'formula' },
    C6: { input: '=ROUND(C2, 2)', kind: 'formula' },
    C7: { input: '=ABS(-42.5)', kind: 'formula' },
    C8: { input: '=IF(C1>300, "HIGH", 1/0)', kind: 'formula' },
    C9: { input: '=AND(C1>100, OR(C3=50, FALSE))', kind: 'formula' },
    C10: { input: '=SUMIF(A1:A3, "rent*", B1:B3)', kind: 'formula' },
    C11: { input: '=COUNTIF(B1:B3, ">=100")', kind: 'formula' },
    C12: { input: '=IFERROR(1/0, 99)', kind: 'formula' },
    C13: { input: '="Total: " & C1', kind: 'formula' },
    C14: { input: '=2^3 + 50%', kind: 'formula' },
  });
  const s2 = makeSheet('WP-CUST-02', 'Summary', {
    A1: { input: '=Prepaids!C1 + 10', kind: 'formula' },
    A2: { input: '=MissingSheet!A1', kind: 'formula' },
  });
  const ctx = buildSheetDataContext(undefined);
  const run1 = evaluateWorkbook([s1, s2], 'WP-CUST-01', ctx);
  const run2 = evaluateWorkbook([s1, s2], 'WP-CUST-01', ctx);
  assert.deepEqual(run1.cachedResults, run2.cachedResults);
  assert.equal(run1.cachedResults['C1']?.v, '400.5');
  assert.equal(run1.cachedResults['C3']?.v, '50');
  assert.equal(run1.cachedResults['C4']?.v, '250.5');
  assert.equal(run1.cachedResults['C5']?.v, '3');
  assert.equal(run1.cachedResults['C6']?.v, '133.5');
  assert.equal(run1.cachedResults['C7']?.v, '42.5');
  assert.equal(run1.cachedResults['C8']?.v, 'HIGH');
  assert.equal(run1.cachedResults['C9']?.v, 'TRUE');
  assert.equal(run1.cachedResults['C10']?.v, '150');
  assert.equal(run1.cachedResults['C11']?.v, '2');
  assert.equal(run1.cachedResults['C12']?.v, '99');
  assert.equal(run1.cachedResults['C13']?.v, 'Total: 400.5');
  assert.equal(run1.cachedResults['C14']?.v, '8.5');

  const sumEval = evaluateWorkbook([s1, s2], 'WP-CUST-02', ctx);
  assert.equal(sumEval.cachedResults['A1']?.v, '410.5');
  assert.equal(sumEval.cachedResults['A2']?.v, '#REF!');
});

test('live Sovereign functions: TB, TB_NAME, WIP, OG, TIE', () => {
  const deck = validateDoiDeck('WELL-7', 'Bayou 7', [
    { ownerId: 'op', ownerName: 'Operator LLC', interestType: 'WI', wiFixed8: 100_000_000, nriFixed8: 80_000_000 },
    { ownerId: 'roy', ownerName: 'Landowner', interestType: 'RI', wiFixed8: 0, nriFixed8: 20_000_000 },
  ]);
  const books: ClientBooks = {
    trialBalance: [
      { accountCode: '1410', accountName: 'Prepaid Expenses', balanceCents: 125_000 },
      { accountCode: '1100', accountName: 'Cash', balanceCents: 500_000 },
    ],
    wipAsOfDate: '2026-12-31',
    wipJobs: [
      {
        jobId: 'JOB-104',
        jobName: 'Bridge Rehab',
        baseContractCents: 100_000_000,
        approvedChangeOrdersCents: 0,
        costsIncurredToDateCents: 40_000_000,
        estimatedCostToCompleteCents: 40_000_000,
        billingsToDateCents: 45_000_000,
      },
    ],
    oilGas: [
      {
        wellId: 'WELL-7',
        deck,
        production: { period: '2026-12', oilBbl: 100, oilPriceCentsPerBbl: 7_000, gasMcf: 0, gasPriceCentsPerMcf: 0 },
        jib: { period: '2026-12', leaseOperatingExpenseCents: 100_000, copasOverheadCents: 25_000, workoverExpenseCents: 0 },
        depletion: {
          propertyId: 'WELL-7',
          grossIncomeFromPropertyCents: 700_000,
          propertyNetTaxableIncomeCents: 500_000,
          taxpayerOverallTaxableIncomeCents: 1_000_000,
          adjustedDepletableBasisCents: 200_000,
          unitsProduced: 100,
          estimatedRecoverableUnits: 1_000,
          idcIncurredCents: 50_000,
        },
      },
    ],
  };
  const sheet = makeSheet('WP-CUST-01', 'Live Ties', {
    A1: { input: '=TB("1410")', kind: 'formula' },
    A2: { input: '=TB_NAME("1410")', kind: 'formula' },
    A3: { input: '=TB("9999")', kind: 'formula' },
    A4: { input: '=TIE(1250, "1410")', kind: 'formula' },
    A5: { input: '=TIE(1200, "1410")', kind: 'formula' },
    A6: { input: '=TIE(100, "9999")', kind: 'formula' },
    B1: { input: '=WIP("total_underbillings")', kind: 'formula' },
    B2: { input: '=WIP("underbillings", "JOB-104")', kind: 'formula' },
    B3: { input: '=WIP("bad_key")', kind: 'formula' },
    B4: { input: '=WIP("underbillings", "NO-JOB")', kind: 'formula' },
    C1: { input: '=OG("total_gross_revenue", "WELL-7")', kind: 'formula' },
    C2: { input: '=OG("total_jib", "WELL-7")', kind: 'formula' },
    C3: { input: '=OG("allowable_depletion", "WELL-7")', kind: 'formula' },
    C4: { input: '=OG("bad_key", "WELL-7")', kind: 'formula' },
    C5: { input: '=OG("total_jib", "NO-WELL")', kind: 'formula' },
  });
  const res = evaluateWorkbook([sheet], 'WP-CUST-01', buildSheetDataContext(books));
  assert.equal(res.cachedResults['A1']?.v, '1250');
  assert.equal(res.cachedResults['A2']?.v, 'Prepaid Expenses');
  assert.equal(res.cachedResults['A3']?.v, '#N/A');
  assert.equal(res.cachedResults['A4']?.v, 'TIED');
  assert.equal(res.cachedResults['A5']?.v, 'VARIANCE');
  assert.equal(res.cachedResults['A6']?.v, 'MISSING_TB_ACCOUNT');
  assert.equal(res.cachedResults['B1']?.v, '50000');
  assert.equal(res.cachedResults['B2']?.v, '50000');
  assert.equal(res.cachedResults['B3']?.v, '#NAME?');
  assert.equal(res.cachedResults['B4']?.v, '#N/A');
  assert.equal(res.cachedResults['C1']?.v, '7000');
  assert.equal(res.cachedResults['C2']?.v, '1250');
  assert.equal(res.cachedResults['C3']?.v, '1050');
  assert.equal(res.cachedResults['C4']?.v, '#NAME?');
  assert.equal(res.cachedResults['C5']?.v, '#N/A');
  assert.equal(res.ties.length, 3);
});

test('CSV import/export round-trip: formulas preserved on import, clean negatives & opt-in formulas on export (D3)', () => {
  const csv = "Item,Amount,Formula,Neutralized\nRent,-125.50,=B2*2,'=cmd()\n";
  const { cells, report } = importDelimitedToCells(csv);
  assert.equal(report.formulaCount, 1);
  assert.equal(cells['B2']?.kind, 'number');
  assert.equal(cells['C2']?.kind, 'formula');
  assert.equal(cells['D2']?.kind, 'text');
  assert.equal(cells['D2']?.input, '=cmd()');

  const sheet = makeSheet('WP-CUST-01', 'CSV Test', cells);
  const evalRes = evaluateWorkbook([sheet], 'WP-CUST-01', buildSheetDataContext(undefined));
  const outValues = exportSheetToDelimited(sheet, evalRes);
  assert.ok(outValues.includes("-125.5,-251,'=cmd()"));

  const outSafeFormulas = exportSheetToDelimited(sheet, evalRes, { formulas: true });
  assert.ok(outSafeFormulas.includes("'=B2*2"));

  const outRawFormulas = exportSheetToDelimited(sheet, evalRes, { formulas: true, unsafeKeepFormulas: true });
  assert.ok(outRawFormulas.includes(",=B2*2,'=cmd()"));
});


test('evaluator, criteria, functions, and limits edge cases (full branch coverage)', () => {
  const s = makeSheet('WP-CUST-01', 'Edge', {
    A1: { input: '10', kind: 'number' },
    A2: { input: '20', kind: 'number' },
    A3: { input: 'TRUE', kind: 'boolean' },
    A4: { input: 'hello', kind: 'text' },
    B1: { input: '=A1=10', kind: 'formula' },
    B2: { input: '=A1<>20', kind: 'formula' },
    B3: { input: '=A1<20', kind: 'formula' },
    B4: { input: '=A1<=10', kind: 'formula' },
    B5: { input: '=A2>10', kind: 'formula' },
    B6: { input: '=A2>=20', kind: 'formula' },
    B7: { input: '=+A1 + A3 - A1', kind: 'formula' },
    B8: { input: '=AVERAGE(A4)', kind: 'formula' },
    B9: { input: '=MIN(A4:A4)', kind: 'formula' },
    B10: { input: '=MAX(A4:A4)', kind: 'formula' },
    B11: { input: '=IF(FALSE, 1)', kind: 'formula' },
    B12: { input: '=IF(FALSE, 1, 2)', kind: 'formula' },
    B13: { input: '=COUNTIF(A1:A2, "<20")', kind: 'formula' },
    B14: { input: '=COUNTIF(A1:A2, "<=10")', kind: 'formula' },
    B15: { input: '=COUNTIF(A1:A2, ">10")', kind: 'formula' },
    B16: { input: '=COUNTIF(A1:A2, "<>10")', kind: 'formula' },
    B17: { input: '=COUNTIF(A1:A2, 10)', kind: 'formula' },
    B18: { input: '=COUNTIF(A3:A3, TRUE)', kind: 'formula' },
    B19: { input: '=COUNTIF(A4:A4, "<>world")', kind: 'formula' },
    B20: { input: '=SUMIF(A1:A2, "=10")', kind: 'formula' },
    B21: { input: '=ABS()', kind: 'formula' },
    B22: { input: '=ROUND(1.23)', kind: 'formula' },
    B23: { input: '=IF(1)', kind: 'formula' },
    B24: { input: '=AND()', kind: 'formula' },
    B25: { input: '=COUNTIF(A1, 1)', kind: 'formula' },
    B26: { input: '=SUMIF(A1, 1)', kind: 'formula' },
    B27: { input: '=IFERROR(1)', kind: 'formula' },
    B28: { input: '=UNKNOWN_FN(1)', kind: 'formula' },
    B29: { input: '=WIP("total_underbillings")', kind: 'formula' },
    B30: { input: '=OG("total_jib", "W1")', kind: 'formula' },
    B31: { input: '=TB_NAME("1100")', kind: 'formula' },
    B32: { input: '=A3 & " " & A1', kind: 'formula' },
    B33: { input: '=A3=TRUE', kind: 'formula' },
    B34: { input: '=A4="HELLO"', kind: 'formula' },
  });
  const res = evaluateWorkbook([s], 'WP-CUST-01', buildSheetDataContext(undefined));
  assert.equal(res.cachedResults['B1']?.v, 'TRUE');
  assert.equal(res.cachedResults['B2']?.v, 'TRUE');
  assert.equal(res.cachedResults['B3']?.v, 'TRUE');
  assert.equal(res.cachedResults['B4']?.v, 'TRUE');
  assert.equal(res.cachedResults['B5']?.v, 'TRUE');
  assert.equal(res.cachedResults['B6']?.v, 'TRUE');
  assert.equal(res.cachedResults['B7']?.v, '1');
  assert.equal(res.cachedResults['B8']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B9']?.v, '0');
  assert.equal(res.cachedResults['B10']?.v, '0');
  assert.equal(res.cachedResults['B11']?.v, 'FALSE');
  assert.equal(res.cachedResults['B12']?.v, '2');
  assert.equal(res.cachedResults['B13']?.v, '1');
  assert.equal(res.cachedResults['B14']?.v, '1');
  assert.equal(res.cachedResults['B15']?.v, '1');
  assert.equal(res.cachedResults['B16']?.v, '1');
  assert.equal(res.cachedResults['B17']?.v, '1');
  assert.equal(res.cachedResults['B18']?.v, '1');
  assert.equal(res.cachedResults['B19']?.v, '1');
  assert.equal(res.cachedResults['B20']?.v, '10');
  assert.equal(res.cachedResults['B21']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B22']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B23']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B24']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B25']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B26']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B27']?.v, '#VALUE!');
  assert.equal(res.cachedResults['B28']?.v, '#NAME?');
  assert.equal(res.cachedResults['B29']?.v, '#NO_DATA!');
  assert.equal(res.cachedResults['B30']?.v, '#NO_DATA!');
  assert.equal(res.cachedResults['B31']?.v, '#NO_TB!');
  assert.equal(res.cachedResults['B32']?.v, 'TRUE 10');
  assert.equal(res.cachedResults['B33']?.v, 'TRUE');
  assert.equal(res.cachedResults['B34']?.v, 'TRUE');

  // Quoted CSV fields with commas, escaped quotes, BOM, and CRLF
  const bomCsv = '\uFEFF"Alpha, ""Beta""",TRUE\r\n"Line 1",FALSE\r\n';
  const imported = importDelimitedToCells(bomCsv);
  assert.equal(imported.cells['A1']?.input, 'Alpha, "Beta"');
  assert.equal(imported.cells['B1']?.kind, 'boolean');
  const exp = exportSheetToDelimited(makeSheet('WP-CUST-01', 'Q', imported.cells), evaluateWorkbook([makeSheet('WP-CUST-01', 'Q', imported.cells)], 'WP-CUST-01', buildSheetDataContext(undefined)));
  assert.ok(exp.includes('"Alpha, ""Beta"""'));
});

test('all WIP and OG sovereign function keys resolve accurately', () => {
  const deck = validateDoiDeck('W2', 'Well 2', [
    { ownerId: 'op', ownerName: 'Op', interestType: 'WI', wiFixed8: 100_000_000, nriFixed8: 100_000_000 },
  ]);
  const books: ClientBooks = {
    wipAsOfDate: '2026-12-31',
    wipJobs: [
      {
        jobId: 'J2',
        jobName: 'Job 2',
        baseContractCents: 10_000_000,
        approvedChangeOrdersCents: 0,
        costsIncurredToDateCents: 5_000_000,
        estimatedCostToCompleteCents: 5_000_000,
        billingsToDateCents: 4_000_000,
      },
    ],
    oilGas: [
      {
        wellId: 'W2',
        deck,
        production: { period: '2026-12', oilBbl: 10, oilPriceCentsPerBbl: 7_000, gasMcf: 0, gasPriceCentsPerMcf: 0 },
        jib: { period: '2026-12', leaseOperatingExpenseCents: 10_000, copasOverheadCents: 5_000, workoverExpenseCents: 0 },
        depletion: {
          propertyId: 'W2',
          grossIncomeFromPropertyCents: 70_000,
          propertyNetTaxableIncomeCents: 50_000,
          taxpayerOverallTaxableIncomeCents: 100_000,
          adjustedDepletableBasisCents: 20_000,
          unitsProduced: 10,
          estimatedRecoverableUnits: 100,
          idcIncurredCents: 5_000,
        },
      },
    ],
  };
  const wipTotals = [
    'total_revised_contract', 'total_costs_incurred', 'total_earned_revenue', 'total_billings',
    'total_underbillings', 'total_overbillings', 'total_loss_provision', 'total_current_year_revenue',
    'total_current_year_gross_profit',
  ];
  const wipJobs = [
    'revised_contract', 'percent_complete', 'earned_revenue', 'underbillings',
    'overbillings', 'loss_provision', 'costs_incurred', 'billings',
  ];
  const ogKeys = [
    'total_gross_revenue', 'total_severance_tax', 'total_net_revenue', 'total_loe',
    'total_copas', 'total_jib', 'cost_depletion', 'allowable_percentage_depletion',
    'allowable_depletion', 'idc_current_deduction',
  ];
  const cells: Record<string, SheetCell> = {};
  wipTotals.forEach((k, i) => { cells['A' + String(i + 1)] = { input: '=WIP("' + k + '")', kind: 'formula' }; });
  wipJobs.forEach((k, i) => { cells['B' + String(i + 1)] = { input: '=WIP("' + k + '","J2")', kind: 'formula' }; });
  ogKeys.forEach((k, i) => { cells['C' + String(i + 1)] = { input: '=OG("' + k + '","W2")', kind: 'formula' }; });
  const res = evaluateWorkbook([makeSheet('WP-CUST-01', 'Keys', cells)], 'WP-CUST-01', buildSheetDataContext(books));
  for (const key of Object.keys(cells)) {
    assert.equal(res.cachedResults[key]?.t, 'n', 'Expected numeric result for ' + key);
  }
});


test('sovereign-fns and functions error-propagation branches', () => {
  const deck = validateDoiDeck('W3', 'Well 3', [
    { ownerId: 'op', ownerName: 'Op', interestType: 'WI', wiFixed8: 100_000_000, nriFixed8: 100_000_000 },
  ]);
  const books: ClientBooks = {
    trialBalance: [{ accountCode: '1100', accountName: 'Cash', balanceCents: 100_000 }],
    oilGas: [{ wellId: 'W3', deck }],
  };
  const s = makeSheet('WP-CUST-01', 'Errs', {
    A1: { input: '=1/0', kind: 'formula' },
    A2: { input: '=SUM(A1:A1)', kind: 'formula' },
    A3: { input: '=AVERAGE(A1:A1)', kind: 'formula' },
    A4: { input: '=MIN(A1:A1)', kind: 'formula' },
    A5: { input: '=MAX(A1:A1)', kind: 'formula' },
    A6: { input: '=COUNT(A1:A1)', kind: 'formula' },
    A7: { input: '=ABS(A1)', kind: 'formula' },
    A8: { input: '=ROUND(A1, 2)', kind: 'formula' },
    A9: { input: '=ROUND(1.23, A1)', kind: 'formula' },
    A10: { input: '=IF(A1, 1, 2)', kind: 'formula' },
    A11: { input: '=AND(A1, TRUE)', kind: 'formula' },
    A12: { input: '=COUNTIF(A1:A1, A1)', kind: 'formula' },
    A13: { input: '=SUMIF(A1:A1, A1)', kind: 'formula' },
    A14: { input: '=TB()', kind: 'formula' },
    A15: { input: '=TB(123)', kind: 'formula' },
    A16: { input: '=WIP()', kind: 'formula' },
    A17: { input: '=OG("total_gross_revenue", "W3")', kind: 'formula' },
    A18: { input: '=OG("total_jib", "W3")', kind: 'formula' },
    A19: { input: '=OG("allowable_depletion", "W3")', kind: 'formula' },
    A20: { input: '=OG("only_one")', kind: 'formula' },
    A21: { input: '=TIE(100)', kind: 'formula' },
    A22: { input: '=TIE(A1, "1100")', kind: 'formula' },
    A23: { input: '=TIE(100, 1100)', kind: 'formula' },
  });
  const res = evaluateWorkbook([s], 'WP-CUST-01', buildSheetDataContext(books));
  assert.equal(res.cachedResults['A2']?.v, '#DIV/0!');
  assert.equal(res.cachedResults['A3']?.v, '#DIV/0!');
  assert.equal(res.cachedResults['A14']?.v, '#VALUE!');
  assert.equal(res.cachedResults['A15']?.v, '#VALUE!');
  assert.equal(res.cachedResults['A16']?.v, '#VALUE!');
  assert.equal(res.cachedResults['A17']?.v, '#NO_DATA!');
  assert.equal(res.cachedResults['A18']?.v, '#NO_DATA!');
  assert.equal(res.cachedResults['A19']?.v, '#NO_DATA!');
  assert.equal(res.cachedResults['A20']?.v, '#VALUE!');
  assert.equal(res.cachedResults['A21']?.v, '#VALUE!');
  assert.equal(res.cachedResults['A22']?.v, '#DIV/0!');
  assert.equal(res.cachedResults['A23']?.v, '#VALUE!');
});
