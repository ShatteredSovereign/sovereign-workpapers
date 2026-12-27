#!/usr/bin/env node
/**
 * Executable CLI entrypoint for sovereign-workpapers (swp).
 */
import { runCli } from './main.ts';
import { holdUiUntilSignal, isUiCommand } from './ui-launch.ts';
import { maybeEmitBuildAgeHint } from './update-notice.ts';

const argv = process.argv.slice(2);
maybeEmitBuildAgeHint(
  process.stderr.isTTY,
  Boolean(process.env['CI']),
  (line) => { process.stderr.write(line); },
);

const result = await runCli(argv);
if (result.stdout.length > 0) process.stdout.write(result.stdout);
if (result.stderr.length > 0) process.stderr.write(result.stderr);
if (result.exitCode !== 0) process.exitCode = result.exitCode;
if (result.exitCode === 0 && isUiCommand(argv)) await holdUiUntilSignal();
