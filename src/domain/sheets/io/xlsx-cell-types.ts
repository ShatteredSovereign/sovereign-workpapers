/** Shared types for worksheet cell parsing. */
import type { CellFormat } from '../types.ts';
import type { StyleFormatTable } from './xlsx-styles.ts';

/** Mutable accumulator shared across worksheets of one import. */
export interface ImportStats {
  cellCount: number;
  formulaCount: number;
  strippedInvisibleCount: number;
  readonly unsupported: Set<string>;
  readonly warnings: Set<string>;
  readonly cachedFromExcel: Record<string, string>;
}

/** Context for parsing one worksheet. */
export interface WorksheetParseContext {
  readonly sharedStrings: readonly string[];
  readonly styles: StyleFormatTable;
  readonly knownFunctions: ReadonlySet<string>;
  readonly stats: ImportStats;
  readonly sheetTitle: string;
}

/** One raw worksheet cell as read from OOXML, before type conversion. */
export interface RawCell {
  readonly key: string;
  readonly row: number;
  readonly col: number;
  readonly type: string;
  readonly format: CellFormat | undefined;
  readonly formula: string | undefined;
  readonly sharedSi: string | undefined;
  readonly value: string | undefined;
  readonly inline: string | undefined;
}

