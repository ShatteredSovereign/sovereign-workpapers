/**
 * Literal evaluation, cached-value serialization, and target-sheet extraction helpers.
 */
import type { CachedValue, CellValue, CustomSheet, SheetCell } from '../types.ts';
import { collectAstDeps, makeNodeId, type CompiledCell } from './dag.ts';
import { fixed8ToDecimalString, parseDecimalToFixed8 } from './fixed-point.ts';
import { parseFormula } from './parser.ts';

/** Evaluate a non-formula cell to a deterministic CellValue. */
export function evalLiteralCell(cell: SheetCell): CellValue {
  if (cell.kind === 'blank' || cell.input === '') return { k: 'blank' };
  if (cell.kind === 'boolean') return { k: 'bool', v: cell.input.trim().toUpperCase() === 'TRUE' };
  if (cell.kind === 'number') {
    const parsed = parseDecimalToFixed8(cell.input);
    return parsed === null ? { k: 'err', code: '#VALUE!' } : { k: 'num', v: parsed };
  }
  return { k: 'str', v: cell.input };
}

/** Convert a CellValue to a JSON-serializable CachedValue (numbers as decimal strings). */
export function cellValueToCached(val: CellValue): CachedValue | null {
  if (val.k === 'blank') return null;
  if (val.k === 'num') return { t: 'n', v: fixed8ToDecimalString(val.v) };
  if (val.k === 'str') return { t: 's', v: val.v };
  if (val.k === 'bool') return { t: 'b', v: val.v ? 'TRUE' : 'FALSE' };
  return { t: 'e', v: val.code };
}

function compileSheetCells(
  sheet: CustomSheet,
  titleMap: ReadonlyMap<string, string>,
  nodes: Map<string, CompiledCell>,
): void {
  for (const [cellKey, cell] of Object.entries(sheet.cells)) {
    const ast = cell.kind === 'formula' ? parseFormula(cell.input) : null;
    const out = new Set<string>();
    if (ast !== null) collectAstDeps(ast, { curWpRef: sheet.wpRef, titleMap, out });
    const nodeId = makeNodeId(sheet.wpRef, cellKey);
    nodes.set(nodeId, { nodeId, wpRef: sheet.wpRef, sheetTitle: sheet.title, cellKey, cell, ast, deps: [...out] });
  }
}

/** Compile all cells across a client's sheets into dependency nodes. */
export function compileWorkbook(
  sheets: readonly CustomSheet[],
  titleMap: ReadonlyMap<string, string>,
): Map<string, CompiledCell> {
  const nodes = new Map<string, CompiledCell>();
  for (const sheet of sheets) compileSheetCells(sheet, titleMap, nodes);
  return nodes;
}

/** Extract evaluated values and cachedResults for a single target sheet. */
export function extractTargetSheet(targetWpRef: string, allValues: ReadonlyMap<string, CellValue>): {
  values: Map<string, CellValue>;
  cachedResults: Record<string, CachedValue>;
} {
  const values = new Map<string, CellValue>();
  const cached: [string, CachedValue][] = [];
  const prefix = targetWpRef + '!';
  for (const [id, val] of allValues) {
    if (!id.startsWith(prefix)) continue;
    const key = id.slice(prefix.length);
    values.set(key, val);
    const cv = cellValueToCached(val);
    if (cv !== null) cached.push([key, cv]);
  }
  return { values, cachedResults: Object.fromEntries(cached) };
}
