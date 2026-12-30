/**
 * CLI command router for sovereign-workpapers (swp).
 */
import { resolve } from 'node:path';
import { WorkpapersError } from '../core/index.ts';
import { applyProfilePositionals, parseCliArgs } from './args.ts';
import { assertKnownCliFlags, setCliLicensePublicKeyEnv } from './flags.ts';
import {
  cmdFeedback,
  cmdInit,
  cmdOilGas,
  cmdTickTie,
  cmdUi,
  cmdWip,
  cmdForensicExportAje,
  cmdForensicReport,
  cmdForensicScan,
} from './commands.ts';
import { cmdClientAdd } from './commands-client-add.ts';
import { cmdClientList } from './commands-client-list.ts';
import {
  cmdClientOg,
  cmdClientTb,
  cmdClientWip,
  cmdEngagementCreate,
  cmdEngagementRollover,
  cmdProfileImport,
} from './commands-client-books.ts';
import {
  cmdDropCreate,
  cmdDropOpen,
  cmdDropSeal,
  cmdIntakeRoute,
} from './commands-drop.ts';
import { SHEET_COMMANDS } from './commands-sheet.ts';
import { SHEET_XLSX_COMMANDS } from './commands-sheet-xlsx.ts';
import { CURRENT_VERSION, cmdCheckUpdate } from './check-update.ts';
import {
  applyLicensePositionals,
  BILLING_HELP,
  cmdLicense,
  LICENSE_HELP,
  SUPPORT_INFO_HELP,
  trySupportOrBillingCommand,
  type LicenseCliIo,
} from './support-info-cli.ts';

/** CLI execution result with exitCode and stdout/stderr text. */
export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

type CommandHandler = (flags: ReadonlyMap<string, string>, dataDir: string) => unknown;

let licenseIo: LicenseCliIo = {};

const HELP_TEXT = [
  `sovereign-workpapers (swp) v${CURRENT_VERSION} — Local-first CPA Workpapers Engine`,
  'Commands:',
  '  init           --dir <path> [--firm <name>]',
  '  wip            --input <jobs.json> [--as-of YYYY-MM-DD] [--out-aje <aje.json>]',
  '  oil-gas        --input <well.json>',
  '  tick-tie       --sub <file> --tb <tb.json|tb.csv> [--format csv|json|pdf-text] [--materiality-cents N]',
  '  drop-create    --client <id> --title <text> --passcode <secret> --expires <ISO> [--out <req.json>]',
  '  drop-seal      --request <req.json> --file <path> --passcode <secret> [--out <env.json>]',
  '  drop-open      --envelope <env.json> --passcode <secret> [--out <file>]',
  '  intake-route   --dir <path> --seat <id> --allowed-clients <c1,c2> --client <id> --file <path>',
  '  client-add     --dir <path> --name <text> [--client <id>] [--seat <id>] [--role owner|partner]  Unrestricted owner/partner seats only',
  '  client-list    --dir <path> [--json]  Client IDs and names, including clients discovered from Sovereign Accounting',
  '  client-tb      --dir <path> --seat <id> --allowed-clients <..> --client <id> --tb <tb.json|tb.csv>',
  '  client-wip     --dir <path> --seat <id> --allowed-clients <..> --client <id> --input <jobs.json>',
  '  client-og      --dir <path> --seat <id> --allowed-clients <..> --client <id> --input <well.json>',
  '  sheet-new      --dir <path> --seat <id> --allowed-clients <..> --client <id> [--template <id>] [--title <t>] [--period YYYY-MM-DD]',
  '  sheet-list     --dir <path> --seat <id> --allowed-clients <..> --client <id>',
  '  sheet-set      --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01 --cell C12 --input <val>',
  '  sheet-calc     --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01',
  '  sheet-tick     --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01 --cell C12 --tier preparer|reviewer|partner',
  '  sheet-signoff  --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01 --tier preparer|reviewer|partner',
  '  sheet-import   --dir <path> --seat <id> --allowed-clients <..> --client <id> --file <path.csv|.tsv>',
  '  sheet-export   --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01 --format csv|tsv|json [--formulas] [--unsafe-keep-formulas]',
  '  sheet-tie      --dir <path> --seat <id> --allowed-clients <..> --client <id> [--materiality-cents N]',
  '  sheet-import-xlsx --dir <path> --seat <id> --allowed-clients <..> --client <id> --file <path.xlsx> [--title <t>] [--replace WP-CUST-01 --expected-revision N]',
  '  sheet-export-xlsx --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01 [--out <path.xlsx>] [--keep-sovereign-formulas]',
  '  sheet-export-aje --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01 [--out <aje.json>]',
  '  sheet-save-template --dir <path> --seat <id> --allowed-clients <..> --client <id> --ref WP-CUST-01 --template-id <id>',
  '  engagement-create --dir <path> --seat <id> --allowed-clients <..> --client <id> --year YYYY [--period YYYY-MM-DD] [--name <text>] [--tb <tb.json|tb.csv>] [--adjusted-tb <tb.json|tb.csv>] [--chart <coa.json>] [--mappings <map.json>] [--permanent-files <a,b>] [--entity-profile <path>]',
  '  engagement-rollover --dir <path> --seat <id> --allowed-clients <..> --client <id> --from-year YYYY --to-year YYYY',
  '  forensic-scan    --input <bundle.json> [--gl <gl.json|csv>] [--tb <tb>] [--prior-tb <tb>] [--format json|text] [--out <path>] [--rounding-tolerance-cents N]',
  '  forensic-report  --input <bundle.json> [--gl <gl.json|csv>] [--tb <tb>] [--prior-tb <tb>] [--out <report.txt>]',
  '  forensic-export-aje --input <scan-or-bundle.json> --approved-ids <id,id> --cpa-seat <id> [--out <aje.json>]',
  '  profile import <path> --dir <path> --seat <id> --allowed-clients <..> --client <id>',
  '  ui             --dir <path> [--host 127.0.0.1] [--port 0] [--open|--no-open] [--seat <id>] [--role owner|partner|reviewer|preparer|viewer] [--allowed-clients <c1,c2>|--all-clients]  No flags: owner with every workspace client. Partner with no client flag stays unrestricted. Reviewer/preparer/viewer with neither flag see no clients. --all-clients lets staff see every client and still cannot add clients. Do not combine --all-clients with --allowed-clients.',
  '  check-update   [--from <ver>] [--to <ver>] [--changelog <path>] [--online]  Offline changelog delta (network only with --online)',
  '  feedback       Show issue tracker and repository links',
  SUPPORT_INFO_HELP,
  BILLING_HELP,
  LICENSE_HELP,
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
  ['client-add', (f, d) => cmdClientAdd(f, d)],
  ['client-list', (f, d) => cmdClientList(f, d)],
  ['client-tb', (f, d) => cmdClientTb(f, d)],
  ['client-wip', (f, d) => cmdClientWip(f, d)],
  ['client-og', (f, d) => cmdClientOg(f, d)],
  ...SHEET_COMMANDS,
  ...SHEET_XLSX_COMMANDS,
  ['engagement-create', (f, d) => cmdEngagementCreate(f, d)],
  ['engagement-rollover', (f, d) => cmdEngagementRollover(f, d)],
  ['forensic-scan', (f) => cmdForensicScan(f)],
  ['forensic-report', (f) => cmdForensicReport(f)],
  ['forensic-export-aje', (f) => cmdForensicExportAje(f)],
  ['profile', (f, d) => cmdProfileImport(f, d)],
  ['ui', (f, d) => cmdUi(f, d)],
  ['license', (f, d) => cmdLicense(f, d, licenseIo)],
  ['check-update', (f) => cmdCheckUpdate(f)],
  ['feedback', () => cmdFeedback()],
]);

function formatCliError(err: unknown): string {
  const prefix = err instanceof WorkpapersError ? `[${err.code}] ` : '';
  const msg = err instanceof Error ? err.message : String(err);
  return `${prefix}${msg}\n`;
}

const HELP_COMMANDS: ReadonlySet<string> = new Set(['help', '--help', '-h']);
const VERSION_COMMANDS: ReadonlySet<string> = new Set(['--version', '-v']);

function okText(stdout: string): CliResult {
  return { exitCode: 0, stdout, stderr: '' };
}

function withUiRuntimeFlags(flags: ReadonlyMap<string, string>): Map<string, string> {
  const next = new Map(flags);
  next.set('tty', process.stdout.isTTY ? 'true' : 'false');
  next.set('ci', process.env['CI'] ? 'true' : 'false');
  return next;
}

function failCli(err: unknown): CliResult {
  return { exitCode: 1, stdout: '', stderr: formatCliError(err) };
}

function licenseExitCode(command: string, out: unknown): number {
  if (command !== 'license' || typeof out !== 'object' || out === null) return 0;
  return (out as { status?: string }).status === 'tampered' ? 1 : 0;
}

function runMetaCommand(command: string, flags: ReadonlyMap<string, string>, metaOut: string): CliResult {
  try {
    assertKnownCliFlags(command, flags);
    return okText(`${metaOut}\n`);
  } catch (err: unknown) {
    return failCli(err);
  }
}

async function runKnownCommand(
  command: string,
  flags: ReadonlyMap<string, string>,
  handler: CommandHandler,
): Promise<CliResult> {
  const dataDir = resolve(flags.get('dir') ?? '.sovereign-workpapers');
  try {
    assertKnownCliFlags(command, flags);
    const runtimeFlags = command === 'ui' ? withUiRuntimeFlags(flags) : flags;
    const out = await handler(runtimeFlags, dataDir);
    const stdout = typeof out === 'string' ? (out.endsWith('\n') ? out : `${out}\n`) : `${JSON.stringify(out, null, 2)}\n`;
    return { exitCode: licenseExitCode(command, out), stdout, stderr: '' };
  } catch (err: unknown) {
    return failCli(err);
  }
}

/** Optional CLI IO used by `license activate --stdin` tests. */
export interface CliRunOptions {
  readonly readStdin?: () => Promise<string>;
}

function applyCommandPositionals(command: string, positionals: readonly string[], flags: Map<string, string>): void {
  if (command === 'profile') applyProfilePositionals(positionals, flags);
  if (command === 'license') applyLicensePositionals(positionals, flags);
}

/** Run the CLI programmatically and return structured output. */
export async function runCli(argv: readonly string[], options: CliRunOptions = {}): Promise<CliResult> {
  setCliLicensePublicKeyEnv(process.env['SOVEREIGN_LICENSE_PUBLIC_KEY']);
  licenseIo = options.readStdin === undefined ? {} : { readStdin: options.readStdin };
  const parsed = parseCliArgs(argv);
  const flags = new Map(parsed.flags);
  applyCommandPositionals(parsed.command, parsed.positionals, flags);
  if (HELP_COMMANDS.has(parsed.command)) return okText(`${HELP_TEXT}\n`);
  if (VERSION_COMMANDS.has(parsed.command)) return okText(`${CURRENT_VERSION}\n`);
  const metaOut = trySupportOrBillingCommand(argv, { appSlug: 'workpapers', taxPackVersion: 'n/a' });
  if (metaOut !== null) return Promise.resolve(runMetaCommand(parsed.command, flags, metaOut));
  const handler = COMMANDS.get(parsed.command);
  if (handler === undefined) {
    return { exitCode: 1, stdout: '', stderr: `Unknown command: ${parsed.command}\n${HELP_TEXT}\n` };
  }
  return runKnownCommand(parsed.command, flags, handler);
}
