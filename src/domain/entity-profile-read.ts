/**
 * Fail-closed reader for sovereign.entity-profile.v1 files.
 * Rejects symlinks, non-regular files, and payloads over 64 KiB before parse.
 */
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { fail, parseJsonSafe, WorkpapersError } from '../core/index.ts';
import { maskedProfileMessage } from './entity-profile-mask.ts';
import { ENTITY_PROFILE_MAX_BYTES } from './entity-profile-types.ts';

export { ENTITY_PROFILE_MAX_BYTES } from './entity-profile-types.ts';

function rejectUnsafeStat(path: string): void {
  const lst = lstatSync(path);
  if (lst.isSymbolicLink()) fail('SYMLINK_REJECTED', 'Refusing to read a symlinked entity-profile path');
  if (!lst.isFile()) fail('IO_ERROR', 'Entity-profile path must be a regular file');
  if (lst.size > ENTITY_PROFILE_MAX_BYTES) {
    fail('FILE_TOO_LARGE', 'Entity-profile file exceeds max size');
  }
}

function assertRealpathStable(path: string): string {
  const real = realpathSync(resolve(path));
  const realStat = lstatSync(real);
  if (realStat.isSymbolicLink() || !realStat.isFile()) {
    fail('SYMLINK_REJECTED', 'Refusing entity-profile path whose realpath is not a regular file');
  }
  return real;
}

function readOpenedFile(realPath: string): string {
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(realPath, fsConstants.O_RDONLY | noFollow);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) fail('IO_ERROR', 'Refusing non-regular entity-profile file');
    if (st.size > ENTITY_PROFILE_MAX_BYTES) fail('FILE_TOO_LARGE', 'Entity-profile file exceeds max size');
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function rethrowMasked(err: unknown): never {
  if (err instanceof WorkpapersError) fail(err.code, maskedProfileMessage(err.message));
  const message = err instanceof Error ? maskedProfileMessage(err.message) : 'Unable to read entity-profile file';
  fail('IO_ERROR', message);
}

/** Read entity-profile.json with symlink, realpath, size, and JSON checks. */
export function readEntityProfileFile(filePath: string): unknown {
  try {
    rejectUnsafeStat(filePath);
    return parseJsonSafe(readOpenedFile(assertRealpathStable(filePath)));
  } catch (err: unknown) {
    rethrowMasked(err);
  }
}
