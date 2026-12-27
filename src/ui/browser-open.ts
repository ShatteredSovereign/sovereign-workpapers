/**
 * Cross-platform loopback browser launcher.
 * Uses spawn with shell:false, detached:true, stdio:'ignore', then unref.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { platform } from 'node:os';
import { assertLoopbackOpenUrl } from './loopback.ts';

/** Injectable spawn used by tests to assert launcher argv without opening a browser. */
export type BrowserSpawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => Pick<ChildProcess, 'unref'>;

/** Argv plan for opening a validated loopback URL. */
export interface BrowserLaunchPlan {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
}

const SPAWN_OPTIONS: SpawnOptions = { shell: false, detached: true, stdio: 'ignore' };

function commandFor(runtime: NodeJS.Platform): string {
  if (runtime === 'darwin') return 'open';
  if (runtime === 'win32') return 'explorer.exe';
  return 'xdg-open';
}

/** Build a safe browser launch plan for Ubuntu, macOS, and Windows. */
export function browserLaunchPlan(url: string, runtime: NodeJS.Platform = platform()): BrowserLaunchPlan {
  const safeUrl = assertLoopbackOpenUrl(url);
  return { command: commandFor(runtime), args: [safeUrl], options: SPAWN_OPTIONS };
}

/** Open a validated loopback URL in the user's browser without a shell. */
export function openLoopbackBrowser(
  url: string,
  spawnFn: BrowserSpawn = spawn,
  runtime: NodeJS.Platform = platform(),
): BrowserLaunchPlan {
  const plan = browserLaunchPlan(url, runtime);
  const child = spawnFn(plan.command, plan.args, plan.options);
  child.unref();
  return plan;
}
