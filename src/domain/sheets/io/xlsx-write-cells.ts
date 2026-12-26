/**
 * Cell-level XML emission for .xlsx export: formulas + cached values, inline-string text (FM-016),
 * Sovereign-function value substitution with lineage comments, and review tickmark comments.
 */
import { SOVEREIGN_FUNCTIONS } from '../formula/evaluator.ts';
import { listFormulaFunctions } from './formula-shift.ts';
import { escapeAttr, type StyleTable } from './xlsx-write-styles.ts';
import type { CachedValue, CustomSheet, EvaluatedWorkbook, SheetCell } from '../types.ts';

/** Export options for Sovereign-only functions. */
export interface XlsxExportOptions {
  readonly keepSovereignFormulas?: boolean;
}

/** A cell comment to emit (Sovereign lineage and/or review tickmarks). */
export interface ExportComment {
  readonly ref: string;
  readonly text: string;
}

/** Mutable export state for one worksheet. */
export interface WorksheetExportState {
  readonly styles: StyleTable;
  readonly comments: ExportComment[];
  sovereignValueCells: number;
}

/** Inputs shared by every cell emission of one export. */
export interface CellEmitContext {
  readonly sheet: CustomSheet;
  readonly evaluated: EvaluatedWorkbook;
  readonly opts: XlsxExportOptions;
  readonly state: WorksheetExportState;
}

const TIER_LABELS: ReadonlyMap<string, string> = new Map([['preparer', '[P]'], ['reviewer', '[R]'], ['partner', '[Ptnr]']]);
const SOVEREIGN_NAMES: ReadonlySet<string> = new Set(SOVEREIGN_FUNCTIONS.keys());
const NUMERIC_RE = /^-?\d+(?:\.\d+)?$/;

function isInvalidXmlCode(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return false;
  if (cp < 0x20) return true;
  return cp >= 0xfffe;
}

/** Strip characters illegal in XML 1.0 and escape the rest. */
export function xmlText(raw: string): string {
  let out = '';
  for (const ch of raw) {
    if (!isInvalidXmlCode(ch.codePointAt(0) ?? 0)) out += ch;
  }
  return escapeAttr(out);
}

/** True when a formula calls any live Sovereign function (TB, TB_NAME, WIP, OG, TIE). */
export function usesSovereignFunction(formula: string): boolean {
  return listFormulaFunctions(formula).some((name) => SOVEREIGN_NAMES.has(name));
}

function tickmarkSuffix(sheet: CustomSheet, key: string): string {
  const ticks = new Map(Object.entries(sheet.review.tickmarks)).get(key) ?? [];
  return ticks.map((t) => TIER_LABELS.get(t.tier) ?? '').filter((s) => s !== '').join(' ');
}

function styleAttr(style: number): string {
  return style === 0 ? '' : ' s="' + String(style) + '"';
}

function inlineString(ref: string, style: number, text: string): string {
  return '<c r="' + ref + '"' + styleAttr(style) + ' t="inlineStr"><is><t xml:space="preserve">' + xmlText(text) + '</t></is></c>';
}

function cachedXml(cached: CachedValue): { typeAttr: string; value: string } {
  if (cached.t === 'n' && NUMERIC_RE.test(cached.v)) return { typeAttr: '', value: '<v>' + cached.v + '</v>' };
  if (cached.t === 'b') return { typeAttr: ' t="b"', value: '<v>' + (cached.v === 'TRUE' ? '1' : '0') + '</v>' };
  if (cached.t === 'e') return { typeAttr: ' t="e"', value: '<v>' + xmlText(cached.v) + '</v>' };
  return { typeAttr: ' t="str"', value: '<v>' + xmlText(cached.v) + '</v>' };
}

function formulaXml(ref: string, style: number, formula: string, cached: CachedValue | undefined): string {
  const c = cached === undefined ? { typeAttr: '', value: '' } : cachedXml(cached);
  return '<c r="' + ref + '"' + styleAttr(style) + c.typeAttr + '><f>' + xmlText(formula.replace(/^=/, '')) + '</f>' + c.value + '</c>';
}

function valueOnlyXml(ref: string, style: number, cached: CachedValue | undefined): string {
  if (cached === undefined) return '<c r="' + ref + '"' + styleAttr(style) + '/>';
  if (cached.t === 's') return inlineString(ref, style, cached.v);
  const c = cachedXml(cached);
  return '<c r="' + ref + '"' + styleAttr(style) + c.typeAttr + '>' + c.value + '</c>';
}

function literalXml(ref: string, style: number, cell: SheetCell): string {
  if (cell.kind === 'number' && NUMERIC_RE.test(cell.input.trim())) {
    return '<c r="' + ref + '"' + styleAttr(style) + '><v>' + cell.input.trim() + '</v></c>';
  }
  if (cell.kind === 'boolean') {
    return '<c r="' + ref + '"' + styleAttr(style) + ' t="b"><v>' + (cell.input.toUpperCase() === 'TRUE' ? '1' : '0') + '</v></c>';
  }
  return inlineString(ref, style, cell.input);
}

function pushTickComment(state: WorksheetExportState, key: string, ticks: string): void {
  if (ticks !== '') state.comments.push({ ref: key, text: ticks });
}

interface FormulaEmit {
  readonly key: string;
  readonly style: number;
  readonly cell: SheetCell;
  readonly ticks: string;
}

function emitFormulaCell(ctx: CellEmitContext, f: FormulaEmit): string {
  const cached = new Map(Object.entries(ctx.evaluated.cachedResults)).get(f.key);
  const asValue = usesSovereignFunction(f.cell.input) && ctx.opts.keepSovereignFormulas !== true;
  if (!asValue) {
    pushTickComment(ctx.state, f.key, f.ticks);
    return formulaXml(f.key, f.style, f.cell.input, cached);
  }
  ctx.state.sovereignValueCells += 1;
  const suffix = f.ticks === '' ? '' : '\n' + f.ticks;
  ctx.state.comments.push({ ref: f.key, text: 'Sovereign formula: ' + f.cell.input + suffix });
  return valueOnlyXml(f.key, f.style, cached);
}

function styleForCell(sheet: CustomSheet, key: string, cell: SheetCell, styles: StyleTable): number {
  const colLetters = /^[A-Z]+/.exec(key)?.[0] ?? '';
  return styles.styleFor(cell, new Map(Object.entries(sheet.columns)).get(colLetters)?.format);
}

function emitLiteralCell(ctx: CellEmitContext, key: string, cell: SheetCell, ticks: string): string {
  pushTickComment(ctx.state, key, ticks);
  const style = styleForCell(ctx.sheet, key, cell, ctx.state.styles);
  if (cell.kind === 'blank' || cell.input === '') return style === 0 ? '' : '<c r="' + key + '"' + styleAttr(style) + '/>';
  return literalXml(key, style, cell);
}

/** Emit one <c> element for a cell key. */
export function emitCell(ctx: CellEmitContext, key: string): string {
  const cell = new Map(Object.entries(ctx.sheet.cells)).get(key);
  const ticks = tickmarkSuffix(ctx.sheet, key);
  if (cell === undefined) {
    pushTickComment(ctx.state, key, ticks);
    return ticks === '' ? '' : '<c r="' + key + '"/>';
  }
  if (cell.kind !== 'formula') return emitLiteralCell(ctx, key, cell, ticks);
  const style = styleForCell(ctx.sheet, key, cell, ctx.state.styles);
  return emitFormulaCell(ctx, { key, style, cell, ticks });
}
