// ============================================================
// MarkOra — Error taxonomy
// All extractor failures are wrapped in MarkOraError so the UI
// can present a friendly message and a recoverable category.
// ============================================================

export const ErrorCode = Object.freeze({
  UNKNOWN: 'unknown',
  UNSUPPORTED_TYPE: 'unsupported_type',
  PARSE_FAILED: 'parse_failed',
  ENCRYPTED: 'encrypted',
  EMPTY: 'empty',
  CORRUPT: 'corrupt',
  TOO_LARGE: 'too_large',
  NETWORK: 'network',
  LIBRARY_MISSING: 'library_missing',
  ABORTED: 'aborted',
});

const FRIENDLY = {
  [ErrorCode.UNKNOWN]: 'An unexpected error occurred.',
  [ErrorCode.UNSUPPORTED_TYPE]: 'This file type is not supported. Please use a .pdf or .pptx file.',
  [ErrorCode.PARSE_FAILED]: 'The file could not be parsed. It may be corrupted or use an unsupported format variant.',
  [ErrorCode.ENCRYPTED]: 'This file is password-protected. MarkOra cannot read encrypted files.',
  [ErrorCode.EMPTY]: 'The file appears to be empty.',
  [ErrorCode.CORRUPT]: 'The file appears to be corrupted.',
  [ErrorCode.TOO_LARGE]: 'This file is too large to process in the browser.',
  [ErrorCode.NETWORK]: 'A network error occurred while loading a library.',
  [ErrorCode.LIBRARY_MISSING]: 'A required library failed to load. Please reload the extension.',
  [ErrorCode.ABORTED]: 'The conversion was cancelled.',
};

export class MarkOraError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message || FRIENDLY[code] || FRIENDLY[ErrorCode.UNKNOWN]);
    this.name = 'MarkOraError';
    this.code = code;
    this.cause = cause;
    if (cause && cause.stack) this.stack = cause.stack;
  }

  static friendly(code) { return FRIENDLY[code] || FRIENDLY[ErrorCode.UNKNOWN]; }

  static wrap(err, code = ErrorCode.UNKNOWN, message = null) {
    if (err instanceof MarkOraError) return err;
    return new MarkOraError(code, message || err?.message || FRIENDLY[code], { cause: err });
  }
}

/** Detect encrypted-PDF errors thrown by PDF.js. */
export function classifyPdfError(err) {
  const msg = (err && (err.message || String(err))).toLowerCase();
  if (!msg) return ErrorCode.PARSE_FAILED;
  if (msg.includes('password') || msg.includes('encrypted')) return ErrorCode.ENCRYPTED;
  if (msg.includes('invalid pdf') || msg.includes('header')) return ErrorCode.CORRUPT;
  return ErrorCode.PARSE_FAILED;
}

/** Detect OOXML / zip errors thrown by JSZip. */
export function classifyZipError(err) {
  const msg = (err && (err.message || String(err))).toLowerCase();
  if (!msg) return ErrorCode.PARSE_FAILED;
  if (msg.includes('encrypted') || msg.includes('password')) return ErrorCode.ENCRYPTED;
  if (msg.includes('can\'t find end of central directory') || msg.includes('corrupt')) return ErrorCode.CORRUPT;
  return ErrorCode.PARSE_FAILED;
}
