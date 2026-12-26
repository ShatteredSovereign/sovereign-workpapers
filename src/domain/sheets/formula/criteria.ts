/**
 * Linear-time wildcard matcher and SUMIF/COUNTIF criteria evaluator (zero regex, FM-013).
 */
import type { CellValue } from '../types.ts';
import { fixed8ToDecimalString, parseDecimalToFixed8 } from './fixed-point.ts';

interface WildState {
  ti: number;
  pi: number;
  star: number;
  match: number;
}

function stepWild(t: string, p: string, st: WildState): boolean {
  const pc = p[st.pi];
  if (pc === '?' || pc === t[st.ti]) { st.ti += 1; st.pi += 1; return true; }
  if (pc === '*') { st.star = st.pi; st.match = st.ti; st.pi += 1; return true; }
  if (st.star === -1) return false;
  st.pi = st.star + 1;
  st.match += 1;
  st.ti = st.match;
  return true;
}

/** Linear O(n + m) case-insensitive wildcard match supporting '*' and '?'. */
export function matchWildcard(text: string, pattern: string): boolean {
  const t = text.toLowerCase();
  const p = pattern.toLowerCase();
  const st: WildState = { ti: 0, pi: 0, star: -1, match: 0 };
  while (st.ti < t.length) {
    if (!stepWild(t, p, st)) return false;
  }
  while (p[st.pi] === '*') st.pi += 1;
  return st.pi === p.length;
}

const CMP_FNS: ReadonlyMap<string, (a: bigint, b: bigint) => boolean> = new Map([
  ['=', (a, b) => a === b],
  ['<>', (a, b) => a !== b],
  ['<', (a, b) => a < b],
  ['<=', (a, b) => a <= b],
  ['>', (a, b) => a > b],
  ['>=', (a, b) => a >= b],
]);

function extractOpAndRest(raw: string): { op: string; rest: string } {
  for (const prefix of ['<>', '<=', '>=', '<', '>', '=']) {
    if (raw.startsWith(prefix)) return { op: prefix, rest: raw.slice(prefix.length) };
  }
  return { op: '=', rest: raw };
}

function cellAsText(val: CellValue): string {
  if (val.k === 'str') return val.v;
  if (val.k === 'num') return fixed8ToDecimalString(val.v);
  if (val.k === 'bool') return val.v ? 'TRUE' : 'FALSE';
  return '';
}

function matchStringCriterion(val: CellValue, critText: string): boolean {
  const { op, rest } = extractOpAndRest(critText);
  const numTarget = parseDecimalToFixed8(rest);
  if (numTarget !== null && val.k === 'num') {
    const fn = CMP_FNS.get(op);
    return fn !== undefined && fn(val.v, numTarget);
  }
  const text = cellAsText(val);
  if (op === '=') return matchWildcard(text, rest);
  return op === '<>' ? !matchWildcard(text, rest) : false;
}

function matchScalarCriterion(val: CellValue, crit: CellValue): boolean {
  if (val.k !== crit.k) return false;
  if (crit.k === 'num' && val.k === 'num') return val.v === crit.v;
  if (crit.k === 'bool' && val.k === 'bool') return val.v === crit.v;
  return true;
}

/** Return true if a cell value matches an Excel SUMIF/COUNTIF criterion. */
export function matchesCriterion(val: CellValue, crit: CellValue): boolean {
  if (val.k === 'err' || crit.k === 'err') return false;
  if (crit.k === 'str') return matchStringCriterion(val, crit.v);
  return matchScalarCriterion(val, crit);
}
