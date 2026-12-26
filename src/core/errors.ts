/**
 * Structured error types for sovereign-workpapers.
 */

/** Machine-readable error codes emitted across domain, security, and CLI boundaries. */
export type WorkpapersErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_MONEY'
  | 'INVALID_DECIMAL'
  | 'DOI_SUM_MISMATCH'
  | 'UNAUTHORIZED'
  | 'ACL_DENIED'
  | 'DROP_EXPIRED'
  | 'DROP_AUTH_FAILED'
  | 'DROP_TAMPERED'
  | 'PATH_TRAVERSAL'
  | 'SYMLINK_REJECTED'
  | 'FILE_TOO_LARGE'
  | 'NOT_FOUND'
  | 'IO_ERROR'
  | 'SHEET_NOT_FOUND'
  | 'SHEET_CONFLICT'
  | 'SHEET_LOCKED'
  | 'SHEET_LIMIT'
  | 'SHEET_SCHEMA_UNSUPPORTED'
  | 'SHEET_DUPLICATE_TITLE'
  | 'IMPORT_REJECTED'
  | 'AJE_UNBALANCED'
  | 'CSV_MALFORMED'
  | 'TB_UNBALANCED'
  | 'BROKEN_XREF'
  | 'SIGNOFF_BLOCKED'
  | 'UNMAPPED_ACCOUNTS'
  | 'DUPLICATE_MAPPING'
  | 'ENGAGEMENT_LOCKED'
  | 'ARCHIVE_TAMPERED'
  | 'PII_UNMASKED'
  | 'SCHEMA_MISMATCH';

/** Domain error carrying a stable machine-readable code. */
export class WorkpapersError extends Error {
  readonly code: WorkpapersErrorCode;

  constructor(code: WorkpapersErrorCode, message: string) {
    super(message);
    this.name = 'WorkpapersError';
    this.code = code;
  }
}

/** Throw a typed WorkpapersError. */
export function fail(code: WorkpapersErrorCode, message: string): never {
  throw new WorkpapersError(code, message);
}
