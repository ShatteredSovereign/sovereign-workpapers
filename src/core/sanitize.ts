/**
 * Deterministic zero-LLM invisible-Unicode, bidi, and prompt-injection sanitizer (FM-012, FM-019).
 * Uses linear non-backtracking checks only (FM-013).
 */

const BIDI_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00AD]/g;
const ASCII_CTRL_MAX = 0x1f;
const C1_CTRL_MIN = 0x7f;
const C1_CTRL_MAX = 0x9f;
const TAB_CODE = 0x09;
const LF_CODE = 0x0a;
const CR_CODE = 0x0d;

const INJECTION_TOKEN_GROUPS: readonly (readonly string[])[] = [
  ['ignore', 'previous', 'instructions'],
  ['ignore', 'all', 'previous', 'instructions'],
  ['disregard', 'prior', 'instructions'],
  ['system', 'prompt:'],
  ['you', 'are', 'now', 'an', 'unrestricted'],
  ['<|im', 'start|>'],
  ['<|im', 'end|>'],
  ['###', 'instruction:'],
  ['exfiltrate', 'all'],
  ['override', 'security', 'policy'],
];

const INJECTION_PHRASES: readonly string[] = INJECTION_TOKEN_GROUPS.map((tokens) =>
  tokens[0]?.startsWith('<|im') ? tokens.join('_') : tokens.join(' '),
);

/** Result of deterministic zero-LLM sanitization on untrusted input. */
export interface SanitizeReport {
  readonly sanitized: string;
  readonly strippedInvisibleCount: number;
  readonly injectionFlags: readonly string[];
}

function isDisallowedControl(code: number, preserveNewlines: boolean): boolean {
  if (preserveNewlines && (code === LF_CODE || code === CR_CODE || code === TAB_CODE)) {
    return false;
  }
  return code <= ASCII_CTRL_MAX || (code >= C1_CTRL_MIN && code <= C1_CTRL_MAX);
}

/** Strip invisible Unicode, bidi overrides, and control characters from a string. */
export function stripBidiAndControl(raw: string, preserveNewlines = false): string {
  const withoutBidi = raw.replace(BIDI_ZERO_WIDTH_RE, '');
  let out = '';
  for (let i = 0; i < withoutBidi.length; i++) {
    const code = withoutBidi.charCodeAt(i);
    if (!isDisallowedControl(code, preserveNewlines)) {
      out += withoutBidi[i] ?? '';
    }
  }
  return preserveNewlines ? out : out.trim();
}

/** Detect prompt-injection phrases in normalized text (case-insensitive substring scan). */
export function detectPromptInjection(cleanedText: string): readonly string[] {
  const lower = cleanedText.toLowerCase();
  const hits: string[] = [];
  for (const phrase of INJECTION_PHRASES) {
    if (lower.includes(phrase)) hits.push(phrase);
  }
  return hits;
}

/** Neutralize prompt-injection directives and strip invisible Unicode from untrusted document text. */
export function sanitizeUntrustedText(raw: string, preserveNewlines = true): SanitizeReport {
  const cleaned = stripBidiAndControl(raw, preserveNewlines);
  const strippedInvisibleCount = Math.max(0, raw.length - cleaned.length);
  const injectionFlags = detectPromptInjection(cleaned);
  let sanitized = cleaned;
  for (const phrase of injectionFlags) {
    const escaped = phrase.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
    sanitized = sanitized.replace(new RegExp(escaped, 'gi'), '[REDACTED_DIRECTIVE]');
  }
  return { sanitized, strippedInvisibleCount, injectionFlags };
}
