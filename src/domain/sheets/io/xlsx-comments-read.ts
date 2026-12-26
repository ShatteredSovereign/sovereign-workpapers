/**
 * Read Sovereign-formula lineage comments written by the .xlsx exporter so a Sovereign -> Excel ->
 * Sovereign round trip restores =TB()/=WIP()/=OG()/=TIE() formulas instead of frozen values.
 */
import { childElements, descendantText, firstChild, parseXmlDocument, type XmlElement } from './xml-scan.ts';
import { parseCellAddress } from './formula-shift.ts';
import { formatCellKey } from '../formula/refs.ts';

/** Prefix marking a comment that carries the original Sovereign formula. */
export const SOVEREIGN_COMMENT_PREFIX = 'Sovereign formula: ';

const REL_NS_COMMENTS = '/comments';
const MAX_COMMENT_FORMULA_LEN = 4096;

function commentsPartFor(entries: ReadonlyMap<string, Buffer>, sheetPath: string): XmlElement | undefined {
  const slash = sheetPath.lastIndexOf('/');
  const relsPath = sheetPath.slice(0, slash + 1) + '_rels/' + sheetPath.slice(slash + 1) + '.rels';
  const relsData = entries.get(relsPath);
  if (relsData === undefined) return undefined;
  const rels = parseRels(relsData);
  const target = rels.find((r) => r.type.endsWith(REL_NS_COMMENTS))?.target;
  if (target === undefined) return undefined;
  const dir = sheetPath.slice(0, slash + 1);
  const resolved = target.startsWith('/') ? target.slice(1) : normalizeRelative(dir + target);
  const data = entries.get(resolved);
  return data === undefined ? undefined : parseXmlDocument(data);
}


function parseRels(data: Buffer): { type: string; target: string }[] {
  const root = parseXmlDocument(data);
  return childElements(root, 'Relationship')
    .filter((r) => r.attrs.get('TargetMode') !== 'External')
    .map((r) => ({ type: r.attrs.get('Type') ?? '', target: r.attrs.get('Target') ?? '' }));
}

function normalizeRelative(path: string): string {
  const out: string[] = [];
  for (const seg of path.split('/')) {
    if (seg === '..') out.pop();
    else if (seg !== '.' && seg !== '') out.push(seg);
  }
  return out.join('/');
}

function sovereignFormulaFromComment(comment: XmlElement): string | null {
  const text = descendantText(comment).trim();
  const idx = text.indexOf(SOVEREIGN_COMMENT_PREFIX);
  if (idx < 0) return null;
  const formula = text.slice(idx + SOVEREIGN_COMMENT_PREFIX.length).split('\n')[0]?.trim() ?? '';
  return formula.startsWith('=') && formula.length <= MAX_COMMENT_FORMULA_LEN ? formula : null;
}

/** Map cell key -> original Sovereign formula for comments written by Sovereign export. */
export function readSovereignComments(
  entries: ReadonlyMap<string, Buffer>,
  sheetPath: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  const part = commentsPartFor(entries, sheetPath);
  const list = part === undefined ? undefined : firstChild(part, 'commentList');
  if (list === undefined) return out;
  for (const comment of childElements(list, 'comment')) {
    const addr = parseCellAddress(comment.attrs.get('ref') ?? '');
    const formula = sovereignFormulaFromComment(comment);
    if (addr !== null && formula !== null) out[formatCellKey(addr.row, addr.col)] = formula;
  }
  return out;
}
