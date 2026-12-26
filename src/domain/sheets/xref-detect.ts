/**
 * BROKEN_XREF detection for missing sheets, cells, and Trial Balance accounts.
 */
import { fail } from '../../core/index.ts';
import { parseFormula } from './formula/parser.ts';
import type { Ast } from './formula/parser-atoms.ts';
import { evaluateWorkbook } from './formula/graph.ts';
import { buildSheetDataContext } from './formula/sovereign-tb.ts';
import type { CustomSheet, EvaluatedWorkbook } from './types.ts';

/** A cross-reference that no longer resolves to a live sheet, cell, or TB account. */
export interface BrokenXref {
  readonly wpRef: string;
  readonly cell: string;
  readonly reason: string;
}

interface SheetMaps {
  readonly byRef: ReadonlyMap<string, CustomSheet>;
  readonly byTitle: ReadonlyMap<string, CustomSheet>;
}

interface XrefScan {
  readonly sheet: CustomSheet;
  readonly cell: string;
  readonly maps: SheetMaps;
  readonly tbCodes: ReadonlySet<string>;
  readonly out: BrokenXref[];
}

function sheetIndexMaps(sheets: readonly CustomSheet[]): SheetMaps {
  return {
    byRef: new Map(sheets.map((s) => [s.wpRef, s])),
    byTitle: new Map(sheets.map((s) => [s.title, s])),
  };
}

function resolveSheet(name: string | undefined, current: CustomSheet, maps: SheetMaps): CustomSheet | undefined {
  if (name === undefined) return current;
  return maps.byRef.get(name) ?? maps.byTitle.get(name);
}

function pushBroken(out: BrokenXref[], wpRef: string, cell: string, reason: string): void {
  out.push({ wpRef, cell, reason });
}

function checkBinding(
  sheet: CustomSheet,
  evalRes: EvaluatedWorkbook,
  tbCodes: ReadonlySet<string>,
  out: BrokenXref[],
): void {
  for (const b of sheet.tieBindings) {
    if (sheet.cells[b.cell] === undefined) pushBroken(out, sheet.wpRef, b.cell, 'missing cell');
    else if (evalRes.values.get(b.cell)?.k !== 'num') pushBroken(out, sheet.wpRef, b.cell, 'non-numeric cell');
    if (!tbCodes.has(b.accountCode)) pushBroken(out, sheet.wpRef, b.cell, 'missing TB account ' + b.accountCode);
  }
}

function tbArgIndex(name: string): number | null {
  if (name === 'TIE') return 1;
  if (name === 'TB' || name === 'TB_NAME') return 0;
  return null;
}

function checkCallRefs(ast: Extract<Ast, { t: 'call' }>, scan: XrefScan): void {
  const idx = tbArgIndex(ast.name);
  const arg = idx === null ? undefined : ast.args[idx];
  if (arg?.t === 'str' && !scan.tbCodes.has(arg.v)) {
    pushBroken(scan.out, scan.sheet.wpRef, scan.cell, 'missing TB account ' + arg.v);
  }
  for (const child of ast.args) checkAstRefs(child, scan);
}

function checkRefAst(ast: Extract<Ast, { t: 'ref' | 'range' }>, scan: XrefScan): void {
  const sheetName = ast.t === 'ref' ? ast.ref.sheet : ast.sheet;
  if (resolveSheet(sheetName, scan.sheet, scan.maps) === undefined) {
    pushBroken(scan.out, scan.sheet.wpRef, scan.cell, 'missing sheet');
  }
}

function checkAstRefs(ast: Ast, scan: XrefScan): void {
  if (ast.t === 'ref' || ast.t === 'range') {
    checkRefAst(ast, scan);
    return;
  }
  if (ast.t === 'unary') checkAstRefs(ast.x, scan);
  if (ast.t === 'bin') {
    checkAstRefs(ast.l, scan);
    checkAstRefs(ast.r, scan);
  }
  if (ast.t === 'call') checkCallRefs(ast, scan);
}

function scanSheetFormulas(sheet: CustomSheet, maps: SheetMaps, tbCodes: ReadonlySet<string>, out: BrokenXref[]): void {
  for (const [cell, body] of Object.entries(sheet.cells)) {
    if (body.kind !== 'formula') continue;
    checkAstRefs(parseFormula(body.input), { sheet, cell, maps, tbCodes, out });
  }
}

/** Detect BROKEN_XREF conditions across a client's custom sheets. */
export function detectBrokenXrefs(
  sheets: readonly CustomSheet[],
  tbCodes: ReadonlySet<string>,
  dataCtx: ReturnType<typeof buildSheetDataContext>,
): readonly BrokenXref[] {
  const maps = sheetIndexMaps(sheets);
  const out: BrokenXref[] = [];
  for (const sheet of sheets) {
    const evalRes = evaluateWorkbook(sheets, sheet.wpRef, dataCtx);
    checkBinding(sheet, evalRes, tbCodes, out);
    scanSheetFormulas(sheet, maps, tbCodes, out);
  }
  return out;
}

/** Fail closed when any BROKEN_XREF is present. */
export function assertNoBrokenXrefs(xrefs: readonly BrokenXref[]): void {
  if (xrefs.length > 0) fail('BROKEN_XREF', xrefs[0]?.reason ?? 'Broken cross-reference');
}
