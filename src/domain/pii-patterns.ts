/**
 * Linear PII / TIN / bank-number patterns used by archive masking and verification.
 * Patterns stay non-backtracking (FM-013). Key matching is case-insensitive and ignores `_`/`-`.
 */

/** US SSN with dashes. */
export const SSN_DASHED_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
/** US SSN with spaces. */
export const SSN_SPACED_RE = /\b\d{3} \d{2} \d{4}\b/g;
/** US EIN / TIN with dash. */
export const EIN_DASHED_RE = /\b\d{2}-\d{7}\b/g;
/** US EIN / TIN with space. */
export const EIN_SPACED_RE = /\b\d{2} \d{7}\b/g;
/** Unlabeled 9-digit SSN/EIN/TIN runs. */
export const NINE_DIGIT_RE = /\b\d{9}\b/g;
/** Labeled bank routing / ABA numbers. */
export const ROUTING_LABELED_RE = /\b(?:routing|aba|rtn)(?:\s*(?:number|no|#))?[:\s#-]*\d{9}\b/gi;
/** Labeled bank account numbers. */
export const ACCOUNT_LABELED_RE = /\b(?:account|acct)(?:\s*(?:number|no|#))?[:\s#-]*\d{4,17}\b/gi;
/** Labeled TIN values that are not already dashed EINs. */
export const TIN_LABELED_RE = /\b(?:tin|ein|ssn)[:\s#-]*\d{2}-?\d{7}\b/gi;

/** Replacement tokens written into masked archives. */
export const MASK_SSN = '***-**-****';
export const MASK_EIN = '**-*******';
export const MASK_ROUTING = '[MASKED_ROUTING]';
export const MASK_ACCOUNT = '[MASKED_ACCOUNT]';
export const MASK_TIN = '[MASKED_TIN]';

/** Sensitive field kinds recognized after key normalization. */
export type SensitiveKeyKind = 'ssn' | 'ein' | 'tin' | 'routing' | 'account';

const SSN_KEYS: ReadonlySet<string> = new Set(['ssn', 'socialsecurity', 'socialsecuritynumber']);
const EIN_KEYS: ReadonlySet<string> = new Set(['ein', 'fein', 'taxid', 'taxidnumber']);
const TIN_KEYS: ReadonlySet<string> = new Set(['tin', 'itin']);
const ROUTING_KEYS: ReadonlySet<string> = new Set([
  'routing', 'routingnumber', 'routingno', 'aba', 'abanumber', 'abarouting', 'abaroutingnumber',
  'rtn', 'rtnnumber', 'bankrouting', 'bankroutingnumber',
]);
const ACCOUNT_KEYS: ReadonlySet<string> = new Set([
  'account', 'acct', 'acctno', 'acctnumber', 'accountno', 'accountnumber',
  'bankaccount', 'bankaccountnumber', 'bankacct', 'bankacctno', 'bankacctnumber',
]);
const MASK_TOKENS: ReadonlySet<string> = new Set([MASK_SSN, MASK_EIN, MASK_ROUTING, MASK_ACCOUNT, MASK_TIN]);

function hasMatch(pattern: RegExp, text: string): boolean {
  pattern.lastIndex = 0;
  const hit = pattern.test(text);
  pattern.lastIndex = 0;
  return hit;
}

/** Normalize a JSON key for case-insensitive bank/TIN matching. */
export function normalizePiiKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

/** Classify a JSON key as SSN, EIN, TIN, routing, or bank account. */
export function classifySensitiveKey(key: string): SensitiveKeyKind | undefined {
  const norm = normalizePiiKey(key);
  if (SSN_KEYS.has(norm)) return 'ssn';
  if (EIN_KEYS.has(norm)) return 'ein';
  if (TIN_KEYS.has(norm)) return 'tin';
  if (ROUTING_KEYS.has(norm)) return 'routing';
  if (ACCOUNT_KEYS.has(norm)) return 'account';
  return undefined;
}

function textHasUnmaskedTin(text: string): boolean {
  return (
    hasMatch(SSN_DASHED_RE, text) ||
    hasMatch(SSN_SPACED_RE, text) ||
    hasMatch(EIN_DASHED_RE, text) ||
    hasMatch(EIN_SPACED_RE, text) ||
    hasMatch(NINE_DIGIT_RE, text) ||
    hasMatch(TIN_LABELED_RE, text)
  );
}

/** True when text still contains an unmasked sensitive pattern. */
export function textHasUnmaskedPii(text: string): boolean {
  if (MASK_TOKENS.has(text)) return false;
  if (textHasUnmaskedTin(text)) return true;
  return hasMatch(ROUTING_LABELED_RE, text) || hasMatch(ACCOUNT_LABELED_RE, text);
}

function maskTokenFor(kind: SensitiveKeyKind): string {
  if (kind === 'ssn') return MASK_SSN;
  if (kind === 'routing') return MASK_ROUTING;
  if (kind === 'account') return MASK_ACCOUNT;
  if (kind === 'tin') return MASK_TIN;
  return MASK_EIN;
}

/** Mask a value that sits under a sensitive key, including numbers and arrays. */
export function maskSensitiveKeyedValue(kind: SensitiveKeyKind, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => maskSensitiveKeyedValue(kind, item));
  if (typeof value === 'number' && Number.isFinite(value)) return maskTokenFor(kind);
  if (typeof value === 'string') return MASK_TOKENS.has(value) ? value : maskTokenFor(kind);
  return value;
}

/** True when a keyed value still holds an unmasked routing, account, or TIN. */
export function keyedValueHasUnmaskedPii(kind: SensitiveKeyKind, value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => keyedValueHasUnmaskedPii(kind, item));
  if (typeof value === 'number' && Number.isFinite(value)) return true;
  if (typeof value !== 'string') return false;
  if (MASK_TOKENS.has(value)) return false;
  return value.trim().length > 0;
}

/** Mask SSNs, EINs/TINs, and labeled bank routing/account numbers in one string. */
export function maskSensitiveText(text: string): string {
  if (MASK_TOKENS.has(text)) return text;
  return text
    .replace(SSN_DASHED_RE, MASK_SSN)
    .replace(SSN_SPACED_RE, MASK_SSN)
    .replace(EIN_DASHED_RE, MASK_EIN)
    .replace(EIN_SPACED_RE, MASK_EIN)
    .replace(TIN_LABELED_RE, MASK_TIN)
    .replace(ROUTING_LABELED_RE, MASK_ROUTING)
    .replace(ACCOUNT_LABELED_RE, MASK_ACCOUNT)
    .replace(NINE_DIGIT_RE, MASK_TIN);
}
