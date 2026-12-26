/**
 * Linear PII / TIN / bank-number patterns used by archive masking and verification.
 * Patterns stay non-backtracking (FM-013).
 */

/** US SSN with dashes. */
export const SSN_DASHED_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
/** US EIN / TIN with dash. */
export const EIN_DASHED_RE = /\b\d{2}-\d{7}\b/g;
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

/** True when text still contains an unmasked sensitive pattern. */
export function textHasUnmaskedPii(text: string): boolean {
  return (
    hasMatch(SSN_DASHED_RE, text) ||
    hasMatch(EIN_DASHED_RE, text) ||
    hasMatch(ROUTING_LABELED_RE, text) ||
    hasMatch(ACCOUNT_LABELED_RE, text) ||
    hasMatch(TIN_LABELED_RE, text)
  );
}

function hasMatch(pattern: RegExp, text: string): boolean {
  pattern.lastIndex = 0;
  const hit = pattern.test(text);
  pattern.lastIndex = 0;
  return hit;
}

/** Mask SSNs, EINs/TINs, and labeled bank routing/account numbers in one string. */
export function maskSensitiveText(text: string): string {
  return text
    .replace(SSN_DASHED_RE, MASK_SSN)
    .replace(EIN_DASHED_RE, MASK_EIN)
    .replace(TIN_LABELED_RE, MASK_TIN)
    .replace(ROUTING_LABELED_RE, MASK_ROUTING)
    .replace(ACCOUNT_LABELED_RE, MASK_ACCOUNT);
}
