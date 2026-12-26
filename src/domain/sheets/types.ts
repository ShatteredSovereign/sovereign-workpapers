/**
 * Data model and formula types for Custom Workpaper Sheets (schemaVersion "1.0").
 */
import type { ReviewTier, SeatAclContext } from '../../module-contract/index.ts';
import type { SubScheduleCategory, TieOutBadge } from '../tick-and-tie.ts';
import type { WorkpapersStore } from '../store.ts';

/** SheetSchemaVersion contract definition. */
export type SheetSchemaVersion = '1.0';
/** CellFormat contract definition. */
export type CellFormat = 'general' | 'currency' | 'number' | 'percent' | 'text' | 'date';
/** CellKind contract definition. */
export type CellKind = 'blank' | 'number' | 'text' | 'formula' | 'boolean';

/** CellError contract definition. */
export type CellError =
  | '#DIV/0!'
  | '#VALUE!'
  | '#REF!'
  | '#NAME?'
  | '#N/A'
  | '#NUM!'
  | '#CYCLE!'
  | '#LIMIT!'
  | '#NO_TB!'
  | '#NO_DATA!';

/** CellValue contract definition. */
export type CellValue =
  | { readonly k: 'blank' }
  | { readonly k: 'num'; readonly v: bigint }
  | { readonly k: 'str'; readonly v: string }
  | { readonly k: 'bool'; readonly v: boolean }
  | { readonly k: 'err'; readonly code: CellError };

/** SheetGrid contract definition. */
export interface SheetGrid {
  readonly rowCount: number;
  readonly colCount: number;
  readonly frozenRows: number;
  readonly frozenCols: number;
}

/** SheetCell contract definition. */
export interface SheetCell {
  readonly input: string;
  readonly kind: CellKind;
  readonly format?: CellFormat;
  readonly decimals?: number;
  readonly bold?: boolean;
  readonly align?: 'left' | 'center' | 'right';
  readonly borderBottom?: 'single' | 'double';
  readonly indent?: number;
  readonly note?: string;
  readonly [unknown: string]: unknown;
}

/** ColumnStyle contract definition. */
export interface ColumnStyle {
  readonly widthPx?: number;
  readonly format?: CellFormat;
  readonly hidden?: boolean;
}

/** RowStyle contract definition. */
export interface RowStyle {
  readonly heightPx?: number;
  readonly hidden?: boolean;
  readonly pageBreakBefore?: boolean;
}

/** CellTickmark contract definition. */
export interface CellTickmark {
  readonly tier: ReviewTier;
  readonly seatId: string;
  readonly role: string;
  readonly atUtc: string;
  readonly symbol?: string;
}

/** ReviewNoteReply contract definition. */
export interface ReviewNoteReply {
  readonly seatId: string;
  readonly role: string;
  readonly atUtc: string;
  readonly text: string;
}

/** ReviewNote contract definition. */
export interface ReviewNote {
  readonly noteId: string;
  readonly cell: string;
  readonly authorSeatId: string;
  readonly authorRole: string;
  readonly atUtc: string;
  readonly text: string;
  readonly status: 'open' | 'cleared';
  readonly clearedBySeatId?: string;
  readonly clearedAtUtc?: string;
  readonly replies?: readonly ReviewNoteReply[];
}

/** SignOff contract definition. */
export interface SignOff {
  readonly seatId: string;
  readonly role: string;
  readonly atUtc: string;
  readonly sheetSha256: string;
}

/** SheetReview contract definition. */
export interface SheetReview {
  readonly tickmarks: Readonly<Record<string, readonly CellTickmark[]>>;
  readonly notes: readonly ReviewNote[];
  readonly signOffs: Partial<Record<ReviewTier, SignOff>>;
  readonly lockedAfterPartnerSignOff: boolean;
  readonly [unknown: string]: unknown;
}

/** TieBinding contract definition. */
export interface TieBinding {
  readonly cell: string;
  readonly accountCode: string;
  readonly category?: SubScheduleCategory;
  readonly materialityCents?: number;
}

/** AjeMapping contract definition. */
export interface AjeMapping {
  readonly mappingId: string;
  readonly amountCell: string;
  readonly debitAccountCode: string;
  readonly debitAccountName: string;
  readonly creditAccountCode: string;
  readonly creditAccountName: string;
  readonly memo: string;
  readonly whenNegative: 'swap' | 'skip' | 'error';
  readonly includeWhenImmaterial?: boolean;
  readonly entryType?: 'AJE' | 'RJE' | 'PJE';
  readonly pjeBasis?: 'iron-curtain' | 'rollover';
  readonly leadSheetCode?: string;
}

/** PrintSettings contract definition. */
export interface PrintSettings {
  readonly orientation: 'portrait' | 'landscape';
  readonly paper: 'letter' | 'legal';
  readonly fitToWidth: boolean;
  readonly showFormulas: boolean;
  readonly showTickmarks: boolean;
  readonly showNotes: boolean;
  readonly headerLines: readonly string[];
}

/** SheetImportProvenance contract definition. */
export interface SheetImportProvenance {
  readonly fileName: string;
  readonly sha256: string;
  readonly format: 'csv' | 'tsv' | 'xlsx';
}

/** SheetProvenance contract definition. */
export interface SheetProvenance {
  readonly createdBySeatId: string;
  readonly createdAtUtc: string;
  readonly updatedBySeatId: string;
  readonly updatedAtUtc: string;
  readonly templateId?: string;
  readonly importedFrom?: SheetImportProvenance;
}

/** CachedValue contract definition. */
export interface CachedValue {
  readonly t: 'n' | 's' | 'b' | 'e';
  readonly v: string;
}

/** CustomSheet contract definition. */
export interface CustomSheet {
  readonly schemaVersion: string;
  readonly kind: 'sovereign.workpapers.custom-sheet';
  readonly wpRef: string;
  readonly clientId: string;
  readonly title: string;
  readonly periodEnd: string;
  readonly revision: number;
  readonly grid: SheetGrid;
  readonly cells: Readonly<Record<string, SheetCell>>;
  readonly columns: Readonly<Record<string, ColumnStyle>>;
  readonly rows: Readonly<Record<string, RowStyle>>;
  readonly review: SheetReview;
  readonly tieBindings: readonly TieBinding[];
  readonly ajeMappings: readonly AjeMapping[];
  readonly print: PrintSettings;
  readonly provenance: SheetProvenance;
  readonly cachedResults?: Readonly<Record<string, CachedValue>>;
  readonly [unknown: string]: unknown;
}

/** SheetIndexEntry contract definition. */
export interface SheetIndexEntry {
  readonly wpRef: string;
  readonly title: string;
  readonly periodEnd: string;
  readonly revision: number;
  readonly sha256: string;
  readonly updatedAtUtc: string;
}

/** SheetRecord contract definition. */
export interface SheetRecord {
  readonly sheet: CustomSheet;
  readonly sha256: string;
  readonly filePath: string;
}

/** SheetAccess contract definition. */
export interface SheetAccess {
  readonly dataDir: string;
  readonly seat: SeatAclContext;
  readonly store: WorkpapersStore;
}

/** CreateSheetInput contract definition. */
export interface CreateSheetInput {
  readonly clientId: string;
  readonly title: string;
  readonly periodEnd: string;
  readonly wpRef?: string;
  readonly templateId?: string;
  readonly cells?: Readonly<Record<string, SheetCell>>;
  readonly columns?: Readonly<Record<string, ColumnStyle>>;
  readonly rows?: Readonly<Record<string, RowStyle>>;
  readonly tieBindings?: readonly TieBinding[];
  readonly print?: Partial<PrintSettings>;
}

/** ResolvedTie contract definition. */
export interface ResolvedTie {
  readonly wpRef: string;
  readonly sheetTitle: string;
  readonly cell: string;
  readonly accountCode: string;
  readonly amountCents: number;
  readonly badge: TieOutBadge;
  readonly category: SubScheduleCategory;
}

/** EvaluatedWorkbook contract definition. */
export interface EvaluatedWorkbook {
  readonly targetWpRef: string;
  readonly values: ReadonlyMap<string, CellValue>;
  readonly cachedResults: Readonly<Record<string, CachedValue>>;
  readonly ties: readonly ResolvedTie[];
  readonly incomplete: boolean;
  readonly evalSteps: number;
}

/** FirmTemplate contract definition. */
export interface FirmTemplate {
  readonly schemaVersion: '1.0';
  readonly kind: 'sovereign.workpapers.firm-template';
  readonly templateId: string;
  readonly title: string;
  readonly grid: SheetGrid;
  readonly cells: Readonly<Record<string, SheetCell>>;
  readonly columns: Readonly<Record<string, ColumnStyle>>;
  readonly rows: Readonly<Record<string, RowStyle>>;
  readonly tieBindings: readonly TieBinding[];
  readonly ajeMappings: readonly AjeMapping[];
  readonly print: PrintSettings;
  readonly savedBySeatId: string;
  readonly savedAtUtc: string;
}

/** CsvImportReport contract definition. */
export interface CsvImportReport {
  readonly rowCount: number;
  readonly colCount: number;
  readonly cellCount: number;
  readonly formulaCount: number;
  readonly strippedInvisibleCount: number;
  readonly injectionFlags: readonly string[];
}

/** CsvExportOptions contract definition. */
export interface CsvExportOptions {
  readonly formulas?: boolean;
  readonly unsafeKeepFormulas?: boolean;
  readonly delimiter?: ',' | '	';
}
