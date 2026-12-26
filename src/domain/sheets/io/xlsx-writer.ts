/**
 * Zero-dependency .xlsx writer: OOXML package (content types, rels, workbook, styles, worksheet,
 * comments + VML for Sovereign-formula lineage) assembled with the in-repo ZIP writer.
 */
import { colIndexToLetters, parseLocalCellRef } from '../formula/refs.ts';
import type { CustomSheet, EvaluatedWorkbook } from '../types.ts';
import { emitCell, xmlText, type CellEmitContext, type ExportComment, type XlsxExportOptions } from './xlsx-write-cells.ts';
import { StyleTable } from './xlsx-write-styles.ts';
import { writeZipArchive, type ZipWriteEntry } from './zip-write.ts';

export type { XlsxExportOptions } from './xlsx-write-cells.ts';

/** Bytes of the generated .xlsx package plus counts of Sovereign value cells and cell comments written. */
export interface XlsxExportResult {
  readonly bytes: Buffer;
  readonly sovereignValueCells: number;
  readonly commentCount: number;
}

const VML_SHAPE_ID_BASE = 1025;
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const PX_PER_WIDTH_UNIT = 7;
const POINTS_PER_PX = 72 / 96;

interface PositionedCell {
  readonly row: number;
  readonly col: number;
  readonly key: string;
}

function positionedCells(sheet: CustomSheet, commentKeys: readonly string[]): PositionedCell[] {
  const keys = new Set([...Object.keys(sheet.cells), ...commentKeys]);
  const out: PositionedCell[] = [];
  for (const key of keys) {
    const ref = parseLocalCellRef(key);
    if (ref !== null) out.push({ row: ref.row, col: ref.col, key });
  }
  return out.sort((a, b) => a.row - b.row || a.col - b.col);
}

function tickOnlyKeys(sheet: CustomSheet): string[] {
  return Object.entries(sheet.review.tickmarks).filter(([, t]) => t.length > 0).map(([k]) => k);
}

function colsXml(sheet: CustomSheet): string {
  const cols = Object.entries(sheet.columns)
    .map(([letters, style]) => ({ col: parseLocalCellRef(letters + '1')?.col ?? 0, style }))
    .filter((c) => c.col > 0 && (c.style.widthPx !== undefined || c.style.hidden === true))
    .sort((a, b) => a.col - b.col)
    .map((c) => {
      const width = c.style.widthPx === undefined ? '' : ' width="' + (c.style.widthPx / PX_PER_WIDTH_UNIT).toFixed(2) + '" customWidth="1"';
      const hidden = c.style.hidden === true ? ' hidden="1"' : '';
      return '<col min="' + String(c.col) + '" max="' + String(c.col) + '"' + width + hidden + '/>';
    });
  return cols.length === 0 ? '' : '<cols>' + cols.join('') + '</cols>';
}

function rowAttrs(sheet: CustomSheet, row: number): string {
  const style = new Map(Object.entries(sheet.rows)).get(String(row));
  if (style === undefined) return '';
  const ht = style.heightPx === undefined ? '' : ' ht="' + (style.heightPx * POINTS_PER_PX).toFixed(2) + '" customHeight="1"';
  return ht + (style.hidden === true ? ' hidden="1"' : '');
}

function sheetDataXml(ctx: CellEmitContext): string {
  const rows = new Map<number, string[]>();
  for (const pc of positionedCells(ctx.sheet, tickOnlyKeys(ctx.sheet))) {
    const xml = emitCell(ctx, pc.key);
    const list = rows.get(pc.row) ?? [];
    if (xml !== '') list.push(xml);
    rows.set(pc.row, list);
  }
  for (const key of Object.keys(ctx.sheet.rows)) {
    const row = Number(key);
    if (Number.isSafeInteger(row) && !rows.has(row)) rows.set(row, []);
  }
  return [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([row, cells]) => '<row r="' + String(row) + '"' + rowAttrs(ctx.sheet, row) + '>' + cells.join('') + '</row>')
    .join('');
}

function mergedXml(sheet: CustomSheet): string {
  const merged = sheet['mergedCells'];
  if (!Array.isArray(merged)) return '';
  const refs = merged.filter((m): m is string => typeof m === 'string' && /^[A-Z]{1,3}\d{1,4}:[A-Z]{1,3}\d{1,4}$/.test(m));
  if (refs.length === 0) return '';
  return '<mergeCells count="' + String(refs.length) + '">' + refs.map((r) => '<mergeCell ref="' + r + '"/>').join('') + '</mergeCells>';
}

function worksheetXml(ctx: CellEmitContext): { xml: string; hasComments: boolean } {
  const g = ctx.sheet.grid;
  const pane = g.frozenRows > 0 || g.frozenCols > 0
    ? '<sheetViews><sheetView workbookViewId="0"><pane xSplit="' + String(g.frozenCols) + '" ySplit="' + String(g.frozenRows) + '" topLeftCell="' + colIndexToLetters(g.frozenCols + 1) + String(g.frozenRows + 1) + '" state="frozen"/></sheetView></sheetViews>'
    : '';
  const body = '<sheetData>' + sheetDataXml(ctx) + '</sheetData>' + mergedXml(ctx.sheet);
  const hasComments = ctx.state.comments.length > 0;
  const xml =
    XML_DECL + '<worksheet xmlns="' + NS_MAIN + '" xmlns:r="' + NS_REL + '">' + pane + colsXml(ctx.sheet) +
    body + (hasComments ? '<legacyDrawing r:id="rIdVml"/>' : '') + '</worksheet>';
  return { xml, hasComments };
}

function commentsXml(comments: readonly ExportComment[]): string {
  const items = comments
    .map((c) => '<comment ref="' + c.ref + '" authorId="0"><text><r><t xml:space="preserve">' + xmlText(c.text) + '</t></r></text></comment>')
    .join('');
  return XML_DECL + '<comments xmlns="' + NS_MAIN + '"><authors><author>Sovereign Workpapers</author></authors><commentList>' + items + '</commentList></comments>';
}

function vmlShape(comment: ExportComment, index: number): string {
  const ref = parseLocalCellRef(comment.ref);
  const row = (ref?.row ?? 1) - 1;
  const col = (ref?.col ?? 1) - 1;
  return (
    '<v:shape id="_x0000_s' + String(VML_SHAPE_ID_BASE + index) + '" type="#_x0000_t202" style="position:absolute;visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">' +
    '<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/>' +
    '<v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>' +
    '<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>' + String(col + 1) + ', 15, ' + String(row) + ', 10, ' + String(col + 3) + ', 15, ' + String(row + 4) + ', 4</x:Anchor>' +
    '<x:AutoFill>False</x:AutoFill><x:Row>' + String(row) + '</x:Row><x:Column>' + String(col) + '</x:Column></x:ClientData></v:shape>'
  );
}

function vmlXml(comments: readonly ExportComment[]): string {
  return (
    '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
    '<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout>' +
    '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>' +
    comments.map(vmlShape).join('') + '</xml>'
  );
}

function safeSheetName(title: string): string {
  const cleaned = title.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31);
  return cleaned === '' ? 'Sheet1' : cleaned;
}

function contentTypesXml(hasComments: boolean): string {
  return (
    XML_DECL + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (hasComments ? '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' : '') +
    '<Override PartName="/xl/workbook.xml" ContentType="' + CT + '.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + CT + '.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="' + CT + '.styles+xml"/>' +
    (hasComments ? '<Override PartName="/xl/comments1.xml" ContentType="' + CT + '.comments+xml"/>' : '') +
    '</Types>'
  );
}

function workbookXml(title: string): string {
  return (
    XML_DECL + '<workbook xmlns="' + NS_MAIN + '" xmlns:r="' + NS_REL + '"><sheets><sheet name="' + xmlText(safeSheetName(title)) + '" sheetId="1" r:id="rId1"/></sheets>' +
    '<calcPr calcId="0" fullCalcOnLoad="1"/></workbook>'
  );
}

function relationship(id: string, type: string, target: string): string {
  return '<Relationship Id="' + id + '" Type="' + NS_REL + '/' + type + '" Target="' + target + '"/>';
}

function packageEntries(sheet: CustomSheet, ctx: CellEmitContext, styles: StyleTable): ZipWriteEntry[] {
  const built = worksheetXml(ctx);
  const sheetXml = built.xml;
  const comments = ctx.state.comments;
  const hasComments = comments.length > 0;
  const entries: ZipWriteEntry[] = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml(hasComments), 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(XML_DECL + '<Relationships xmlns="' + NS_PKG_REL + '"><Relationship Id="rId1" Type="' + NS_REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>', 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml(sheet.title), 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(XML_DECL + '<Relationships xmlns="' + NS_PKG_REL + '">' + relationship('rId1', 'worksheet', 'worksheets/sheet1.xml') + relationship('rId2', 'styles', 'styles.xml') + '</Relationships>', 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(styles.toXml(), 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml, 'utf8') },
  ];
  if (!hasComments) return entries;
  const sheetRels = relationship('rIdComments', 'comments', '../comments1.xml') + relationship('rIdVml', 'vmlDrawing', '../drawings/vmlDrawing1.vml');
  entries.push(
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: Buffer.from(XML_DECL + '<Relationships xmlns="' + NS_PKG_REL + '">' + sheetRels + '</Relationships>', 'utf8') },
    { name: 'xl/comments1.xml', data: Buffer.from(commentsXml(comments), 'utf8') },
    { name: 'xl/drawings/vmlDrawing1.vml', data: Buffer.from(vmlXml(comments), 'utf8') },
  );
  return entries;
}

/** Serialize one Custom Sheet plus its evaluated results to .xlsx bytes. */
export function writeXlsxWorkbook(
  sheet: CustomSheet,
  evaluated: EvaluatedWorkbook,
  opts: XlsxExportOptions = {},
): XlsxExportResult {
  const styles = new StyleTable();
  const ctx: CellEmitContext = { sheet, evaluated, opts, state: { styles, comments: [], sovereignValueCells: 0 } };
  const entries = packageEntries(sheet, ctx, styles);
  return {
    bytes: writeZipArchive(entries),
    sovereignValueCells: ctx.state.sovereignValueCells,
    commentCount: ctx.state.comments.length,
  };
}
