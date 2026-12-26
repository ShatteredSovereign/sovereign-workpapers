/**
 * styles.xml generation for .xlsx export: number/currency/percent/date formats, bold, alignment,
 * and CPA single/double bottom borders, deduplicated per unique style combination.
 */
import type { CellFormat, SheetCell } from '../types.ts';

/** Deduplicating style table mapping style keys to cellXfs indices. */
export class StyleTable {
  private readonly index = new Map<string, number>();
  private readonly xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private readonly numFmts = new Map<string, number>();

  /** Return the cellXfs index for a cell's formatting (0 = default). */
  public styleFor(cell: SheetCell | undefined, columnFormat: CellFormat | undefined): number {
    const key = styleKey(cell, columnFormat);
    if (key === '') return 0;
    const existing = this.index.get(key);
    if (existing !== undefined) return existing;
    const next = this.xfs.length;
    this.xfs.push(buildXf(key, this.numFmts));
    this.index.set(key, next);
    return next;
  }

  /** Serialize styles.xml. */
  public toXml(): string {
    const fmts = [...this.numFmts.entries()]
      .map(([code, id]) => '<numFmt numFmtId="' + String(id) + '" formatCode="' + escapeAttr(code) + '"/>')
      .join('');
    return (
      XML_DECL +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (fmts === '' ? '' : '<numFmts count="' + String(this.numFmts.size) + '">' + fmts + '</numFmts>') +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border><left/><right/><top/><bottom style="thin"/><diagonal/></border>' +
      '<border><left/><right/><top/><bottom style="double"/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + String(this.xfs.length) + '">' + this.xfs.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>'
    );
  }
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Escape XML text and attribute values. */
export function escapeAttr(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function decimalsOf(cell: SheetCell | undefined, format: CellFormat | undefined): number {
  const d = cell?.decimals;
  if (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 8) return d;
  return format === 'percent' ? 1 : 2;
}

const FORMAT_CODES: ReadonlyMap<CellFormat, (frac: string) => string> = new Map<CellFormat, (frac: string) => string>([
  ['currency', (frac) => '"$"#,##0' + frac],
  ['number', (frac) => '#,##0' + frac],
  ['percent', (frac) => '0' + frac + '%'],
  ['date', () => 'yyyy-mm-dd'],
  ['text', () => '@'],
]);

function formatCode(format: CellFormat | undefined, decimals: number): string {
  const build = format === undefined ? undefined : FORMAT_CODES.get(format);
  if (build === undefined) return '';
  return build(decimals > 0 ? '.' + '0'.repeat(decimals) : '');
}

function styleFlags(cell: SheetCell | undefined): string[] {
  if (cell === undefined) return ['', '', ''];
  return [cell.bold === true ? 'b' : '', cell.borderBottom ?? '', cell.align ?? ''];
}

function styleKey(cell: SheetCell | undefined, columnFormat: CellFormat | undefined): string {
  const format = cell?.format ?? columnFormat;
  const decimals = decimalsOf(cell, format);
  const parts = [formatCode(format, decimals), ...styleFlags(cell)];
  return parts.every((p) => p === '') ? '' : parts.join('|');
}

function numFmtIdFor(code: string, numFmts: Map<string, number>): number {
  if (code === '') return 0;
  const existing = numFmts.get(code);
  if (existing !== undefined) return existing;
  const id = 164 + numFmts.size;
  numFmts.set(code, id);
  return id;
}

function flag(condition: boolean, attr: string): string {
  return condition ? ' ' + attr : '';
}

function splitStyleKey(key: string): { code: string; isBold: boolean; borderId: number; align: string } {
  const [code = '', bold = '', border = '', align = ''] = key.split('|');
  return { code, isBold: bold === 'b', borderId: BORDER_IDS.get(border) ?? 0, align };
}

function buildXf(key: string, numFmts: Map<string, number>): string {
  const { code, isBold, borderId, align } = splitStyleKey(key);
  const numFmtId = numFmtIdFor(code, numFmts);
  const attrs =
    ' numFmtId="' + String(numFmtId) + '" fontId="' + (isBold ? '1' : '0') + '" fillId="0" borderId="' + String(borderId) + '" xfId="0"' +
    flag(numFmtId !== 0, 'applyNumberFormat="1"') +
    flag(isBold, 'applyFont="1"') +
    flag(borderId !== 0, 'applyBorder="1"');
  if (align === '') return '<xf' + attrs + '/>';
  return '<xf' + attrs + '><alignment horizontal="' + align + '"/></xf>';
}

const BORDER_IDS: ReadonlyMap<string, number> = new Map([['single', 1], ['double', 2]]);
