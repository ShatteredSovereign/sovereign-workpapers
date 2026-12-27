/**
 * Canonical entityType normalization for sovereign.entity-profile.v1.
 * Normalization is in-memory only; disk spelling is preserved on write.
 */
import { fail } from '../core/index.ts';
import type { EntityType } from './entity-profile-types.ts';

const ALIASES: ReadonlyMap<string, EntityType> = new Map([
  ['smllc', 'smllc'], ['llc', 'smllc'], ['llc_single', 'smllc'],
  ['single_member_llc', 'smllc'], ['single_member', 'smllc'], ['disregarded_entity', 'smllc'],
  ['llc_multi', 'llc_multi'], ['multi_member_llc', 'llc_multi'], ['llc_partnership', 'llc_multi'],
  ['s_corp', 's_corp'], ['scorp', 's_corp'], ['s_corporation', 's_corp'],
  ['c_corp', 'c_corp'], ['ccorp', 'c_corp'], ['c_corporation', 'c_corp'], ['corporation', 'c_corp'],
  ['sole_prop', 'sole_prop'], ['sole_proprietor', 'sole_prop'], ['sole_proprietorship', 'sole_prop'],
  ['partnership', 'partnership'], ['nonprofit', 'nonprofit'], ['trust', 'trust'],
  ['individual', 'individual'], ['estate', 'estate'],
]);

/** Normalizes trim / lowercase / hyphen-or-space to underscore. */
export function normalizeEntityTypeToken(raw: string): string {
  return raw.trim().toLowerCase().replaceAll(/[-\s]+/g, '_');
}

/** Maps a raw entityType token to the canonical enum, or `estate` passthrough. */
export function parseEntityType(raw: string): EntityType | '' {
  if (raw.trim().length === 0) return '';
  const mapped = ALIASES.get(normalizeEntityTypeToken(raw));
  if (mapped === undefined) {
    fail('INVALID_INPUT', 'entity-profile.json entityType is invalid: ' + raw.trim());
  }
  return mapped;
}

/** True when two raw entityType spellings normalize to the same token. */
export function sameEntityType(left: string, right: string): boolean {
  if (left.trim().length === 0 && right.trim().length === 0) return true;
  try {
    return parseEntityType(left) === parseEntityType(right);
  } catch {
    return left.trim() === right.trim();
  }
}
