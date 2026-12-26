/**
 * Fail-closed RFC-4180 record reader. Malformed input reports CSV_MALFORMED
 * with a 1-based source line number.
 */
import { fail } from './errors.ts';

/** One RFC-4180 record with the 1-based source line where the record started. */
export interface Rfc4180Record {
  readonly line: number;
  readonly cells: readonly string[];
}

interface ParseCursor {
  readonly text: string;
  readonly delim: string;
  pos: number;
  line: number;
}

function failCsv(line: number, detail: string): never {
  fail('CSV_MALFORMED', detail + ' at line ' + String(line));
}

function peek(cur: ParseCursor): string {
  return cur.text[cur.pos] ?? '';
}

function advance(cur: ParseCursor): string {
  const ch = peek(cur);
  cur.pos += 1;
  if (ch === '\n') cur.line += 1;
  else if (ch === '\r' && peek(cur) !== '\n') cur.line += 1;
  return ch;
}

function consumeEscapedQuote(cur: ParseCursor): boolean {
  if (peek(cur) !== '"' || cur.text[cur.pos + 1] !== '"') return false;
  cur.pos += 2;
  return true;
}

function readQuotedField(cur: ParseCursor): string {
  const startLine = cur.line;
  cur.pos += 1;
  let out = '';
  while (cur.pos < cur.text.length) {
    if (consumeEscapedQuote(cur)) {
      out += '"';
      continue;
    }
    if (peek(cur) === '"') {
      cur.pos += 1;
      return out;
    }
    out += advance(cur);
  }
  failCsv(startLine, 'Unclosed quoted field');
}

function readPlainField(cur: ParseCursor): string {
  const start = cur.pos;
  const startLine = cur.line;
  while (cur.pos < cur.text.length) {
    const ch = peek(cur);
    if (ch === cur.delim || ch === '\n' || ch === '\r') break;
    if (ch === '"') failCsv(startLine, 'Stray quote in unquoted field');
    cur.pos += 1;
  }
  return cur.text.slice(start, cur.pos);
}

function consumeRowBreak(cur: ParseCursor): void {
  if (peek(cur) === '\r') advance(cur);
  if (peek(cur) === '\n') advance(cur);
}

function readField(cur: ParseCursor): string {
  return peek(cur) === '"' ? readQuotedField(cur) : readPlainField(cur);
}

function finishQuotedField(cur: ParseCursor): void {
  if (cur.pos >= cur.text.length) return;
  const ch = peek(cur);
  if (ch === cur.delim || ch === '\n' || ch === '\r') return;
  failCsv(cur.line, 'Unexpected character after closing quote');
}

function readOneCell(cur: ParseCursor): string {
  if (cur.pos >= cur.text.length) return '';
  const quoted = peek(cur) === '"';
  const cell = readField(cur);
  if (quoted) finishQuotedField(cur);
  return cell;
}

function takeDelimiter(cur: ParseCursor, cells: string[]): boolean {
  if (peek(cur) !== cur.delim) return false;
  cur.pos += 1;
  if (cur.pos >= cur.text.length) cells.push('');
  return true;
}

function readRecord(cur: ParseCursor): Rfc4180Record {
  const line = cur.line;
  const cells: string[] = [];
  while (cur.pos <= cur.text.length) {
    cells.push(readOneCell(cur));
    if (cur.pos >= cur.text.length) break;
    if (takeDelimiter(cur, cells)) continue;
    consumeRowBreak(cur);
    break;
  }
  return { line, cells };
}

function isBlankRecord(cells: readonly string[]): boolean {
  return cells.length === 1 && cells[0] === '';
}

/** Parse RFC-4180 CSV/TSV into raw records; malformed input fails closed. */
export function parseRfc4180(raw: string, delimiter: ',' | '\t' = ','): Rfc4180Record[] {
  const cur: ParseCursor = { text: raw.replace(/^\uFEFF/, ''), delim: delimiter, pos: 0, line: 1 };
  const rows: Rfc4180Record[] = [];
  while (cur.pos < cur.text.length) {
    const rec = readRecord(cur);
    if (!isBlankRecord(rec.cells)) rows.push(rec);
  }
  return rows;
}
