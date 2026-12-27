/**
 * EIN / TIN parse, normalize, and fail-closed masked errors.
 */
import { fail } from '../core/index.ts';
import { maskEinTin } from './entity-profile-mask.ts';

const EIN_HYPHENATED = /^\d{2}-\d{7}$/;
const EIN_DIGITS = /^\d{9}$/;

function invalidEin(label: string, raw: string): never {
  fail('INVALID_INPUT', 'entity-profile.json ' + label + ' is invalid (' + maskEinTin(raw) + ').');
}

/** Normalizes a present EIN/TIN to `XX-XXXXXXX`. Empty stays empty. */
export function parseProfileEin(raw: string, label: string): string {
  const value = raw.trim();
  if (value.length === 0) return '';
  if (!EIN_HYPHENATED.test(value) && !EIN_DIGITS.test(value)) invalidEin(label, value);
  const digits = value.replaceAll('-', '');
  return digits.slice(0, 2) + '-' + digits.slice(2);
}

/** True when two EIN spellings normalize to the same identifier. */
export function sameProfileEin(left: string, right: string): boolean {
  if (left.trim().length === 0 && right.trim().length === 0) return true;
  try {
    return parseProfileEin(left, 'ein') === parseProfileEin(right, 'ein');
  } catch {
    return left.trim() === right.trim();
  }
}
