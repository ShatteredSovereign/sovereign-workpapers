/**
 * Zero-dependency guarded .xlsx reader: ZIP guards -> OOXML parts -> Custom Sheet content (spec 5.3).
 */
import { fail } from '../../../core/index.ts';
import { BUILTIN_FUNCTIONS, SOVEREIGN_FUNCTIONS } from '../formula/evaluator.ts';
import { SHEET_LIMITS } from '../limits.ts';
import type { ColumnStyle, RowStyle, SheetCell } from '../types.ts';
import { readSovereignComments } from './xlsx-comments-read.ts';
import { parseSheetData, type ImportStats } from './xlsx-cells.ts';
import { collectFeatureWarnings, readColumnStyles, readMergedRanges, readRowStyles } from './xlsx-layout.ts';
import { readStyleFormats } from './xlsx-styles.ts';
import { childElements, descendantText, firstChild, parseXmlDocument, type XmlElement } from './xml-scan.ts';
import { readZipEntries } from './zip-read.ts';

/** One worksheet converted to Custom Sheet content. */
export interface ImportedXlsxSheet {
  readonly title: string;
  readonly cells: Readonly<Record<string, SheetCell>>;
  readonly columns: Readonly<Record<string, ColumnStyle>>;
  readonly rows: Readonly<Record<string, RowStyle>>;
  readonly mergedCells: readonly string[];
  readonly rowCount: number;
  readonly colCount: number;
  readonly sovereignComments: Readonly<Record<string, string>>;
}

/** Import report for unsupported features/functions (spec Phase 3). */
export interface XlsxImportReport {
  readonly sheetCount: number;
  readonly cellCount: number;
  readonly formulaCount: number;
  readonly strippedInvisibleCount: number;
  readonly unsupportedFunctions: readonly string[];
  readonly warnings: readonly string[];
}

/** Full .xlsx import result. */
export interface XlsxImportResult {
  readonly sheets: readonly ImportedXlsxSheet[];
  readonly report: XlsxImportReport;
}

interface SheetRef {
  readonly title: string;
  readonly path: string;
}

const MIN_DISPLAY_ROWS = 60;
const KNOWN_FUNCTIONS: ReadonlySet<string> = new Set([...BUILTIN_FUNCTIONS.keys(), ...SOVEREIGN_FUNCTIONS.keys()]);
const ARCHIVE_WARNINGS: ReadonlyMap<string, string> = new Map([
  ['xl/vbaProject.bin', 'VBA macros ignored (never executed)'],
]);
const ARCHIVE_PREFIX_WARNINGS: readonly (readonly [string, string])[] = [
  ['xl/charts/', 'Charts ignored'],
  ['xl/pivotTables/', 'Pivot tables ignored'],
  ['xl/externalLinks/', 'External links ignored'],
  ['xl/embeddings/', 'Embedded objects ignored'],
];

function reject(message: string): never {
  fail('IMPORT_REJECTED', message);
}

function requirePart(entries: ReadonlyMap<string, Buffer>, name: string): XmlElement {
  const data = entries.get(name);
  if (data === undefined) return reject('Missing required part ' + name);
  return parseXmlDocument(data);
}

function optionalPart(entries: ReadonlyMap<string, Buffer>, name: string): XmlElement | undefined {
  const data = entries.get(name);
  return data === undefined ? undefined : parseXmlDocument(data);
}

function readSharedStrings(entries: ReadonlyMap<string, Buffer>): string[] {
  const root = optionalPart(entries, 'xl/sharedStrings.xml');
  if (root === undefined) return [];
  return childElements(root, 'si').map((si) => descendantText(si));
}

function normalizeTarget(target: string): string {
  const clean = target.replace(/^\//, '');
  if (clean.startsWith('xl/')) return clean;
  return 'xl/' + clean.replace(/^\.\//, '');
}

function readRelationships(entries: ReadonlyMap<string, Buffer>): Map<string, string> {
  const rels = new Map<string, string>();
  const root = optionalPart(entries, 'xl/_rels/workbook.xml.rels');
  if (root === undefined) return rels;
  for (const rel of childElements(root, 'Relationship')) {
    const id = rel.attrs.get('Id');
    const target = rel.attrs.get('Target');
    if (id !== undefined && target !== undefined && rel.attrs.get('TargetMode') !== 'External') {
      rels.set(id, normalizeTarget(target));
    }
  }
  return rels;
}

function readSheetRefs(entries: ReadonlyMap<string, Buffer>): SheetRef[] {
  const workbook = requirePart(entries, 'xl/workbook.xml');
  const rels = readRelationships(entries);
  const sheets = firstChild(workbook, 'sheets');
  if (sheets === undefined) return reject('workbook.xml has no sheets');
  return childElements(sheets, 'sheet').map((s, i) => {
    const rid = s.attrs.get('id') ?? '';
    const path = rels.get(rid) ?? 'xl/worksheets/sheet' + String(i + 1) + '.xml';
    return { title: s.attrs.get('name') ?? 'Sheet' + String(i + 1), path };
  });
}

function collectArchiveWarnings(entries: ReadonlyMap<string, Buffer>, warnings: Set<string>): void {
  for (const name of entries.keys()) {
    const direct = ARCHIVE_WARNINGS.get(name);
    if (direct !== undefined) warnings.add(direct);
    for (const [prefix, warning] of ARCHIVE_PREFIX_WARNINGS) {
      if (name.startsWith(prefix)) warnings.add(warning);
    }
  }
}

function applySovereignComments(
  cells: Readonly<Record<string, SheetCell>>,
  comments: Readonly<Record<string, string>>,
): Record<string, SheetCell> {
  const byKey = new Map(Object.entries(cells));
  for (const [key, formula] of Object.entries(comments)) {
    const existing = byKey.get(key);
    if (existing === undefined || existing.kind === 'formula') continue;
    byKey.set(key, { ...existing, input: formula, kind: 'formula' });
  }
  return Object.fromEntries(byKey);
}

function importOneSheet(
  entries: ReadonlyMap<string, Buffer>,
  ref: SheetRef,
  shared: { strings: readonly string[]; styles: ReturnType<typeof readStyleFormats> },
  stats: ImportStats,
): ImportedXlsxSheet {
  const worksheet = requirePart(entries, ref.path);
  collectFeatureWarnings(worksheet, ref.title, stats.warnings);
  const ctx = { sharedStrings: shared.strings, styles: shared.styles, knownFunctions: KNOWN_FUNCTIONS, stats, sheetTitle: ref.title };
  const parsed = parseSheetData(worksheet, ctx);
  const sovereignComments = readSovereignComments(entries, ref.path);
  const cells = applySovereignComments(parsed.cells, sovereignComments);
  const mergedCells = readMergedRanges(worksheet);
  if (mergedCells.length > 0) stats.warnings.add(ref.title + ': merged cells kept as top-left values');
  return {
    title: ref.title,
    cells,
    columns: readColumnStyles(worksheet),
    rows: readRowStyles(worksheet),
    mergedCells,
    rowCount: Math.min(SHEET_LIMITS.MAX_ROWS, Math.max(MIN_DISPLAY_ROWS, parsed.maxRow)),
    colCount: Math.min(SHEET_LIMITS.MAX_COLS, Math.max(16, parsed.maxCol)),
    sovereignComments,
  };
}

/** Parse a guarded .xlsx buffer into Custom Sheet content plus an import report. */
export function readXlsxWorkbook(buf: Buffer): XlsxImportResult {
  const entries = readZipEntries(buf);
  const stats: ImportStats = {
    cellCount: 0,
    formulaCount: 0,
    strippedInvisibleCount: 0,
    unsupported: new Set<string>(),
    warnings: new Set<string>(),
    cachedFromExcel: {},
  };
  collectArchiveWarnings(entries, stats.warnings);
  const shared = {
    strings: readSharedStrings(entries),
    styles: readStyleFormats(optionalPart(entries, 'xl/styles.xml')),
  };
  const refs = readSheetRefs(entries);
  if (refs.length === 0) reject('Workbook contains no worksheets');
  if (refs.length > SHEET_LIMITS.MAX_SHEETS_PER_CLIENT) reject('Workbook has too many worksheets');
  const sheets = refs.map((ref) => importOneSheet(entries, ref, shared, stats));
  return {
    sheets,
    report: {
      sheetCount: sheets.length,
      cellCount: stats.cellCount,
      formulaCount: stats.formulaCount,
      strippedInvisibleCount: stats.strippedInvisibleCount,
      unsupportedFunctions: [...stats.unsupported],
      warnings: [...stats.warnings],
    },
  };
}
