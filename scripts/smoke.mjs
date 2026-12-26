import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const bin = resolve('dist/cli/bin.js');
const versionOut = execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' }).trim();
assert.equal(versionOut, '0.1.0');
const fbOut = execFileSync(process.execPath, [bin, 'feedback'], { encoding: 'utf8' });
assert.ok(fbOut.includes('sovereign-workpapers'));
console.log('smoke: passed (v' + versionOut + ')');
