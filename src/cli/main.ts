/**
 * CLI command router for sovereign-workpapers (swp).
 */
import { resolve } from 'node:path';
import { WorkpapersError } from '../core/index.ts';
import { parseCliArgs } from './args.ts';
import {
  cmdFeedback,
  cmdInit,
  cmdOilGas,
  cmdTickTie,
  cmdUi,
  cmdWip,
} from './commands.ts';
import {
  cmdDropCreate,
  cmdDropOpen,
  cmdDropSeal,
  cmdIntakeRoute,
} from './commands-drop.ts';
import { CURRENT_VERSION, checkForUpdate } from './check-update.ts';
import { isSupportInfoRequest, renderSupportInfoCommand, SUPPORT_INFO_HELP } from './support-info-cli.ts';
import { BILLING_HELP, isBillingRequest, renderBillingCommand } from './billing-cli.ts';

/** CLI execution result with exitCode and stdout/stderr text. */
export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

type CommandHandler = (flags: ReadonlyMap<string, string>, dataDir: string) => unknown;

const HELP_TEXT = [
  `sovereign-workpapers (swp) v${CURRENT_VERSION} — Local-first CPA Workpapers Engine`,
  'Commands:',
  '  init           --dir <path> [--firm <name>]',
  '  wip            --input <jobs.json> [--as-of YYYY-MM-DD] [--out-aje <aje.json>]',
  '  oil-gas        --input <well.json>',
  '  tick-tie       --sub <file> --tb <tb.json> [--format csv|json|pdf-text] [--materiality-cents N]',
  '  drop-create    --client <id> --title <text> --passcode <secret> --expires <ISO> [--out <req.json>]',
  '  drop-seal      --request <req.json> --file <path> --passcode <secret> [--out <env.json>]',
  '  drop-open      --envelope <env.json> --passcode <secret> [--out <file>]',
  '  intake-route   --dir <path> --seat <id> --allowed-clients <c1,c2> --client <id> --file <path>',
  '  ui             --dir <path> [--port 0] [--allowed-clients <c1,c2>]',
  '  check-update   Explicit manual npm registry version check (zero telemetry)',
  '  feedback       Show issue tracker and repository links',
  SUPPORT_INFO_HELP,
  BILLING_HELP,
  'Global flags: --json (structured JSON output, default), --help, --version',
].join('\n');

const COMMANDS: ReadonlyMap<string, CommandHandler> = new Map<string, CommandHandler>([
  ['init', (f, d) => cmdInit(f, d)],
  ['wip', (f) => cmdWip(f)],
  ['oil-gas', (f) => cmdOilGas(f)],
  ['tick-tie', (f) => cmdTickTie(f)],
  ['drop-create', (f) => cmdDropCreate(f)],
  ['drop-seal', (f) => cmdDropSeal(f)],
  ['drop-open', (f) => cmdDropOpen(f)],
  ['intake-route', (f, d) => cmdIntakeRoute(f, d)],
  ['ui', (f, d) => cmdUi(f, d)],
  ['check-update', () => checkForUpdate()],
  ['feedback', () => cmdFeedback()],
]);

function formatCliError(err: unknown): string {
  const prefix = err instanceof WorkpapersError ? `[${err.code}] ` : '';
  const msg = err instanceof Error ? err.message : String(err);
  return `${prefix}${msg}\n`;
}

/** Run the CLI programmatically and return structured output. */
const HELP_COMMANDS: ReadonlySet<string> = new Set(['help', '--help', '-h']);
const VERSION_COMMANDS: ReadonlySet<string> = new Set(['--version', '-v']);

/** Run the CLI programmatically and return structured output. */
export async function runCli(argv: readonly string[]): Promise<CliResult> {
  const { command, flags } = parseCliArgs(argv);
  if (HELP_COMMANDS.has(command)) return { exitCode: 0, stdout: `${HELP_TEXT}\n`, stderr: '' };
  if (VERSION_COMMANDS.has(command)) return { exitCode: 0, stdout: `${CURRENT_VERSION}\n`, stderr: '' };
  if (isSupportInfoRequest(argv)) {
    return { exitCode: 0, stdout: `${renderSupportInfoCommand(argv.slice(1), { taxPackVersion: 'n/a' })}\n`, stderr: '' };
  }
  if (isBillingRequest(argv)) {
    return { exitCode: 0, stdout: `${renderBillingCommand(argv.slice(1), { appSlug: 'workpapers', taxPackVersion: 'n/a' })}\n`, stderr: '' };
  }
  const handler = COMMANDS.get(command);
  if (handler === undefined) {
    return { exitCode: 1, stdout: '', stderr: `Unknown command: ${command}\n${HELP_TEXT}\n` };
  }
  const dataDir = resolve(flags.get('dir') ?? '.sovereign-workpapers');
  try {
    const out = await handler(flags, dataDir);
    return { exitCode: 0, stdout: `${JSON.stringify(out, null, 2)}\n`, stderr: '' };
  } catch (err: unknown) {
    return { exitCode: 1, stdout: '', stderr: formatCliError(err) };
  }
}
