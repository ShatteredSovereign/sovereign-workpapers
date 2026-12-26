/**
 * Offline Keep-a-Changelog parser and multi-version delta helper.
 * Zero network calls.
 */

/** Structured changelog sections required by Keep-a-Changelog deltas. */
export interface ChangelogSections {
  readonly features: readonly string[];
  readonly bugFixes: readonly string[];
  readonly taxLawUpdates: readonly string[];
}

/** One parsed changelog version block. */
export interface ChangelogVersion extends ChangelogSections {
  readonly version: string;
}

/** Aggregated multi-version delta between two semver tags. */
export interface ChangelogDelta {
  readonly currentVersion: string;
  readonly targetVersion: string;
  readonly versions: readonly string[];
  readonly features: readonly string[];
  readonly bugFixes: readonly string[];
  readonly taxLawUpdates: readonly string[];
}

/** Optional release-manifest shape accepted by the delta helper. */
export interface ReleaseManifest {
  readonly versions: readonly ChangelogVersion[];
}

const VERSION_HEADING_RE = /^##\s+\[?v?(\d+\.\d+\.\d+|Unreleased)\]?/i;
const SECTION_RE = /^###\s+(Features|Bug fixes|Tax-law updates)\s*$/i;

function emptySections(): { features: string[]; bugFixes: string[]; taxLawUpdates: string[] } {
  return { features: [], bugFixes: [], taxLawUpdates: [] };
}

function sectionKey(title: string): keyof ChangelogSections | undefined {
  const lower = title.toLowerCase();
  if (lower === 'features') return 'features';
  if (lower === 'bug fixes') return 'bugFixes';
  if (lower === 'tax-law updates') return 'taxLawUpdates';
  return undefined;
}

function pushBullet(sections: { features: string[]; bugFixes: string[]; taxLawUpdates: string[] }, key: keyof ChangelogSections | undefined, line: string): void {
  if (key === undefined) return;
  const text = line.replace(/^\s*[-*]\s+/, '').trim();
  if (text.length > 0) sections[key].push(text);
}

interface ParseState {
  versions: ChangelogVersion[];
  current: string | undefined;
  sections: { features: string[]; bugFixes: string[]; taxLawUpdates: string[] };
  active: keyof ChangelogSections | undefined;
}

function startVersion(state: ParseState, version: string): void {
  if (state.current !== undefined) state.versions.push({ version: state.current, ...state.sections });
  state.current = version;
  state.sections = emptySections();
  state.active = undefined;
}

function consumeLine(state: ParseState, rawLine: string): void {
  const heading = VERSION_HEADING_RE.exec(rawLine);
  if (heading !== null) {
    startVersion(state, heading[1] === 'Unreleased' ? 'Unreleased' : (heading[1] ?? 'Unreleased'));
    return;
  }
  const section = SECTION_RE.exec(rawLine);
  if (section !== null) {
    state.active = sectionKey(section[1] ?? '');
    return;
  }
  if (/^\s*[-*]\s+/.test(rawLine)) pushBullet(state.sections, state.active, rawLine);
}

/** Parse a Keep-a-Changelog document into version blocks. */
export function parseChangelog(markdown: string): ChangelogVersion[] {
  const state: ParseState = { versions: [], current: undefined, sections: emptySections(), active: undefined };
  for (const rawLine of markdown.split(/\r?\n/)) consumeLine(state, rawLine);
  if (state.current !== undefined) state.versions.push({ version: state.current, ...state.sections });
  return state.versions;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((part) => Number(part));
  const pb = b.split('.').map((part) => Number(part));
  for (let i = 0; i < 3; i++) {
    const delta = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

function collectDelta(blocks: readonly ChangelogVersion[], currentVersion: string, targetVersion: string): ChangelogDelta {
  const selected = blocks.filter((block) => inRange(block.version, currentVersion, targetVersion));
  return {
    currentVersion,
    targetVersion,
    versions: selected.map((block) => block.version),
    features: selected.flatMap((block) => [...block.features]),
    bugFixes: selected.flatMap((block) => [...block.bugFixes]),
    taxLawUpdates: selected.flatMap((block) => [...block.taxLawUpdates]),
  };
}

function inRange(version: string, currentVersion: string, targetVersion: string): boolean {
  if (version === 'Unreleased') return false;
  return compareSemver(version, currentVersion) > 0 && compareSemver(version, targetVersion) <= 0;
}

/** Compute an aggregated multi-version changelog delta with zero network I/O. */
export function computeChangelogDelta(input: {
  readonly currentVersion: string;
  readonly targetVersion: string;
  readonly changelogText?: string;
  readonly manifest?: ReleaseManifest;
}): ChangelogDelta {
  const blocks = input.manifest?.versions ?? parseChangelog(input.changelogText ?? '');
  return collectDelta(blocks, input.currentVersion, input.targetVersion);
}
