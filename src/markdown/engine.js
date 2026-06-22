// ============================================================
// MarkOra — Markdown engine
//
// Converts a MarkOraDoc (the unified document model emitted by
// both extractors) into a clean Markdown string.
//
// Responsibilities:
//   - Emit headings, paragraphs, lists, tables, blockquotes, hrs.
//   - Merge consecutive same-kind list blocks into one list.
//   - Optionally render page/slide metadata (toggleable).
//   - Escape special Markdown characters in user content where
//     necessary so the output round-trips through Marked.js cleanly.
//   - Attach slide notes as blockquotes under their heading.
// ============================================================

import { log } from '../utils/logger.js';

/**
 * @typedef {Object} MarkdownOptions
 * @property {boolean} [includeMetadata=true]   Render the YAML-ish metadata header.
 * @property {boolean} [includePageBreaks=true] Render `---` between PDF pages.
 * @property {boolean} [includeSlideNotes=true] Render PPTX speaker notes as blockquotes.
 * @property {boolean} [escapeText=true]       Escape characters that would otherwise be interpreted as MD syntax.
 */

const DEFAULT_OPTIONS = {
  includeMetadata: true,
  includePageBreaks: true,
  includeSlideNotes: true,
  escapeText: true,
};

/** Characters that have meaning in Markdown and should be escaped at the start of a line. */
const LINE_START_ESCAPABLE = /^([#>*_\-+~`]|(\d+)[.)]|\[[xX ]\])/;

/**
 * Convert a MarkOraDoc into Markdown.
 * @param {MarkOraDoc} doc
 * @param {MarkdownOptions} [opts]
 * @returns {string}
 */
export function toMarkdown(doc, opts = {}) {
  if (!doc || !doc.blocks) return '';
  const options = { ...DEFAULT_OPTIONS, ...opts };
  const lines = [];

  // --- Metadata header (YAML front matter-ish, plain text so any reader can consume it) ---
  if (options.includeMetadata && hasMetadata(doc.meta)) {
    lines.push(renderMetadata(doc.meta));
    lines.push('');
  }

  // --- Body ---
  let i = 0;
  const blocks = doc.blocks;
  while (i < blocks.length) {
    const block = blocks[i];

    // Merge consecutive list blocks of the same kind (ordered/unordered) and adjacent level.
    if (block.type === 'list') {
      const group = [block];
      let j = i + 1;
      while (j < blocks.length &&
             blocks[j].type === 'list' &&
             blocks[j].ordered === block.ordered &&
             (blocks[j].level || 0) === (block.level || 0)) {
        group.push(blocks[j]);
        j++;
      }
      renderList(group, lines, options);
      i = j;
      continue;
    }

    renderBlock(block, lines, options);
    i++;
  }

  // Collapse 3+ blank lines down to 2 (cosmetic).
  let md = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return md;
}

// ---------- Block renderers ----------

function renderBlock(block, lines, options) {
  switch (block.type) {
    case 'heading':
      renderHeading(block, lines, options);
      break;
    case 'paragraph':
      lines.push(escapeInline(block.text || '', options));
      lines.push('');
      break;
    case 'list':
      // Single-item list — handled here for safety; normally merged upstream.
      renderList([block], lines, options);
      break;
    case 'table':
      renderTable(block, lines, options);
      break;
    case 'quote':
      lines.push(...(block.text || '').split('\n').map(l => '> ' + escapeInline(l, options)));
      lines.push('');
      break;
    case 'hr':
      lines.push('---');
      lines.push('');
      break;
    case 'page-break':
      if (options.includePageBreaks) {
        lines.push('---');
        lines.push('');
      }
      break;
    case 'image':
      renderImage(block, lines);
      break;
    case 'code':
      lines.push('```' + (block.language || ''));
      lines.push(block.text || '');
      lines.push('```');
      lines.push('');
      break;
    default:
      log.warn('unknown block type:', block.type);
  }
}

function renderHeading(block, lines, options) {
  const level = Math.max(1, Math.min(6, block.level || 2));
  const hashes = '#'.repeat(level);
  let text = escapeInline(block.text || '', options);
  lines.push(`${hashes} ${text}`);
  // Slide notes attach to the heading — emit as a blockquote immediately after.
  if (options.includeSlideNotes && block.notes) {
    lines.push('');
    for (const noteLine of block.notes.split('\n')) {
      lines.push('> ' + escapeInline(noteLine, options));
    }
  }
  lines.push('');
}

function renderList(group, lines, options) {
  // group: array of single-item (or multi-item) list blocks. Flatten items.
  const items = [];
  for (const g of group) {
    for (const it of g.items || []) items.push({ text: it, level: g.level || 0 });
  }
  const ordered = group[0]?.ordered;
  let n = 1;
  for (const it of items) {
    const indent = '  '.repeat(it.level);
    const marker = ordered ? `${n}.` : '-';
    lines.push(`${indent}${marker} ${escapeInline(it.text, options)}`);
    n++;
  }
  lines.push('');
}

function renderTable(block, lines, options) {
  const rows = block.rows || [];
  if (rows.length === 0) return;
  const cols = Math.max(...rows.map(r => r.length));
  // Pad rows to the same column count.
  const padded = rows.map(r => {
    const out = r.slice();
    while (out.length < cols) out.push('');
    return out;
  });
  const esc = (s) => escapeTableCell(s || '', options);
  // Header
  const header = padded[0].map(esc);
  lines.push('| ' + header.join(' | ') + ' |');
  lines.push('| ' + header.map(() => '---').join(' | ') + ' |');
  for (let r = 1; r < padded.length; r++) {
    lines.push('| ' + padded[r].map(esc).join(' | ') + ' |');
  }
  lines.push('');
}

function renderImage(block, lines) {
  const alt = block.alt || '';
  const src = block.src || '';
  if (!src) return;
  let md = `![${alt}](${src})`;
  if (block.caption) md += `\n*${block.caption}*`;
  lines.push(md);
  lines.push('');
}

// ---------- Metadata ----------

function hasMetadata(meta) {
  if (!meta) return false;
  return Boolean(meta.title || meta.author || meta.subject || meta.created || meta.modified || meta.pageCount || meta.slideCount);
}

function renderMetadata(meta) {
  const lines = ['---'];
  if (meta.title) lines.push(`title: ${yamlScalar(meta.title)}`);
  if (meta.author) lines.push(`author: ${yamlScalar(meta.author)}`);
  if (meta.subject) lines.push(`subject: ${yamlScalar(meta.subject)}`);
  if (meta.created) lines.push(`created: ${yamlScalar(meta.created)}`);
  if (meta.modified) lines.push(`modified: ${yamlScalar(meta.modified)}`);
  if (meta.creator) lines.push(`creator: ${yamlScalar(meta.creator)}`);
  if (meta.producer) lines.push(`producer: ${yamlScalar(meta.producer)}`);
  if (meta.pageCount) lines.push(`pages: ${meta.pageCount}`);
  if (meta.slideCount) lines.push(`slides: ${meta.slideCount}`);
  lines.push(`source: ${meta.source || 'unknown'}`);
  lines.push('---');
  return lines.join('\n');
}

function yamlScalar(s) {
  // Quote if the string contains a colon, dash, or quote to be safe.
  if (/[:\-#"'|>]|^\s|\s$/.test(String(s))) {
    return `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return String(s);
}

// ---------- Escaping ----------

/**
 * Escape inline text so it renders as plain text in Markdown.
 * We escape: \ ` * _ { } [ ] ( ) # + ! < > |
 * We do NOT escape the leading-line characters here (that's done in escapeLineStart);
 * inline escaping keeps the text readable while preventing accidental syntax.
 */
export function escapeInline(text, options) {
  if (!text) return '';
  if (options && options.escapeText === false) return text;
  // Replace markdown-significant chars with backslash-escaped versions.
  // We must avoid double-escaping already-escaped sequences — but since
  // extractor output is plain text, we can safely escape everything.
  return text
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\*/g, '\\*')
    .replace(/_/g, '\\_')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/^\s*#\s/m, '\\# ')  // leading # only on its own line
    .replace(/^\s*>\s/m, '\\> ')
    .replace(/^\s*-\s/m, '\\- ')
    .replace(/^\s*\+\s/m, '\\+ ')
    .replace(/\[(.+?)\]\(/g, '\\[$1\\]\\(')
    .replace(/!\[/g, '\\![');
}

/** Escape a table cell — pipes must be escaped, newlines become <br>. */
function escapeTableCell(text, options) {
  let s = escapeInline(text, options);
  s = s.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
  return s;
}

/** Re-export for tests / external callers. */
export const __test = { escapeInline, renderList, renderTable, renderHeading };
