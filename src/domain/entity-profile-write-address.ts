/**
 * Address, alias, fiscal-year, and accounting writers for entity-profile.json.
 */
import { addressTextOf, parseProfileAddress } from './entity-profile-address.ts';
import type { EntityProfile, EntityProfileDisk } from './entity-profile-types.ts';
import { putIfChanged } from './entity-profile-write-fields.ts';

function diskString(disk: EntityProfileDisk, key: string): string {
  const raw = disk[key];
  return typeof raw === 'string' ? raw : '';
}

function sameDiskAddress(current: unknown, addressText: string): boolean {
  if (typeof current === 'string') return current.trim() === addressText;
  if (typeof current !== 'object' || current === null) return false;
  return addressTextOf(parseProfileAddress(current)) === addressText;
}

/** Preserves a string or object address unless the displayed text changed. */
export function writeAddress(disk: EntityProfileDisk, profile: EntityProfile): void {
  const current = disk['address'];
  if (current === undefined && profile.addressText.length === 0) return;
  if (sameDiskAddress(current, profile.addressText)) return;
  disk['address'] = profile.disk['address'] ?? profile.address;
}

/** Writes a canonical field and keeps a matching legacy alias in sync. */
export function writeAliased(disk: EntityProfileDisk, canonical: string, alias: string, next: string): void {
  const previous = diskString(disk, canonical).trim() || diskString(disk, alias).trim();
  if (next === previous) return;
  if (next.length === 0 && previous.length === 0) return;
  disk[canonical] = next;
  if (disk[alias] !== undefined) disk[alias] = next;
}

/** Leaves fiscalYearStart untouched and avoids inventing a default fiscalYearEnd. */
export function writeFiscalYearEnd(disk: EntityProfileDisk, profile: EntityProfile): void {
  const missingEnd = disk['fiscalYearEnd'] === undefined;
  if (missingEnd && (disk['fiscalYearStart'] !== undefined || profile.fiscalYearEnd === '12-31')) return;
  putIfChanged(disk, 'fiscalYearEnd', profile.fiscalYearEnd, diskString(disk, 'fiscalYearEnd'));
}

/** Writes accountingMethod without rewriting an untouched accountingBasis alias. */
export function writeAccounting(disk: EntityProfileDisk, profile: EntityProfile): void {
  if (disk['accountingMethod'] === undefined && disk['accountingBasis'] === undefined && profile.accountingMethod === 'accrual') {
    return;
  }
  writeAliased(disk, 'accountingMethod', 'accountingBasis', profile.accountingMethod);
}
