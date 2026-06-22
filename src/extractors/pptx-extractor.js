// ============================================================
// MarkOra — PPTX extractor
//
// PPTX is an OOXML package: a ZIP containing:
//   ppt/slides/slide1.xml, slide2.xml, ...
//   ppt/notesSlides/notesSlide1.xml, ...
//   ppt/theme/..., ppt/media/... (images)
//   docProps/core.xml (title, author, dates)
//   [Content_Types].xml
//
// Slide XML uses these namespaces (we use localName to be prefix-agnostic):
//   <p:sld>                 root
//     <p:cSld><p:spTree>    shape tree
//       <p:sp>              shape (text box, etc.)
//         <p:txBody>        text body
//           <a:p>           paragraph
//             <a:pPr ...>   paragraph props (bullet, level)
//             <a:r><a:t>    run + text
//             <a:br/>       line break
//       <p:graphicFrame>    table/chart container
//         <a:graphic><a:graphicData uri="...table...">
//           <a:tbl><a:tr><a:tc><a:txBody>...
//
// Heading detection: the first non-empty text frame on the slide
// is treated as the slide title (level 2 heading in Markdown).
// Bulleted lists become Markdown lists. Tables become MD tables.
// Speaker notes are appended as a blockquote under the slide.
// ============================================================

import { createDoc, pushBlock, pushWarning } from './doc-model.js';
import { MarkOraError, ErrorCode, classifyZipError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import {
  parseXml,
  getElementsByLocalName,
  firstByLocalName,
  collectText,
} from '../utils/xml.js';

// ---------- Public API ----------

/**
 * Extract a MarkOraDoc from a PPTX File/Blob.
 * @param {File|Blob} file
 * @param {(pct:number, detail:string)=>void} [onProgress] 0..100
 * @returns {Promise<MarkOraDoc>}
 */
export async function extractPptx(file, onProgress) {
  if (typeof window === 'undefined' || typeof window.JSZip === 'undefined') {
    throw new MarkOraError(ErrorCode.LIBRARY_MISSING, 'JSZip is not loaded.');
  }
  if (!file || file.size === 0) throw new MarkOraError(ErrorCode.EMPTY);

  let arrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch (e) {
    throw MarkOraError.wrap(e, ErrorCode.CORRUPT);
  }

  let zip;
  try {
    zip = await window.JSZip.loadAsync(arrayBuffer);
  } catch (e) {
    throw new MarkOraError(classifyZipError(e), e?.message, { cause: e });
  }

  const doc = createDoc('pptx');

  // --- 1. Read core properties for metadata ---
  await readCoreProperties(zip, doc);

  // --- 2. Discover slide files (in order) ---
  const slidePaths = discoverSlides(zip);
  if (slidePaths.length === 0) {
    throw new MarkOraError(
      ErrorCode.PARSE_FAILED,
      'No slides were found in this .pptx. The file may be corrupted or use an unsupported variant.'
    );
  }
  doc.meta.slideCount = slidePaths.length;

  // --- 3. Process each slide ---
  for (let i = 0; i < slidePaths.length; i++) {
    const slideNum = i + 1;
    const slidePath = slidePaths[i];
    let slideXml;
    try {
      slideXml = await zip.file(slidePath).async('string');
    } catch (e) {
      pushWarning(doc, `Slide ${slideNum} could not be read and was skipped.`);
      log.warn(`slide ${slideNum} read failed`, e);
      continue;
    }

    let slideDoc;
    try {
      slideDoc = parseXml(slideXml);
    } catch (e) {
      pushWarning(doc, `Slide ${slideNum} had malformed XML and was skipped.`);
      log.warn(`slide ${slideNum} xml parse failed`, e);
      continue;
    }

    await emitSlide(doc, slideDoc, slideNum, zip);

    if (onProgress) {
      onProgress(Math.round(((i + 1) / slidePaths.length) * 100), `Slide ${slideNum} of ${slidePaths.length}`);
    }
    if ((i + 1) % 3 === 0) await yieldToUi();
  }

  return doc;
}

// ---------- Slide discovery ----------

/**
 * Return the list of ppt/slides/slideN.xml paths in numeric order.
 * Some producers use slide1.xml ... slide10.xml — sort numerically.
 */
function discoverSlides(zip) {
  const paths = [];
  zip.forEach((path) => {
    const m = path.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
    if (m) paths.push({ path, n: parseInt(m[1], 10) });
  });
  paths.sort((a, b) => a.n - b.n);
  return paths.map(p => p.path);
}

/**
 * Find the matching notes slide path for a given slide path.
 * Convention: ppt/slides/slide3.xml → ppt/notesSlides/notesSlide3.xml
 */
function notesPathFor(slidePath) {
  const m = slidePath.match(/slide(\d+)\.xml$/i);
  if (!m) return null;
  return `ppt/notesSlides/notesSlide${m[1]}.xml`;
}

// ---------- Per-slide emission ----------

function emitSlide(doc, slideDoc, slideNum, zip) {
  // Slide-level heading.
  pushBlock(doc, { type: 'heading', level: 2, text: `Slide ${slideNum}`, slide: slideNum });

  const spTree = firstByLocalName(slideDoc, 'spTree');
  if (!spTree) {
    pushWarning(doc, `Slide ${slideNum} has no shape tree.`);
    return;
  }

  // Iterate over child shapes in document order.
  let titleEmitted = false;
  const shapes = getChildShapes(spTree);

  for (const shape of shapes) {
    // Tables come in <p:graphicFrame> containers.
    const graphicFrame = localName(shape) === 'graphicFrame' ? shape : firstByLocalName(shape, 'graphicFrame');
    if (graphicFrame) {
      const table = findTableInGraphicFrame(graphicFrame);
      if (table) {
        emitTable(doc, table, slideNum);
        continue;
      }
    }

    const txBody = firstByLocalName(shape, 'txBody');
    if (!txBody) continue;

    const paragraphs = getElementsByLocalName(txBody, 'p');
    if (paragraphs.length === 0) continue;

    // First text frame with non-empty title placeholder → slide title.
    const placeholder = firstByLocalName(shape, 'ph');
    const isTitlePlaceholder = placeholder && (placeholder.getAttribute('type') === 'title' || placeholder.getAttribute('type') === 'ctrTitle');
    const isBodyPlaceholder = placeholder && (placeholder.getAttribute('type') === 'body' || placeholder.getAttribute('type') === 'obj' || placeholder.getAttribute('type') === 'txt');
    const firstParaText = paragraphs.length ? collectText(paragraphs[0]).trim() : '';

    if (isTitlePlaceholder && firstParaText && !titleEmitted) {
      // Replace the "Slide N" heading with the actual title.
      doc.blocks[doc.blocks.length - 1] = {
        type: 'heading',
        level: 2,
        text: `${slideNum}. ${firstParaText}`,
        slide: slideNum,
      };
      titleEmitted = true;
      // Emit the remaining paragraphs from this txBody normally.
      for (let i = 1; i < paragraphs.length; i++) emitParagraph(doc, paragraphs[i], slideNum, { inBodyPlaceholder: isBodyPlaceholder });
      continue;
    }

    // Non-title text frame: emit each paragraph.
    for (const p of paragraphs) emitParagraph(doc, p, slideNum, { inBodyPlaceholder: isBodyPlaceholder });
  }

  // If no title was found, keep the "Slide N" heading we already pushed.
  // --- Speaker notes (async — return a promise so the caller can await) ---
  return emitNotes(doc, zip, slideNum);
}

function getChildShapes(spTree) {
  // Children: <p:sp>, <p:pic>, <p:graphicFrame>, <p:grpSp>, etc.
  // We want sp, graphicFrame (for tables), and grpSp (recursive).
  const result = [];
  for (const child of spTree.children) {
    const ln = localName(child);
    if (ln === 'sp' || ln === 'graphicFrame' || ln === 'grpSp' || ln === 'pic') {
      result.push(child);
    }
  }
  return result;
}

function localName(el) {
  if (!el) return '';
  return el.localName || (el.nodeName.split(':').pop() || '');
}

// ---------- Paragraph emission ----------

function emitParagraph(doc, pEl, slideNum, opts = {}) {
  // Paragraph properties: bullet, indent level (pPr/@lvl), buNone/buChar/buAutoNum
  const pPr = firstByLocalName(pEl, 'pPr');
  let lvl = 0;
  let bullet = false;
  let ordered = false;
  let noBullet = false;

  if (pPr) {
    const lvlAttr = pPr.getAttribute('lvl');
    if (lvlAttr !== null && lvlAttr !== undefined && lvlAttr !== '') {
      const n = parseInt(lvlAttr, 10);
      if (!Number.isNaN(n)) lvl = n;
    }
    // Detect bullet markers.
    if (firstByLocalName(pPr, 'buChar')) bullet = true;
    if (firstByLocalName(pPr, 'buAutoNum')) { bullet = true; ordered = true; }
    if (firstByLocalName(pPr, 'buNone')) { noBullet = true; bullet = false; }
  }

  // PowerPoint body placeholders are bulleted by default via the slide master,
  // even when the slide XML has no <a:buChar>. We approximate this: if the
  // paragraph lives in a body/obj placeholder AND has a level set, treat as bullet.
  // Explicit <a:buNone> always wins.
  if (!bullet && !noBullet && opts.inBodyPlaceholder && lvl >= 0 && pPr) {
    bullet = true;
  }

  // Build the paragraph text, respecting <a:br/> as line breaks within the paragraph.
  // Multiple <a:br/> may split a paragraph into visual sub-lines; we keep them as \n.
  const segments = collectTextWithBreaks(pEl);
  const text = segments.join('').trim();

  if (!text) return;

  // Headings inside body: PowerPoint doesn't really mark sub-headings, but a short
  // line in a title-styled placeholder was already handled above. Otherwise treat
  // as paragraph or list item.
  if (bullet && !noBullet) {
    // We can't easily know list identity across <p:sp> boundaries, so we always emit
    // a single-item list. The Markdown engine will merge consecutive single-item lists
    // of the same kind into one list.
    pushBlock(doc, {
      type: 'list',
      ordered,
      items: [text],
      level: lvl,
      slide: slideNum,
    });
  } else {
    pushBlock(doc, { type: 'paragraph', text, slide: slideNum });
  }
}

/**
 * Walk children of a <a:p> in order, concatenating <a:t> text and
 * inserting \n at each <a:br/>.
 */
function collectTextWithBreaks(pEl) {
  const out = [''];
  for (const child of pEl.children) {
    const ln = localName(child);
    if (ln === 'r') {
      const t = firstByLocalName(child, 't');
      if (t && t.textContent) out[out.length - 1] += t.textContent;
    } else if (ln === 'br') {
      out.push('');
    } else if (ln === 'fld') {
      // Field (e.g., slide number) — include the resolved text if present.
      const t = firstByLocalName(child, 't');
      if (t && t.textContent) out[out.length - 1] += t.textContent;
    }
  }
  return out;
}

// ---------- Table emission ----------

function findTableInGraphicFrame(graphicFrame) {
  const graphicData = firstByLocalName(graphicFrame, 'graphicData');
  if (!graphicData) return null;
  // uri="http://schemas.openxmlformats.org/drawingml/2006/table"
  const uri = graphicData.getAttribute('uri') || '';
  if (!uri.includes('table')) return null;
  return firstByLocalName(graphicData, 'tbl');
}

function emitTable(doc, tblEl, slideNum) {
  const rows = getElementsByLocalName(tblEl, 'tr');
  if (rows.length === 0) return;

  const mdRows = [];
  let hasHeader = false;

  for (let r = 0; r < rows.length; r++) {
    const cells = getElementsByLocalName(rows[r], 'tc');
    const row = cells.map((tc) => {
      // Each cell may contain multiple paragraphs; join with <br> (Markdown supports HTML in cells).
      const txBody = firstByLocalName(tc, 'txBody');
      if (!txBody) return '';
      const ps = getElementsByLocalName(txBody, 'p');
      const parts = ps.map(p => collectText(p).trim()).filter(Boolean);
      return parts.join('<br>');
    });
    mdRows.push(row);
  }

  // First row is treated as the header (PowerPoint doesn't mark header cells distinctly).
  if (mdRows.length >= 1) hasHeader = true;

  pushBlock(doc, { type: 'table', rows: mdRows, hasHeader, slide: slideNum });
}

// ---------- Speaker notes ----------

async function emitNotes(doc, zip, slideNum) {
  // Find the slide path mapping — we only have slideNum here.
  const slidePath = `ppt/slides/slide${slideNum}.xml`;
  const notesPath = notesPathFor(slidePath);
  if (!notesPath) return;
  const file = zip.file(notesPath);
  if (!file) return;

  let text;
  try {
    text = await file.async('string');
  } catch (e) {
    log.warn(`notes for slide ${slideNum} read failed`, e);
    return;
  }
  try {
    const notesDoc = parseXml(text);
    // Collect every <a:p> on the notes slide.
    const ps = getElementsByLocalName(notesDoc, 'p');
    const lines = [];
    for (const p of ps) {
      const t = collectText(p).trim();
      if (t) lines.push(t);
    }
    // Filter out trivial lines like just a digit (slide number).
    const filtered = lines.filter(l => l.length > 1 || /\D/.test(l));
    if (filtered.length === 0) return;
    const notes = filtered.join('\n\n');
    // Attach notes to the slide's most recent heading block.
    const headingIdx = doc.blocks.findIndex(b => b.slide === slideNum && b.type === 'heading');
    if (headingIdx >= 0) {
      doc.blocks[headingIdx].notes = notes;
    } else {
      pushBlock(doc, { type: 'quote', text: notes, slide: slideNum });
    }
  } catch (e) {
    log.warn(`notes for slide ${slideNum} parse failed`, e);
  }
}

// ---------- Core properties ----------

async function readCoreProperties(zip, doc) {
  const corePath = 'docProps/core.xml';
  const file = zip.file(corePath);
  if (!file) return;
  let xml;
  try {
    xml = await file.async('string');
  } catch (e) {
    log.warn('core.xml read failed', e);
    return;
  }
  try {
    const coreDoc = parseXml(xml);
    const get = (tag) => {
      const el = firstByLocalName(coreDoc, tag);
      return el && el.textContent ? el.textContent.trim() : undefined;
    };
    doc.meta.title = get('title');
    doc.meta.author = get('creator');
    doc.meta.subject = get('subject');
    doc.meta.created = get('created');
    doc.meta.modified = get('modified');
    // PowerPoint does not store creator/producer separately; leave producer empty.
  } catch (e) {
    log.warn('core.xml parse failed', e);
  }
}

// ---------- Helpers ----------

function yieldToUi() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
