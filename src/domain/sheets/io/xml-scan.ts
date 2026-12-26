/**
 * Minimal non-validating XML tokenizer/tree builder for OOXML parts (WP-CS-17).
 * Rejects DOCTYPE/ENTITY declarations (no XXE or entity expansion) and caps nesting depth (FM-028).
 */
import { decodeXmlText, rejectXml } from './xml-entities.ts';

/** Parsed XML element. Attributes are keyed by local name (namespace prefix stripped). */
export interface XmlElement {
  readonly name: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly children: XmlElement[];
  text: string;
}

const MAX_XML_DEPTH = 64;
const MAX_XML_NODES = 2_000_000;

interface ScanState {
  readonly src: string;
  pos: number;
  nodes: number;
}

function localName(qualified: string): string {
  const colon = qualified.indexOf(':');
  return colon < 0 ? qualified : qualified.slice(colon + 1);
}

function skipUntil(st: ScanState, marker: string, label: string): void {
  const end = st.src.indexOf(marker, st.pos);
  if (end < 0) rejectXml('unterminated ' + label);
  st.pos = end + marker.length;
}

function readCData(st: ScanState): string {
  const end = st.src.indexOf(']]>', st.pos);
  if (end < 0) rejectXml('unterminated CDATA');
  const text = st.src.slice(st.pos, end);
  st.pos = end + 3;
  return text;
}

function skipWhitespace(st: ScanState): void {
  while (st.pos < st.src.length && /\s/.test(st.src[st.pos] ?? '')) st.pos += 1;
}

function readQuotedValue(st: ScanState, eq: number): string {
  const quote = st.src[eq + 1] ?? '';
  if (quote !== '"' && quote !== "'") rejectXml('unquoted attribute value');
  const close = st.src.indexOf(quote, eq + 2);
  if (close < 0) rejectXml('unterminated attribute value');
  st.pos = close + 1;
  return decodeXmlText(st.src.slice(eq + 2, close));
}

function readAttribute(st: ScanState, attrs: Map<string, string>): boolean {
  skipWhitespace(st);
  const ch = st.src[st.pos] ?? '';
  if (ch === '>' || ch === '/' || ch === '') return false;
  const eq = st.src.indexOf('=', st.pos);
  if (eq < 0) rejectXml('malformed attribute');
  const name = localName(st.src.slice(st.pos, eq).trim());
  if (name === '') rejectXml('empty attribute name');
  attrs.set(name, readQuotedValue(st, eq));
  return true;
}

function readStartTag(st: ScanState): { el: XmlElement; selfClosing: boolean } {
  const m = /^<([^\s/>]+)/.exec(st.src.slice(st.pos, st.pos + 256));
  if (m === null) rejectXml('malformed start tag');
  st.pos += m[0].length;
  const attrs = new Map<string, string>();
  while (readAttribute(st, attrs)) {
    // attributes consumed one at a time
  }
  const selfClosing = st.src[st.pos] === '/';
  if (selfClosing) st.pos += 1;
  if (st.src[st.pos] !== '>') rejectXml('malformed tag ending');
  st.pos += 1;
  st.nodes += 1;
  if (st.nodes > MAX_XML_NODES) rejectXml('XML node count exceeds limit');
  return { el: { name: localName(m[1] ?? ''), attrs, children: [], text: '' }, selfClosing };
}

function handleBang(st: ScanState, parent: XmlElement): void {
  if (st.src.startsWith('<!--', st.pos)) {
    st.pos += 4;
    skipUntil(st, '-->', 'comment');
    return;
  }
  if (st.src.startsWith('<![CDATA[', st.pos)) {
    st.pos += 9;
    parent.text += readCData(st);
    return;
  }
  rejectXml('DOCTYPE, ENTITY, or unsupported declaration');
}

function handleClose(st: ScanState, el: XmlElement): void {
  const end = st.src.indexOf('>', st.pos);
  if (end < 0) rejectXml('unterminated closing tag');
  const name = localName(st.src.slice(st.pos + 2, end).trim());
  if (name !== el.name) rejectXml('mismatched closing tag </' + name.slice(0, 40) + '>');
  st.pos = end + 1;
}

function appendText(st: ScanState, el: XmlElement): void {
  const next = st.src.indexOf('<', st.pos);
  const end = next < 0 ? st.src.length : next;
  el.text += decodeXmlText(st.src.slice(st.pos, end));
  st.pos = end;
}

function skipProcessingInstruction(st: ScanState): void {
  st.pos += 2;
  skipUntil(st, '?>', 'processing instruction');
}

function handleMarkup(st: ScanState, el: XmlElement, depth: number): boolean {
  if (st.src.startsWith('</', st.pos)) {
    handleClose(st, el);
    return true;
  }
  if (st.src.startsWith('<!', st.pos)) handleBang(st, el);
  else if (st.src.startsWith('<?', st.pos)) skipProcessingInstruction(st);
  else {
    const { el: child, selfClosing } = readStartTag(st);
    el.children.push(child);
    if (!selfClosing) parseChildren(st, child, depth + 1);
  }
  return false;
}

function parseChildren(st: ScanState, el: XmlElement, depth: number): void {
  if (depth > MAX_XML_DEPTH) rejectXml('XML nesting deeper than ' + String(MAX_XML_DEPTH));
  while (st.pos < st.src.length) {
    if (st.src[st.pos] !== '<') {
      appendText(st, el);
      continue;
    }
    if (handleMarkup(st, el, depth)) return;
  }
  if (depth > 0) rejectXml('unclosed element <' + el.name + '>');
}

/** Parse an OOXML XML part into a tree; fails closed on DTD/entities, depth, or malformed markup. */
export function parseXmlDocument(data: Buffer): XmlElement {
  const src = data.toString('utf8').replace(/^\uFEFF/, '');
  const root: XmlElement = { name: '#document', attrs: new Map(), children: [], text: '' };
  parseChildren({ src, pos: 0, nodes: 0 }, root, 0);
  const first = root.children[0];
  if (first === undefined) rejectXml('empty XML document');
  return first;
}

/** Direct children with the given local name. */
export function childElements(el: XmlElement, name: string): XmlElement[] {
  return el.children.filter((c) => c.name === name);
}

/** First direct child with the given local name, or undefined. */
export function firstChild(el: XmlElement, name: string): XmlElement | undefined {
  return el.children.find((c) => c.name === name);
}

/** Concatenate all descendant text, skipping phonetic runs (rPh) in shared strings. */
export function descendantText(el: XmlElement): string {
  let out = el.text;
  for (const c of el.children) {
    if (c.name !== 'rPh') out += descendantText(c);
  }
  return out;
}
