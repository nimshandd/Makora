// ============================================================
// MarkOra — Export module
//
// Two export channels:
//   1. Copy to clipboard (navigator.clipboard with fallbacks).
//   2. Download as .md file (chrome.downloads API if available,
//      otherwise an <a download> trigger).
//
// Both are exposed as async functions that resolve to a status
// string the UI can surface.
// ============================================================

import { log } from '../utils/logger.js';
import { baseName } from '../utils/filetype.js';

/**
 * Copy text to the clipboard. Tries navigator.clipboard first;
 * falls back to a hidden textarea + execCommand('copy') for
 * environments where the async API is unavailable (older
// extensions, insecure contexts, etc.).
 *
 * @param {string} text
 * @returns {Promise<'ok'|'fallback'|'denied'>}
 */
export async function copyToClipboard(text) {
  if (!text) return 'denied';

  // Preferred path: async Clipboard API.
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'ok';
    } catch (e) {
      log.warn('navigator.clipboard.writeText failed, falling back', e);
    }
  }

  // Fallback: textarea + execCommand.
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok ? 'fallback' : 'denied';
  } catch (e) {
    log.error('clipboard fallback failed', e);
    return 'denied';
  }
}

/**
 * Download text as a .md file. Uses chrome.downloads if available
 * (gives more control over the filename and the downloads folder),
 * otherwise falls back to an <a download> click.
 *
 * @param {string} text
 * @param {string} filename Full filename, e.g. "report.md".
 * @returns {Promise<'ok'|'fallback'|'denied'>}
 */
export async function downloadMarkdown(text, filename) {
  if (!text) return 'denied';
  const safeName = sanitizeFilename(filename || 'converted.md');
  const mime = 'text/markdown;charset=utf-8';

  // Preferred path: chrome.downloads (works inside the extension).
  if (typeof chrome !== 'undefined' && chrome.downloads && URL && URL.createObjectURL) {
    try {
      const blob = new Blob([text], { type: mime });
      const url = URL.createObjectURL(blob);
      await new Promise((resolve, reject) => {
        chrome.downloads.download(
          { url, filename: safeName, saveAs: true, conflictAction: 'uniquify' },
          (id) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(id);
            }
          }
        );
      });
      // Revoke after a delay to ensure the download starts.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return 'ok';
    } catch (e) {
      log.warn('chrome.downloads failed, falling back to <a download>', e);
    }
  }

  // Fallback: anchor + object URL.
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return 'fallback';
  } catch (e) {
    log.error('download fallback failed', e);
    return 'denied';
  }
}

/**
 * Build a sensible default filename from the source file's name.
 * @param {string} sourceName
 * @returns {string}
 */
export function defaultMarkdownFilename(sourceName) {
  const base = baseName(sourceName) || 'converted';
  return `${base}.md`;
}

/** Strip directory separators and weird chars; ensure .md extension. */
function sanitizeFilename(name) {
  let s = String(name || '').replace(/[/\\]/g, '_').replace(/[<>:"|?*\u0000-\u001F]/g, '').trim();
  if (!s) s = 'converted.md';
  if (!/\.md$/i.test(s)) s += '.md';
  return s;
}
