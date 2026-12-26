/**
 * Cross-sheet workbook evaluator with cycle detection (#CYCLE!) and DoS caps (#LIMIT!).
 */
import { SHEET_LIMITS } from '../limits.ts';
import type {
  CellError,
  CellValue,
  CustomSheet,
  EvaluatedWorkbook,
  ResolvedTie,
} from '../types.ts';
import { kahnTopoSort, makeNodeId, type CompiledCell } from './dag.ts';
import type { EvalEnv, SheetDataContext } from './eval-types.ts';
import { evaluateAst } from './evaluator.ts';
import { cellValueToCached, compileWorkbook, evalLiteralCell, extractTargetSheet } from './graph-helpers.ts';
import type { Ast } from './parser.ts';
import { formatCellKey } from './refs.ts';

export { cellValueToCached };

interface RecalcState {
  steps: number;
  rangeCells: number;
  readonly deadlineMs: number;
  incomplete: boolean;
  readonly titleMap: ReadonlyMap<string, string>;
  readonly allValues: Map<string, CellValue>;
  readonly dataCtx: SheetDataContext;
  readonly ties: ResolvedTie[];
}

function expandRangeValues(
  ast: Extract<Ast, { t: 'range' }>,
  curWpRef: string,
  st: RecalcState,
): readonly CellValue[] | CellError {
  const wp = ast.sheet !== undefined ? st.titleMap.get(ast.sheet) : curWpRef;
  if (wp === undefined) return '#REF!';
  const r1 = Math.min(ast.a.row, ast.b.row);
  const r2 = Math.max(ast.a.row, ast.b.row);
  const c1 = Math.min(ast.a.col, ast.b.col);
  const c2 = Math.max(ast.a.col, ast.b.col);
  const count = (r2 - r1 + 1) * (c2 - c1 + 1);
  if (st.rangeCells + count > SHEET_LIMITS.MAX_RANGE_CELLS_PER_RECALC) return '#LIMIT!';
  st.rangeCells += count;
  const out: CellValue[] = [];
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) out.push(st.allValues.get(makeNodeId(wp, formatCellKey(r, c))) ?? { k: 'blank' });
  }
  return out;
}

function buildEvalEnv(node: CompiledCell, st: RecalcState): EvalEnv {
  const env: EvalEnv = {
    currentWpRef: node.wpRef,
    currentSheetTitle: node.sheetTitle,
    currentCell: node.cellKey,
    dataCtx: st.dataCtx,
    resolveRef: (sheet, row, col) => {
      const wp = sheet !== undefined ? st.titleMap.get(sheet) : node.wpRef;
      if (wp === undefined) return { k: 'err', code: '#REF!' };
      return st.allValues.get(makeNodeId(wp, formatCellKey(row, col))) ?? { k: 'blank' };
    },
    expandRange: (ast) => expandRangeValues(ast, node.wpRef, st),
    recordTie: (t) => st.ties.push(t),
    evalAst: (sub) => {
      st.steps += 1;
      if (st.steps > SHEET_LIMITS.MAX_EVAL_STEPS || performance.now() > st.deadlineMs) {
        st.incomplete = true;
        return { k: 'err', code: '#LIMIT!' };
      }
      return evaluateAst(sub, env);
    },
  };
  return env;
}

/** Deterministically evaluate a client's workbook and return target sheet results. */
export function evaluateWorkbook(
  sheets: readonly CustomSheet[],
  targetWpRef: string,
  dataCtx: SheetDataContext,
  timeBudgetMs = SHEET_LIMITS.RECALC_TIME_BUDGET_MS,
): EvaluatedWorkbook {
  const titleMap = new Map<string, string>(sheets.map((s) => [s.title, s.wpRef]));
  const st: RecalcState = {
    steps: 0,
    rangeCells: 0,
    deadlineMs: performance.now() + timeBudgetMs,
    incomplete: false,
    titleMap,
    allValues: new Map(),
    dataCtx,
    ties: [],
  };
  const nodes = compileWorkbook(sheets, titleMap);
  const { order, cyclic } = kahnTopoSort(nodes);
  for (const id of cyclic) st.allValues.set(id, { k: 'err', code: '#CYCLE!' });
  for (const id of order) {
    const node = nodes.get(id);
    if (node === undefined) continue;
    if (st.incomplete) { st.allValues.set(id, { k: 'err', code: '#LIMIT!' }); continue; }
    st.allValues.set(id, node.ast === null ? evalLiteralCell(node.cell) : buildEvalEnv(node, st).evalAst(node.ast));
  }
  const { values, cachedResults } = extractTargetSheet(targetWpRef, st.allValues);
  return { targetWpRef, values, cachedResults, ties: st.ties, incomplete: st.incomplete, evalSteps: st.steps };
}
