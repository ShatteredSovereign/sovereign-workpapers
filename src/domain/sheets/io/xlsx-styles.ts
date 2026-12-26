/**
 * Map OOXML number formats (styles.xml) to Custom Sheet cell formats on import.
 */
import { childElements, firstChild, type XmlElement } from './xml-scan.ts';
import type { CellFormat } from '../types.ts';

/** Style index -> cell format (undefined = general). */
export type StyleFormatTable = readonly (CellFormat | undefined)[];

const BUILTIN_FORMATS: ReadonlyMap<number, CellFormat> = new Map<number, CellFormat>([
  [1, 'number'], [2, 'number'], [3, 'number'], [4, 'number'],
  [5, 'currency'], [6, 'currency'], [7, 'currency'], [8, 'currency'],
  [9, 'percent'], [10, 'percent'],
  [14, 'date'], [15, 'date'], [16, 'date'], [17, 'date'],
  [18, 'date'], [19, 'date'], [20, 'date'], [21, 'date'], [22, 'date'],
  [37, 'number'], [38, 'number'], [39, 'currency'], [40, 'currency'],
  [44, 'currency'], [45, 'date'], [46, 'date'], [47, 'date'],
  [49, 'text'],
]);

const ESCAPE_CHARS: ReadonlySet<string> = new Set(['\\', '_', '*']);

function skipQuotedLiteral(code: string, i: number): { text: string; next: number } {
  const close = code.indexOf('"', i + 1);
  const literal = code.slice(i + 1, close < 0 ? code.length : close);
  return { text: bracketLiteral(literal), next: close < 0 ? code.length : close + 1 };
}

function bracketLiteral(inner: string): string {
  return inner.startsWith('$') ? '$' : '';
}

function consumeLiteral(code: string, i: number): { text: string; next: number } | null {
  const ch = code[i] ?? '';
  if (ch === '"') return skipQuotedLiteral(code, i);
  if (ESCAPE_CHARS.has(ch)) return { text: '', next: i + 2 };
  if (ch !== '[') return null;
  const close = code.indexOf(']', i + 1);
  const end = close < 0 ? code.length : close;
  return { text: bracketLiteral(code.slice(i + 1, end)), next: close < 0 ? code.length : close + 1 };
}

function stripFormatLiterals(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const lit = consumeLiteral(code, i);
    if (lit !== null) {
      out += lit.text;
      i = lit.next;
      continue;
    }
    out += code[i] ?? '';
    i += 1;
  }
  return out;
}

/** Classify a custom OOXML format code into a Custom Sheet cell format. */
export function classifyFormatCode(code: string): CellFormat | undefined {
  const bare = stripFormatLiterals(code).toLowerCase();
  if (bare.trim() === '@') return 'text';
  if (bare.includes('%')) return 'percent';
  if (['$', '€', '£'].some((sym) => bare.includes(sym))) return 'currency';
  if (/[yd]/.test(bare)) return 'date';
  if (/[0#?]/.test(bare)) return 'number';
  return undefined;
}

function readCustomFormats(styles: XmlElement): Map<number, CellFormat | undefined> {
  const out = new Map<number, CellFormat | undefined>();
  const numFmts = firstChild(styles, 'numFmts');
  if (numFmts === undefined) return out;
  for (const nf of childElements(numFmts, 'numFmt')) {
    const id = Number(nf.attrs.get('numFmtId') ?? '-1');
    if (Number.isSafeInteger(id)) out.set(id, classifyFormatCode(nf.attrs.get('formatCode') ?? ''));
  }
  return out;
}

/** Build the cellXfs index -> CellFormat table from styles.xml (missing part -> empty table). */
export function readStyleFormats(styles: XmlElement | undefined): StyleFormatTable {
  if (styles === undefined) return [];
  const custom = readCustomFormats(styles);
  const xfs = firstChild(styles, 'cellXfs');
  if (xfs === undefined) return [];
  return childElements(xfs, 'xf').map((xf) => {
    const id = Number(xf.attrs.get('numFmtId') ?? '0');
    if (custom.has(id)) return custom.get(id);
    return BUILTIN_FORMATS.get(id);
  });
}

/** Look up the format for a cell style index attribute. */
export function formatForStyle(table: StyleFormatTable, styleAttr: string | undefined): CellFormat | undefined {
  if (styleAttr === undefined) return undefined;
  const idx = Number(styleAttr);
  if (!Number.isSafeInteger(idx) || idx < 0) return undefined;
  return table[idx];
}
