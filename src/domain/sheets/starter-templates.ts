/**
 * Built-in CPA starter templates for Custom Workpaper Sheets (zero external deps).
 */
import type { ColumnStyle, PrintSettings, SheetCell, TieBinding } from './types.ts';

/** Built-in CPA starter template definition. */
export interface StarterTemplate {
  readonly templateId: string;
  readonly title: string;
  readonly description: string;
  readonly category: 'asset' | 'liability' | 'cash' | 'general';
  readonly cells: Readonly<Record<string, SheetCell>>;
  readonly columns: Readonly<Record<string, ColumnStyle>>;
  readonly tieBindings: readonly TieBinding[];
  readonly print: Partial<PrintSettings>;
  readonly leadSheetCode: string;
  readonly leadSheetNumeric: string;
}

const HDR = (text: string, align: 'left' | 'right' = 'left'): SheetCell => ({
  input: text,
  kind: 'text',
  bold: true,
  align,
  borderBottom: 'single',
});

const TXT = (text: string, bold = false): SheetCell => ({
  input: text,
  kind: 'text',
  ...(bold ? { bold: true } : {}),
});

const CUR = (formula: string, bold = false, borderBottom?: 'single' | 'double'): SheetCell => ({
  input: formula,
  kind: 'formula',
  format: 'currency',
  decimals: 2,
  align: 'right',
  ...(bold ? { bold: true } : {}),
  ...(borderBottom !== undefined ? { borderBottom } : {}),
});

const TIE = (formula: string): SheetCell => ({
  input: formula,
  kind: 'formula',
  bold: true,
  align: 'center',
});

interface RollforwardConfig {
  readonly templateId: string;
  readonly title: string;
  readonly description: string;
  readonly category: 'asset' | 'liability';
  readonly accountCode: string;
  readonly totalCol: string;
  readonly sumCols: readonly string[];
  readonly rowFormula: (r: number) => string;
  readonly extraCells: Readonly<Record<string, SheetCell>>;
  readonly leadSheetCode?: string;
}

function buildRollforwardTemplate(cfg: RollforwardConfig): StarterTemplate {
  const col = cfg.totalCol;
  const cells: Record<string, SheetCell> = { ...cfg.extraCells };
  for (let r = 3; r <= 6; r++) cells[col + String(r)] = CUR(cfg.rowFormula(r));
  for (const sc of cfg.sumCols) cells[sc + '8'] = CUR('=SUM(' + sc + '3:' + sc + '6)', true, 'double');
  cells['A8'] = TXT('Total ' + cfg.title, true);
  cells['A10'] = TXT('Trial Balance (' + cfg.accountCode + ')', true);
  cells[col + '10'] = CUR('=TB("' + cfg.accountCode + '")');
  cells['A11'] = TXT('Variance (Schedule - TB)', true);
  cells[col + '11'] = CUR('=ROUND(' + col + '8-' + col + '10,2)', true);
  cells['A12'] = TXT('Tick-and-Tie Status', true);
  cells[col + '12'] = TIE('=TIE(' + col + '8,"' + cfg.accountCode + '")');
  return {
    templateId: cfg.templateId,
    title: cfg.title,
    description: cfg.description,
    category: cfg.category,
    cells,
    columns: { A: { widthPx: 220 }, B: { widthPx: 130 }, [col]: { widthPx: 140, format: 'currency' } },
    tieBindings: [{ cell: col + '8', accountCode: cfg.accountCode, category: 'GENERAL' }],
    print: { orientation: 'landscape', headerLines: [cfg.title] },
    leadSheetCode: cfg.leadSheetCode ?? (cfg.category === 'asset' ? 'D' : 'AA'),
    leadSheetNumeric: cfg.leadSheetCode ?? (cfg.category === 'asset' ? 'D' : 'AA'),
  };
}

function buildPrepaidsTemplate(): StarterTemplate {
  return buildRollforwardTemplate({
    templateId: 'prepaids',
    title: 'Prepaid Expenses Amortization',
    description: 'Rollforward schedule for prepaid insurance, software, and retainers with live TB 1410 tie-out.',
    category: 'asset',
    accountCode: '1410',
    totalCol: 'G',
    sumCols: ['D', 'E', 'F', 'G'],
    rowFormula: (r) => '=D' + String(r) + '+E' + String(r) + '-F' + String(r),
    extraCells: {
      A1: TXT('Prepaid Expenses Amortization Schedule', true),
      A2: HDR('Vendor'), B2: HDR('Policy / Ref'), C2: HDR('Orig Amount', 'right'),
      D2: HDR('Beg Balance', 'right'), E2: HDR('Additions', 'right'),
      F2: HDR('Amortization', 'right'), G2: HDR('Ending Balance', 'right'),
      A3: TXT('General Liability Insurance'), B3: TXT('POL-1001'),
    },
  });
}

function buildAccrualsTemplate(): StarterTemplate {
  return buildRollforwardTemplate({
    templateId: 'accruals',
    title: 'Accrued Liabilities',
    description: 'Period-end accrual rollforward with prior reversals, current provisions, and live TB 2100 tie-out.',
    category: 'liability',
    accountCode: '2100',
    leadSheetCode: 'BB',
    totalCol: 'F',
    sumCols: ['C', 'D', 'E', 'F'],
    rowFormula: (r) => '=C' + String(r) + '-D' + String(r) + '+E' + String(r),
    extraCells: {
      A1: TXT('Accrued Liabilities Schedule', true),
      A2: HDR('Vendor / Item'), B2: HDR('Basis'), C2: HDR('Prior Accrual', 'right'),
      D2: HDR('Reversals', 'right'), E2: HDR('Current Accrual', 'right'), F2: HDR('Ending Balance', 'right'),
      A3: TXT('Accrued Payroll & Bonus'), B3: TXT('Payroll Register'),
    },
  });
}

function appendTbTieBlock(
  cells: Record<string, SheetCell>,
  col: string,
  totalRow: number,
  acct: string,
): void {
  const tbRow = totalRow + 2;
  const varRow = totalRow + 3;
  const tieRow = totalRow + 4;
  cells['A' + String(tbRow)] = TXT('Trial Balance (' + acct + ')', true);
  cells[col + String(tbRow)] = CUR('=TB("' + acct + '")');
  cells['A' + String(varRow)] = TXT('Variance (Schedule - TB)', true);
  cells[col + String(varRow)] = CUR('=ROUND(' + col + String(totalRow) + '-' + col + String(tbRow) + ',2)', true);
  cells['A' + String(tieRow)] = TXT('Tick-and-Tie Status', true);
  cells[col + String(tieRow)] = TIE('=TIE(' + col + String(totalRow) + ',"' + acct + '")');
}

function buildDebtInterestTemplate(): StarterTemplate {
  const cells: Record<string, SheetCell> = {
    A1: TXT('Debt & Interest Schedule', true),
    A2: HDR('Lender / Facility'), B2: HDR('Rate', 'right'), C2: HDR('Beg Principal', 'right'),
    D2: HDR('Draws', 'right'), E2: HDR('Principal Paid', 'right'),
    F2: HDR('End Principal', 'right'), G2: HDR('Est. Annual Interest', 'right'),
    A3: TXT('Term Loan A'), A7: TXT('Total Debt & Interest', true),
  };
  for (let r = 3; r <= 5; r++) {
    cells['F' + String(r)] = CUR('=C' + String(r) + '+D' + String(r) + '-E' + String(r));
    cells['G' + String(r)] = CUR('=ROUND(C' + String(r) + '*B' + String(r) + ',2)');
  }
  for (const col of ['C', 'F', 'G']) cells[col + '7'] = CUR('=SUM(' + col + '3:' + col + '5)', true, 'double');
  appendTbTieBlock(cells, 'F', 7, '2500');
  return {
    templateId: 'debt-interest',
    title: 'Debt & Interest Schedule',
    description: 'Debt rollforward and interest reasonableness test tied live to TB 2500.',
    category: 'liability',
    cells,
    columns: { A: { widthPx: 200 }, B: { widthPx: 90, format: 'percent' }, F: { widthPx: 140, format: 'currency' } },
    tieBindings: [{ cell: 'F7', accountCode: '2500', category: 'GENERAL' }],
    print: { orientation: 'landscape', headerLines: ['Debt & Interest Schedule'] },
    leadSheetCode: 'CC',
    leadSheetNumeric: 'CC',
  };
}

function buildFixedAssetTemplate(): StarterTemplate {
  const cells: Record<string, SheetCell> = {
    A1: TXT('Fixed Asset Rollforward Tie-Out', true),
    A2: HDR('Asset Class'), B2: HDR('Beg Cost', 'right'), C2: HDR('Additions', 'right'),
    D2: HDR('Disposals', 'right'), E2: HDR('End Cost', 'right'),
    F2: HDR('Beg Accum Depr', 'right'), G2: HDR('Depr Expense', 'right'),
    H2: HDR('End Accum Depr', 'right'), I2: HDR('Net Book Value', 'right'),
    A3: TXT('Machinery & Equipment'), A4: TXT('Vehicles'), A5: TXT('Buildings & Improvements'),
    A7: TXT('Total Fixed Assets', true),
  };
  for (let r = 3; r <= 5; r++) {
    cells['E' + String(r)] = CUR('=B' + String(r) + '+C' + String(r) + '-D' + String(r));
    cells['H' + String(r)] = CUR('=F' + String(r) + '+G' + String(r));
    cells['I' + String(r)] = CUR('=E' + String(r) + '-H' + String(r));
  }
  for (const col of ['B', 'E', 'H', 'I']) cells[col + '7'] = CUR('=SUM(' + col + '3:' + col + '5)', true, 'double');
  appendTbTieBlock(cells, 'E', 7, '1600');
  return {
    templateId: 'fixed-asset-rollforward',
    title: 'Fixed Asset Rollforward Tie-Out',
    description: 'Cost, accumulated depreciation, and net book value rollforward tied to TB 1600.',
    category: 'asset',
    cells,
    columns: { A: { widthPx: 210 }, E: { widthPx: 130, format: 'currency' }, I: { widthPx: 130, format: 'currency' } },
    tieBindings: [{ cell: 'E7', accountCode: '1600', category: 'GENERAL' }],
    print: { orientation: 'landscape', headerLines: ['Fixed Asset Rollforward Tie-Out'] },
    leadSheetCode: 'E',
    leadSheetNumeric: 'E',
  };
}

function buildCashReconTemplate(): StarterTemplate {
  const cells: Record<string, SheetCell> = {
    A1: TXT('Cash Reconciliation', true),
    A2: HDR('Reconciling Item'), B2: HDR('Amount', 'right'), C2: HDR('Reference'),
    A3: TXT('Balance per Bank Statement'), C3: TXT('Bank Statement PDF'),
    A4: TXT('Add: Deposits in Transit'), C4: TXT('Cutoff Testing'),
    A5: TXT('Less: Outstanding Checks'), C5: TXT('Check Register'),
    A6: TXT('Adjusted Bank Balance', true), B6: CUR('=B3+B4-B5', true, 'double'),
    A8: TXT('Balance per Trial Balance (1010)', true), B8: CUR('=TB("1010")'),
    A9: TXT('Unreconciled Variance', true), B9: CUR('=ROUND(B6-B8,2)', true),
    A10: TXT('Tick-and-Tie Status', true), B10: TIE('=TIE(B6,"1010")'),
  };
  return {
    templateId: 'cash-recon',
    title: 'Cash Reconciliation',
    description: 'Bank-to-book cash reconciliation tying adjusted bank balance directly to TB 1010.',
    category: 'cash',
    cells,
    columns: { A: { widthPx: 260 }, B: { widthPx: 150, format: 'currency' }, C: { widthPx: 180 } },
    tieBindings: [{ cell: 'B6', accountCode: '1010', category: 'BANK_REC' }],
    print: { orientation: 'portrait', headerLines: ['Cash Reconciliation'] },
    leadSheetCode: 'A',
    leadSheetNumeric: 'A',
  };
}

function buildBlankTemplate(): StarterTemplate {
  return {
    templateId: 'blank',
    title: 'Blank Workpaper',
    description: 'Clean general-purpose workpaper grid ready for custom formulas and live TB links.',
    category: 'general',
    cells: {},
    columns: {},
    tieBindings: [],
    print: { orientation: 'portrait', headerLines: [] },
    leadSheetCode: 'A',
    leadSheetNumeric: 'A',
  };
}

const STARTER_TEMPLATE_MAP: ReadonlyMap<string, StarterTemplate> = new Map(
  [
    buildPrepaidsTemplate(),
    buildAccrualsTemplate(),
    buildDebtInterestTemplate(),
    buildFixedAssetTemplate(),
    buildCashReconTemplate(),
    buildBlankTemplate(),
  ].map((tpl) => [tpl.templateId, tpl]),
);

/** List all 6 built-in CPA starter templates. */
export function listStarterTemplates(): readonly StarterTemplate[] {
  return [...STARTER_TEMPLATE_MAP.values()];
}

/** Look up a built-in CPA starter template by templateId (Map lookup, FM-026 safe). */
export function getStarterTemplate(templateId: string): StarterTemplate | undefined {
  const normalized = templateId.trim().toLowerCase();
  if (normalized === '') return undefined;
  return STARTER_TEMPLATE_MAP.get(normalized);
}
