/**
 * Deterministic CLI argument parser.
 */

/** Parsed CLI invocation. */
export interface ParsedArgs {
  readonly command: string;
  readonly flags: ReadonlyMap<string, string>;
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
  for (let i = 1; i < argv.length; i++) {
    if ((argv[i] ?? '').startsWith('--')) {
      i = parseFlagToken(argv, i, flags);
    }
  }
  return { command, flags };
}
