/**
 * Deterministic CLI argument parser.
 */

/** Parsed CLI invocation. */
export interface ParsedArgs {
  readonly command: string;
  readonly flags: ReadonlyMap<string, string>;
  readonly positionals: readonly string[];
}

const FLAG_PREFIX_LEN = 2;

function parseFlagToken(
  argv: readonly string[],
  index: number,
  flags: Map<string, string>,
): number {
  const token = argv[index] ?? '';
  const eq = token.indexOf('=');
  if (eq > FLAG_PREFIX_LEN) {
    flags.set(token.slice(FLAG_PREFIX_LEN, eq), token.slice(eq + 1));
    return index;
  }
  const key = token.slice(FLAG_PREFIX_LEN);
  const next = argv[index + 1];
  if (next !== undefined && !next.startsWith('--')) {
    flags.set(key, next);
    return index + 1;
  }
  flags.set(key, 'true');
  return index;
}

/** Parse process.argv slice (without node/script) into command + flag map. */
export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const command = argv[0] ?? 'help';
  const flags = new Map<string, string>();
  const positionals: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const token = argv[i] ?? '';
    if (token.startsWith('--')) {
      i = parseFlagToken(argv, i, flags);
      continue;
    }
    positionals.push(token);
  }
  return { command, flags, positionals };
}

/** Copy `profile import <path>` positionals onto --file when the flag is absent. */
export function applyProfilePositionals(
  positionals: readonly string[],
  flags: Map<string, string>,
): void {
  if (positionals[0] !== undefined && positionals[0] !== 'import') {
    flags.set('file', flags.get('file') ?? positionals[0]);
    return;
  }
  const path = positionals[1];
  if (path !== undefined && flags.get('file') === undefined && flags.get('entity-profile') === undefined) {
    flags.set('file', path);
  }
}
