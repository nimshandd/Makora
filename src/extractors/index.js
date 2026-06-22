// ============================================================
// MarkOra — Unified extraction layer
//
// This is the single entry point the UI uses. It:
//   1. Detects the file type (magic bytes + extension).
//   2. Picks the right extractor.
//   3. Wraps the call with timing, progress throttling, and a
//      uniform error contract.
//   4. Returns a MarkOraDoc.
//
// Adding a new format = register an extractor here and add it to
// FileType detection. The UI never needs to change.
// ============================================================

import { detectFileType, assertSize, FileType } from '../utils/filetype.js';
import { MarkOraError, ErrorCode } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import { extractPdf } from './pdf-extractor.js';
import { extractPptx } from './pptx-extractor.js';

/** @type {Record<string, {extract: Function, label: string}>} */
const REGISTRY = {
  [FileType.PDF]: { extract: extractPdf, label: 'PDF' },
  [FileType.PPTX]: { extract: extractPptx, label: 'PowerPoint' },
};

/**
 * Convert a File into a MarkOraDoc.
 *
 * @param {File} file
 * @param {(pct:number, detail:string)=>void} [onProgress]
 * @returns {Promise<MarkOraDoc>}
 */
export async function extractDocument(file, onProgress) {
  if (!file) throw new MarkOraError(ErrorCode.UNKNOWN, 'No file provided.');
  assertSize(file);

  const t0 = performance.now();
  log.info(`extractDocument: ${file.name} (${file.size} bytes)`);

  // Detect type — this is async (reads magic bytes).
  const type = await detectFileType(file);
  const entry = REGISTRY[type];
  if (!entry) {
    throw new MarkOraError(
      ErrorCode.UNSUPPORTED_TYPE,
      `Unsupported file type. MarkOra supports .pdf and .pptx files. Detected type: ${type || 'unknown'}.`
    );
  }

  // Throttle progress so we don't re-render the bar 1000× per file.
  let lastPct = -1;
  const throttledProgress = (pct, detail) => {
    if (pct === lastPct) return;
    lastPct = pct;
    try { onProgress?.(pct, detail); } catch (e) { log.warn('progress callback threw', e); }
  };
  // Initial signal so the UI shows activity even before the first page.
  throttledProgress(0, `Reading ${entry.label} file…`);

  let doc;
  try {
    doc = await entry.extract(file, throttledProgress);
  } catch (e) {
    if (e instanceof MarkOraError) throw e;
    throw MarkOraError.wrap(e, ErrorCode.PARSE_FAILED);
  }

  throttledProgress(100, 'Done');
  const dt = (performance.now() - t0).toFixed(0);
  log.info(`extractDocument: done in ${dt}ms, ${doc.blocks.length} blocks, ${doc.warnings.length} warnings`);

  return doc;
}

/** List of supported file extensions — used by the drop zone's accept hint. */
export const SUPPORTED_EXTENSIONS = ['.pdf', '.pptx'];

/** True if the given file is plausibly supported. Used for drag-over validation. */
export function isLikelySupported(file) {
  if (!file) return false;
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.pdf') || name.endsWith('.pptx')) return true;
  // Magic-byte sniff via type
  if (file.type === 'application/pdf') return true;
  if (file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') return true;
  return false;
}
