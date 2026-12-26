/**
 * Shared evaluation interfaces preventing circular imports across formula modules.
 */
import type { ClientBooks } from '../../store.ts';
import type { CellError, CellValue, ResolvedTie } from '../types.ts';
import type { Ast } from './parser.ts';

/** EvalEnv contract definition. */
export interface EvalEnv {
  readonly currentWpRef: string;
  readonly currentSheetTitle: string;
  readonly currentCell: string;
  readonly dataCtx: SheetDataContext;
  readonly evalAst: (ast: Ast) => CellValue;
  readonly resolveRef: (sheet: string | undefined, row: number, col: number) => CellValue;
  readonly expandRange: (ast: Extract<Ast, { t: 'range' }>) => readonly CellValue[] | CellError;
  readonly recordTie: (tie: ResolvedTie) => void;
}

/** FormulaFn contract definition. */
export type FormulaFn = (args: readonly Ast[], env: EvalEnv) => CellValue;

/** SheetDataContext contract definition. */
export interface SheetDataContext {
  readonly clientBooks: ClientBooks | undefined;
  readonly tbMap: ReadonlyMap<string, { readonly accountName: string; readonly balanceCents: number }> | null;
  readonly wipCache: { computed: boolean; value: import('../../wip.ts').WipScheduleSummary | null };
  readonly ogProdCache: Map<string, import('../../oil-gas.ts').ProductionRunResult | null>;
  readonly ogJibCache: Map<string, import('../../oil-gas.ts').JibLosResult | null>;
  readonly ogDeplCache: Map<string, import('../../oil-gas.ts').DepletionResult | null>;
}
