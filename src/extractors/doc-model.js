// ============================================================
// MarkOra — Document model
// The unified intermediate representation that BOTH the PDF and
// PPTX extractors emit. The Markdown engine consumes it.
//
// Design goals:
//   - Lossless enough to produce clean Markdown.
//   - Simple enough that adding a new extractor (docx, epub…) is
//     just "produce this shape".
//   - Carries provenance metadata (page numbers, slide numbers)
//     so the Markdown engine can decide whether to expose it.
// ============================================================

/**
 * @typedef {Object} DocMeta
 * @property {string}   [title]       Document title (from PDF metadata or PPTX core props).
 * @property {string}   [author]
 * @property {string}   [subject]
 * @property {string}   [creator]
 * @property {string}   [producer]
 * @property {string}   [created]     ISO date string if available.
 * @property {string}   [modified]
 * @property {number}   [pageCount]   For PDF.
 * @property {number}   [slideCount]  For PPTX.
 * @property {'pdf'|'pptx'} source
 */

/**
 * @typedef {Object} Block
 * @property {'heading'|'paragraph'|'list'|'code'|'table'|'image'|'hr'|'quote'|'page-break'}
 *   type
 * @property {number}  [level]         Heading level 1–6.
 * @property {string}  [text]          Plain text content (paragraph/heading/list-item).
 * @property {boolean} [ordered]       For lists.
 * @property {string[]} [items]        For lists (each item may contain inline markdown).
 * @property {string}  [language]      For code blocks.
 * @property {string[][]} [rows]       For tables (header row first).
 * @property {boolean} [hasHeader]     For tables.
 * @property {string}  [alt]           For images.
 * @property {string}  [src]           For images (data URL or external).
 * @property {string}  [caption]       For images.
 * @property {number}  [page]          Page number this block came from (PDF).
 * @property {number}  [slide]         Slide number this block came from (PPTX).
 * @property {string}  [notes]         Speaker notes attached to a slide heading (PPTX).
 */

/**
 * @typedef {Object} MarkOraDoc
 * @property {DocMeta}     meta
 * @property {Block[]}     blocks
 * @property {string[]}    [warnings]   Non-fatal issues the UI may surface.
 */

/** Factory: create an empty document with the given source kind. */
export function createDoc(source) {
  return { meta: { source }, blocks: [], warnings: [] };
}

/** Push a block onto the document. Returns the block for chaining. */
export function pushBlock(doc, block) {
  doc.blocks.push(block);
  return block;
}

/** Push a warning (collected, surfaced by the UI later). */
export function pushWarning(doc, message) {
  if (typeof message === 'string' && message.trim()) {
    doc.warnings.push(message);
  }
}
