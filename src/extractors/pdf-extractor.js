// ============================================================
// MarkOra — PDF extractor
//
// Strategy:
//   1. Load the PDF with PDF.js (worker configured separately).
//   2. For each page, use getTextContent() to get all text items
//      with their transform matrices (position + scale).
//   3. Group items into lines by Y coordinate (with tolerance).
//   4. For each line, sort by X, then concatenate items with the
//      right amount of inter-item spacing (heuristic: if gap is
//      large, treat as space).
//   5. Classify each line:
//        - heading: font size > median * 1.2, OR all-caps & short
//        - list-item: starts with -, •, ◦, digit. or letter.
//        - blank: nothing or whitespace
//        - paragraph otherwise
//   6. Merge consecutive paragraph lines that belong to the same
//      logical paragraph (heuristic: similar X start, not separated
//      by a blank line, no heading in between).
//   7. Emit MarkOraDoc blocks.
//
// The implementation is deliberately defensive — PDF text streams
// are messy and every producer (Word, InDesign, LaTeX, scanner OCR)
// behaves slightly differently. Where signals conflict we keep the
// plain-text fallback so the user always gets *something* usable.
// ============================================================

import { createDoc, pushBlock, pushWarning } from './doc-model.js';
import { MarkOraError, ErrorCode, classifyPdfError } from '../utils/errors.js';
import { log } from '../utils/logger.js';

// ---------- Constants ----------
const BULLET_RE = /^\s*(?:[-•◦▪·]|\d+[.)]|[\u0621-\u064Aa-zA-Z][.)])\s+/u;
const NUMBERED_RE = /^\s*(\d+|[a-zA-Z])[.)]\s+/;
const DASH_BULLET_RE = /^\s*[-•◦▪·]\s+/u;
const HR_RE = /^\s*([-=_*•·])\1{4,}\s*$/;
const HEADING_KEYWORDS = /^(chapter|section|appendix|figure|table|step)\b/i;

const FONT_WEIGHT_BOLD = /bold|black|heavy|semibold/i;
const FONT_WEIGHT_LIGHT = /light|thin/i;

/** Configure PDF.js worker. Called once at module load. */
let pdfjsReady = false;
function ensurePdfJs() {
  if (pdfjsReady) return;
  if (typeof window === 'undefined' || !window.pdfjsLib) {
    throw new MarkOraError(ErrorCode.LIBRARY_MISSING, 'PDF.js is not loaded.');
  }
  // In a browser extension, load the worker from the extension bundle.
  // pdf.js 3.x supports workerSrc pointing at a same-origin URL.
  if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.js');
  }
  pdfjsReady = true;
  log.info('PDF.js ready, worker at', window.pdfjsLib.GlobalWorkerOptions.workerSrc);
}

// ---------- Public API ----------

/**
 * Extract a MarkOraDoc from a PDF File/Blob.
 * @param {File|Blob} file
 * @param {(pct:number, detail:string)=>void} [onProgress] 0..100
 * @returns {Promise<MarkOraDoc>}
 */
export async function extractPdf(file, onProgress) {
  ensurePdfJs();
  if (!file || file.size === 0) throw new MarkOraError(ErrorCode.EMPTY);

  let arrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch (e) {
    throw MarkOraError.wrap(e, ErrorCode.CORRUPT);
  }

  let loadingTask;
  let pdf;
  try {
    loadingTask = window.pdfjsLib.getDocument({
      data: arrayBuffer,
      // Disable external fetches — purely local.
      disableAutoFetch: true,
      disableStream: true,
      isEvalSupported: false,
    });
    pdf = await loadingTask.promise;
  } catch (e) {
    throw new MarkOraError(classifyPdfError(e), e?.message, { cause: e });
  }

  const doc = createDoc('pdf');
  try {
    const info = await pdf.getMetadata().catch(() => null);
    if (info?.info) {
      const i = info.info;
      doc.meta.title = i.Title || undefined;
      doc.meta.author = i.Author || undefined;
      doc.meta.subject = i.Subject || undefined;
      doc.meta.creator = i.Creator || undefined;
      doc.meta.producer = i.Producer || undefined;
      if (i.CreationDate) doc.meta.created = pdfDateToIso(i.CreationDate);
      if (i.ModDate) doc.meta.modified = pdfDateToIso(i.ModDate);
    }
  } catch (e) { log.warn('metadata read failed', e); }

  doc.meta.pageCount = pdf.numPages;

  const totalPages = pdf.numPages;
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    let page;
    try {
      page = await pdf.getPage(pageNum);
    } catch (e) {
      pushWarning(doc, `Page ${pageNum} could not be read and was skipped.`);
      log.warn(`page ${pageNum} failed`, e);
      continue;
    }

    let textContent;
    try {
      textContent = await page.getTextContent();
    } catch (e) {
      pushWarning(doc, `Text on page ${pageNum} could not be read.`);
      log.warn(`page ${pageNum} getTextContent failed`, e);
      continue;
    }

    const lines = groupItemsIntoLines(textContent.items, page.view);
    classifyAndEmit(lines, doc, pageNum);

    // Insert a page break marker so the Markdown engine can decide
    // whether to render a horizontal rule between pages.
    if (lines.length > 0) {
      pushBlock(doc, { type: 'page-break', page: pageNum });
    }

    if (onProgress) {
      onProgress(Math.round((pageNum / totalPages) * 100), `Page ${pageNum} of ${totalPages}`);
    }

    // Yield to the UI thread between pages so the progress bar updates.
    if (pageNum % 2 === 0) await yieldToUi();
  }

  // If we extracted essentially nothing, warn — likely a scanned PDF.
  const totalChars = doc.blocks.reduce((n, b) => n + (b.text?.length || 0), 0);
  if (totalChars < 20) {
    pushWarning(doc, 'Almost no text was found — this may be a scanned PDF. OCR is not supported.');
  }

  try { pdf.cleanup?.(); pdf.destroy?.(); } catch {}
  return doc;
}

// ---------- Line grouping ----------

/**
 * Group text items into visual lines by Y coordinate.
 * Each line is sorted by X and returned as { y, xMin, items: [...] }.
 */
function groupItemsIntoLines(items, pageView) {
  if (!items || items.length === 0) return [];

  // PDF.js Y is from bottom; we want top-down ordering for emission.
  // pageView is [x1, y1, x2, y2] where y2 is the top of the page.
  const pageTop = pageView ? pageView[3] : 0;

  const lines = [];
  const tolerance = 3; // px — items within this Y band are the same line

  for (const item of items) {
    if (!item.str || !item.transform) continue;
    // transform = [a, b, c, d, e, f]; (e, f) is the position; d is vertical scale (font height-ish).
    const t = item.transform;
    const x = t[4];
    const y = t[5];
    const fontSize = Math.hypot(t[2], t[3]) || Math.abs(t[0]) || 10;
    const height = Math.abs(t[3]) || fontSize;

    // Skip pure whitespace-only items but keep them for spacing if they carry width.
    const text = item.str;

    // Find an existing line that matches this Y (within tolerance).
    let line = null;
    for (const l of lines) {
      if (Math.abs(l.y - y) <= tolerance + height * 0.25) { line = l; break; }
    }
    if (!line) {
      line = { y, xMin: x, xMax: x + (item.width || 0), items: [] };
      lines.push(line);
    }
    line.items.push({ text, x, width: item.width || 0, fontSize, height, fontName: item.fontName || '' });
    line.xMin = Math.min(line.xMin, x);
    line.xMax = Math.max(line.xMax, x + (item.width || 0));
  }

  // Sort lines top-to-bottom (largest Y first because PDF Y grows upward).
  lines.sort((a, b) => b.y - a.y);
  // Within each line, sort items left-to-right.
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);

  return lines;
}

// ---------- Classification & emission ----------

/**
 * Compute the median font size across all lines, used as the
 * "body text" reference for heading detection.
 */
function medianFontSize(lines) {
  const sizes = [];
  for (const l of lines) for (const it of l.items) sizes.push(it.fontSize);
  if (sizes.length === 0) return 10;
  sizes.sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)] || 10;
}

function lineText(line) {
  if (!line.items.length) return '';
  let out = '';
  for (let i = 0; i < line.items.length; i++) {
    const it = line.items[i];
    if (i > 0) {
      const prev = line.items[i - 1];
      const gap = it.x - (prev.x + prev.width);
      // If there's a meaningful gap AND the previous item didn't already end with a space, add one.
      if (gap > 1 && !out.endsWith(' ') && !it.text.startsWith(' ')) {
        out += ' ';
      }
    }
    out += it.text;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Emit blocks for the given lines into the doc.
 */
function classifyAndEmit(lines, doc, pageNum) {
  if (lines.length === 0) return;

  const median = medianFontSize(lines);

  // First pass: classify each line.
  const classified = lines.map((line) => {
    const text = lineText(line);
    const maxFont = line.items.reduce((m, it) => Math.max(m, it.fontSize), 0);
    const avgFont = line.items.reduce((s, it) => s + it.fontSize, 0) / Math.max(1, line.items.length);
    const allBold = line.items.length > 0 && line.items.every(it => FONT_WEIGHT_BOLD.test(it.fontName || ''));
    const indentPx = line.xMin;

    let kind = 'paragraph';
    let level = 0;

    if (HR_RE.test(text)) {
      kind = 'hr';
    } else if (!text) {
      kind = 'blank';
    } else if (maxFont >= median * 1.45 || avgFont >= median * 1.4) {
      kind = 'heading';
      level = maxFont >= median * 1.9 ? 1 : maxFont >= median * 1.65 ? 2 : 3;
    } else if (allBold && text.length < 80 && !/[.;:]$/.test(text)) {
      kind = 'heading';
      level = 3;
    } else if (DASH_BULLET_RE.test(text)) {
      kind = 'list-item';
    } else if (NUMBERED_RE.test(text)) {
      kind = 'list-item';
      level = -1; // marker for ordered
    }
    return { line, text, kind, level, maxFont, allBold, indentPx };
  });

  // Second pass: merge consecutive paragraph lines into one paragraph
  // when they look like a wrapped paragraph (no blank line between, similar indent).
  const merged = [];
  let i = 0;
  while (i < classified.length) {
    const c = classified[i];
    if (c.kind !== 'paragraph') { merged.push(c); i++; continue; }

    // Collect a run of paragraph lines that should be joined.
    const run = [c];
    let j = i + 1;
    while (j < classified.length) {
      const next = classified[j];
      if (next.kind !== 'paragraph') break;
      if (next.kind === 'blank') break;
      // Indent must be similar (within ~10px) AND the previous line must not end
      // with a sentence terminator followed by a capital — that hints at a new para.
      const indentClose = Math.abs(next.indentPx - c.indentPx) < 12;
      const prevEndsSentence = /[.!?:]$/.test(run[run.length - 1].text);
      const nextStartsCapital = /^[A-Z“"‘(]/.test(next.text);
      if (!indentClose) break;
      if (prevEndsSentence && nextStartsCapital) break;
      run.push(next);
      j++;
    }
    const combinedText = run.map(r => r.text).join(' ').replace(/\s+/g, ' ').trim();
    merged.push({ ...c, text: combinedText, kind: 'paragraph' });
    i = j;
  }

  // Third pass: group consecutive list items into a single list block.
  const final = [];
  i = 0;
  while (i < merged.length) {
    const c = merged[i];
    if (c.kind === 'list-item') {
      const ordered = c.level === -1 || NUMBERED_RE.test(c.text);
      const items = [];
      while (i < merged.length && merged[i].kind === 'list-item') {
        let t = merged[i].text.replace(DASH_BULLET_RE, '').replace(NUMBERED_RE, '').trim();
        items.push(t);
        i++;
      }
      final.push({ type: 'list', ordered, items, page: pageNum });
    } else if (c.kind === 'paragraph' && c.text) {
      final.push({ type: 'paragraph', text: c.text, page: pageNum });
    } else if (c.kind === 'heading') {
      final.push({ type: 'heading', level: c.level || 3, text: c.text, page: pageNum });
    } else if (c.kind === 'hr') {
      final.push({ type: 'hr', page: pageNum });
    }
    // blank lines are just separators — skip.
    else { i++; continue; }
    if (c.kind !== 'list-item') i++;
  }

  for (const b of final) pushBlock(doc, b);
}

// ---------- Helpers ----------

function pdfDateToIso(pdfDate) {
  if (!pdfDate || typeof pdfDate !== 'string') return undefined;
  // Format: "D:YYYYMMDDHHmmSSOHH'mm'"
  const m = pdfDate.match(/^D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return undefined;
  const [, Y, M, D, h = '00', min = '00', s = '00'] = m;
  return `${Y}-${M}-${D}T${h}:${min}:${s}`;
}

function yieldToUi() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
