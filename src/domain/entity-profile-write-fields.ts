/**
 * Identity and tax-id writers for shared entity-profile.json documents.
 * Unknown keys stay untouched. entityType spelling is preserved unless edited.
 */
import { sameProfileEin } from './entity-profile-ein.ts';
import { sameEntityType } from './entity-profile-kind.ts';
import type { EntityProfile, EntityProfileDisk } from './entity-profile-types.ts';

function diskString(disk: EntityProfileDisk, key: string): string {
  const raw = disk[key];
  return typeof raw === 'string' ? raw : '';
}

function unchangedOrEmpty(next: string, previous: string): boolean {
  return next.length === 0 || next === previous;
}

/** Writes `next` only when the on-disk value actually changed. */
export function putIfChanged(disk: EntityProfileDisk, key: string, next: string, previous: string): void {
  if (disk[key] === undefined && unchangedOrEmpty(next, previous)) return;
  if (next === previous) return;
  disk[key] = next;
}

/** Writes EIN/TIN only when the normalized identifier changed. */
export function writeEin(disk: EntityProfileDisk, next: string | undefined, key: 'ein' | 'tin'): void {
  const previous = diskString(disk, key);
  const value = next ?? '';
  if (sameProfileEin(previous, value) && previous.length > 0) return;
  if (value.length === 0) return;
  disk[key] = value;
}

function nextEntityTypeSpelling(previous: string, raw: string, canonical: string): string {
  if (previous.length === 0 && canonical.length > 0) return canonical;
  return raw;
}

/** Preserves another module's entityType spelling unless the user edited the field. */
export function writeEntityType(disk: EntityProfileDisk, profile: EntityProfile): void {
  const previous = diskString(disk, 'entityType');
  const raw = profile.entityTypeRaw ?? '';
  if (raw.length === 0) return;
  if (sameEntityType(previous, raw) && previous.length > 0) return;
  disk['entityType'] = nextEntityTypeSpelling(previous, raw, profile.entityType ?? '');
}

/** Writes optional companyId / clientId without requiring companyId. */
export function writeOptionalIds(disk: EntityProfileDisk, profile: EntityProfile): void {
  putIfChanged(disk, 'companyId', profile.companyId ?? '', diskString(disk, 'companyId').trim());
  putIfChanged(disk, 'clientId', profile.clientId ?? '', diskString(disk, 'clientId').trim());
}

/** Writes state when the validated profile carries one. */
export function writeProfileState(disk: EntityProfileDisk, profile: EntityProfile): void {
  if (profile.state === undefined) return;
  putIfChanged(disk, 'state', profile.state, diskString(disk, 'state').trim().toUpperCase());
}
