/**
 * Dependency extraction and iterative Kahn topological sort for cross-sheet workbooks.
 */
import { SHEET_LIMITS } from '../limits.ts';
import type { SheetCell } from '../types.ts';
import type { Ast } from './parser.ts';
import { formatCellKey } from './refs.ts';

/** CompiledCell contract definition. */
export interface CompiledCell {
  readonly nodeId: string;
  readonly wpRef: string;
  readonly sheetTitle: string;
  readonly cellKey: string;
  readonly cell: SheetCell;
  readonly ast: Ast | null;
  readonly deps: readonly string[];
}

/** DepCollector contract definition. */
export interface DepCollector {
  readonly curWpRef: string;
  readonly titleMap: ReadonlyMap<string, string>;
  readonly out: Set<string>;
}

/** Build a canonical node ID "<wpRef>!<A1>". */
export function makeNodeId(wpRef: string, cellKey: string): string {
  return wpRef + '!' + cellKey;
}

function collectRangeDeps(ast: Extract<Ast, { t: 'range' }>, col: DepCollector): void {
  const wp = ast.sheet !== undefined ? col.titleMap.get(ast.sheet) : col.curWpRef;
  if (wp === undefined) return;
  const r1 = Math.min(ast.a.row, ast.b.row);
  const r2 = Math.max(ast.a.row, ast.b.row);
  const c1 = Math.min(ast.a.col, ast.b.col);
  const c2 = Math.max(ast.a.col, ast.b.col);
  if ((r2 - r1 + 1) * (c2 - c1 + 1) > SHEET_LIMITS.MAX_RANGE_CELLS_PER_RECALC) return;
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) col.out.add(makeNodeId(wp, formatCellKey(r, c)));
  }
}

function collectCompoundDeps(ast: Ast, col: DepCollector): void {
  if (ast.t === 'unary') { collectAstDeps(ast.x, col); return; }
  if (ast.t === 'bin') { collectAstDeps(ast.l, col); collectAstDeps(ast.r, col); return; }
  if (ast.t === 'call') {
    for (const arg of ast.args) collectAstDeps(arg, col);
  }
}

/** Recursively collect referenced node IDs from a parsed formula AST. */
export function collectAstDeps(ast: Ast, col: DepCollector): void {
  if (ast.t === 'ref') {
    const wp = ast.ref.sheet !== undefined ? col.titleMap.get(ast.ref.sheet) : col.curWpRef;
    if (wp !== undefined) col.out.add(makeNodeId(wp, formatCellKey(ast.ref.row, ast.ref.col)));
    return;
  }
  if (ast.t === 'range') { collectRangeDeps(ast, col); return; }
  collectCompoundDeps(ast, col);
}

function buildAdjacency(nodes: ReadonlyMap<string, CompiledCell>): {
  inDegree: Map<string, number>;
  dependents: Map<string, string[]>;
} {
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const [id, node] of nodes) {
    let deg = 0;
    for (const dep of node.deps) {
      if (!nodes.has(dep)) continue;
      deg += 1;
      const list = dependents.get(dep) ?? [];
      list.push(id);
      dependents.set(dep, list);
    }
    inDegree.set(id, deg);
  }
  return { inDegree, dependents };
}

function releaseDependents(
  deps: readonly string[],
  inDegree: Map<string, number>,
  queue: string[],
): void {
  for (const next of deps) {
    const nextDeg = (inDegree.get(next) ?? 1) - 1;
    inDegree.set(next, nextDeg);
    if (nextDeg === 0) queue.push(next);
  }
}

function drainQueue(
  queue: string[],
  inDegree: Map<string, number>,
  dependents: ReadonlyMap<string, string[]>,
): string[] {
  const order: string[] = [];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    if (cur === undefined) continue;
    order.push(cur);
    releaseDependents(dependents.get(cur) ?? [], inDegree, queue);
  }
  return order;
}

/** Iterative Kahn topological sort; remaining nodes with inDegree > 0 are cyclic (#CYCLE!). */
export function kahnTopoSort(nodes: ReadonlyMap<string, CompiledCell>): {
  readonly order: readonly string[];
  readonly cyclic: ReadonlySet<string>;
} {
  const { inDegree, dependents } = buildAdjacency(nodes);
  const queue = [...inDegree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  const order = drainQueue(queue, inDegree, dependents);
  const cyclic = new Set([...inDegree.entries()].filter(([, d]) => d > 0).map(([id]) => id));
  return { order, cyclic };
}
