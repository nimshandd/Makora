// ============================================================
// MarkOra — Preview renderer
//
// Wraps Marked.js + DOMPurify to render the live Markdown preview.
// Supports:
//   - GitHub-flavored Markdown (tables, strikethrough, task lists)
//   - Sanitization of any HTML in the source
//   - Debounced re-render so typing stays smooth
//   - Highlighting of headings, code blocks via simple CSS classes
//   - Resizable split view (the resizer logic lives in ui/split.js)
// ============================================================

import { log } from '../utils/logger.js';

let markedReady = false;
let purifyReady = false;

function ensureLibraries() {
  if (typeof window === 'undefined') {
    throw new Error('Preview requires a browser environment.');
  }
  if (!window.marked) {
    throw new Error('Marked.js is not loaded.');
  }
  if (!window.DOMPurify) {
    throw new Error('DOMPurify is not loaded.');
  }
  if (!markedReady) {
    // Configure marked for GFM.
    window.marked.setOptions({
      gfm: true,
      breaks: false,
      headerIds: false,
      mangle: false,
    });
    markedReady = true;
  }
  if (!purifyReady) {
    // Allow standard Markdown-rendered tags. Block scripts and event handlers.
    window.DOMPurify.setConfig({
      ALLOWED_TAGS: [
        'h1','h2','h3','h4','h5','h6','p','br','hr','a','img','strong','em','del',
        'code','pre','blockquote','ul','ol','li','table','thead','tbody','tr','th','td',
        'span','div','input','sup','sub','dl','dt','dd','details','summary',
      ],
      ALLOWED_ATTR: ['href','src','alt','title','class','id','colspan','rowspan','target','rel','type','checked','disabled'],
      ALLOW_DATA_ATTR: false,
    });
    purifyReady = true;
  }
}

/**
 * Render Markdown into a sanitized HTML string.
 * @param {string} markdown
 * @returns {string} sanitized HTML
 */
export function renderToHtml(markdown) {
  if (!markdown || !markdown.trim()) return '';
  ensureLibraries();
  let rawHtml;
  try {
    rawHtml = window.marked.parse(markdown);
  } catch (e) {
    log.warn('marked.parse failed', e);
    // Fallback: render as plain text inside a <pre>.
    rawHtml = '<pre>' + escapeHtml(markdown) + '</pre>';
  }
  try {
    return window.DOMPurify.sanitize(rawHtml);
  } catch (e) {
    log.error('DOMPurify.sanitize failed', e);
    return '<pre>' + escapeHtml(markdown) + '</pre>';
  }
}

/**
 * Render Markdown into a target DOM element.
 * @param {string} markdown
 * @param {HTMLElement} target
 */
export function renderInto(markdown, target) {
  if (!target) return;
  const html = renderToHtml(markdown);
  // Open external links in a new tab safely.
  target.innerHTML = html;
  postProcess(target);
}

/**
 * Apply post-render tweaks: target=_blank on links, class names on code blocks.
 */
function postProcess(root) {
  // Links
  const links = root.querySelectorAll('a[href]');
  for (const a of links) {
    const href = a.getAttribute('href') || '';
    if (/^https?:/i.test(href)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
  }
  // Tables: wrap in a scroll container if not already.
  const tables = root.querySelectorAll('table');
  for (const t of tables) {
    if (t.parentElement && t.parentElement.classList.contains('table-wrap')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    wrap.style.overflowX = 'auto';
    t.parentNode.insertBefore(wrap, t);
    wrap.appendChild(t);
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Create a debounced renderer. Useful for typing-speed updates.
 * @param {HTMLElement} target
 * @param {number} delayMs
 * @returns {(md:string)=>void}
 */
export function createDebouncedRenderer(target, delayMs = 120) {
  let timer = null;
  let latest = '';
  return (md) => {
    latest = md;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      try { renderInto(latest, target); }
      catch (e) { log.error('debounced render failed', e); }
      timer = null;
    }, delayMs);
  };
}
