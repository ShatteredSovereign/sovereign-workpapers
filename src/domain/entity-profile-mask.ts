/**
 * EIN/TIN masking for sovereign.entity-profile.v1 errors, summaries, and logs.
 * Display form is always **-***XXXX (last four digits).
 */

const EIN_DASHED_RE = /\b\d{2}-\d{7}\b/g;
const SSN_DASHED_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const NINE_DIGIT_RE = /\b\d{9}\b/g;
const LAST4 = 4;
const MASK_PREFIX = '**-***';
const MASK_EMPTY = '**-*******';

function resetGlobal(pattern: RegExp): void {
  pattern.lastIndex = 0;
}

function hasRawTin(text: string): boolean {
  resetGlobal(EIN_DASHED_RE);
  resetGlobal(SSN_DASHED_RE);
  resetGlobal(NINE_DIGIT_RE);
  return EIN_DASHED_RE.test(text) || SSN_DASHED_RE.test(text) || NINE_DIGIT_RE.test(text);
}

/** Mask an EIN/TIN to **-***XXXX using the last four digits. */
export function maskEinTin(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < LAST4) return MASK_EMPTY;
  return MASK_PREFIX + digits.slice(-LAST4);
}

/** Replace hyphenated and 9-digit TIN patterns in free text. */
export function maskProfileText(raw: string): string {
  return raw
    .replace(EIN_DASHED_RE, (match) => maskEinTin(match))
    .replace(SSN_DASHED_RE, (match) => maskEinTin(match))
    .replace(NINE_DIGIT_RE, (match) => maskEinTin(match));
}

/** Mask text and collapse any residual raw TIN to a generic failure string. */
export function maskedProfileMessage(raw: string): string {
  const masked = maskProfileText(raw);
  return hasRawTin(masked) ? 'Invalid entity-profile' : masked;
}
