// ============================================================
// MarkOra — File-type detection & size helpers
// Determined from extension first, then from magic bytes for
// robustness (some uploads lose their filename).
// ============================================================

import { MarkOraError, ErrorCode } from './errors.js';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46]; // %PDF
const PKZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04 (also covers .pptx, .docx, .xlsx)
const PKZIP_EMPTY_MAGIC = [0x50, 0x4b, 0x05, 0x06]; // empty zip
const PKZIP_SPANNING_MAGIC = [0x50, 0x4b, 0x07, 0x08]; // spanning

export const FileType = Object.freeze({
  PDF: 'pdf',
  PPTX: 'pptx',
  UNKNOWN: 'unknown',
});

const EXT_MAP = {
  pdf: FileType.PDF,
  pptx: FileType.PPTX,
};

/** Read the first N bytes of a File/Blob as a Uint8Array. */
export async function readHead(blob, n = 8) {
  const slice = blob.slice(0, n);
  const buf = await slice.arrayBuffer();
  return new Uint8Array(buf);
}

function bytesEqual(a, b) {
  if (a.length < b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Detect file type primarily by magic bytes, falling back to extension. */
export async function detectFileType(file) {
  if (!file) throw new MarkOraError(ErrorCode.UNKNOWN, 'No file provided');
  let head;
  try { head = await readHead(file, 8); }
  catch (e) { throw MarkOraError.wrap(e, ErrorCode.CORRUPT); }

  if (bytesEqual(head, PDF_MAGIC)) return FileType.PDF;
  if (bytesEqual(head, PKZIP_MAGIC) ||
      bytesEqual(head, PKZIP_EMPTY_MAGIC) ||
      bytesEqual(head, PKZIP_SPANNING_MAGIC)) {
    // PPTX is a ZIP — but so are DOCX/XLSX. Disambiguate via extension.
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext === 'pptx') return FileType.PPTX;
    // Try a deeper sniff by reading [Content_Types].xml — cheap if already unzipped, but
    // we don't want to do that here. Defer: treat as PPTX only if extension matches.
    if (ext === 'pdf') return FileType.PDF; // extremely unlikely but safe
  }

  // Fallback: extension only.
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (EXT_MAP[ext]) return EXT_MAP[ext];

  return FileType.UNKNOWN;
}

export function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  if (bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  const str = i === 0 ? val.toFixed(0) : val.toFixed(val < 10 ? 1 : 0);
  return `${str} ${units[i]}`;
}

/** Default per-file size guard (browser-local conversion can OOM on very large files). */
export const DEFAULT_MAX_BYTES = 200 * 1024 * 1024; // 200 MB

export function assertSize(file, max = DEFAULT_MAX_BYTES) {
  if (file.size > max) {
    throw new MarkOraError(
      ErrorCode.TOO_LARGE,
      `File is ${(file.size / 1024 / 1024).toFixed(1)} MB. The maximum supported size is ${(max / 1024 / 1024).toFixed(0)} MB.`
    );
  }
  if (file.size === 0) {
    throw new MarkOraError(ErrorCode.EMPTY);
  }
}

/** Get a clean base name (no extension) for default download filenames. */
export function baseName(filename) {
  if (!filename) return 'converted';
  const slash = Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\'));
  const leaf = slash >= 0 ? filename.slice(slash + 1) : filename;
  const dot = leaf.lastIndexOf('.');
  return dot > 0 ? leaf.slice(0, dot) : leaf;
}
