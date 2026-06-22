// ============================================================
// MarkOra — Split view resizer
//
// Drag the resizer between the source and preview panes to
// resize them. Persists the ratio to chrome.storage.local so
// the user's preferred split survives reloads.
// ============================================================

import { log } from '../utils/logger.js';

const STORAGE_KEY = 'markora:splitRatio';
const MIN_PCT = 20; // each pane ≥ 20%
const MAX_PCT = 80; // each pane ≤ 80%

/**
 * Wire up the resizer.
 * @param {{resizer:HTMLElement, left:HTMLElement, right:HTMLElement}} els
 */
export function initSplit({ resizer, left, right }) {
  if (!resizer || !left || !right) return;

  // Restore saved ratio.
  loadRatio().then((ratio) => {
    if (typeof ratio === 'number' && ratio >= MIN_PCT && ratio <= MAX_PCT) {
      applyRatio(left, right, ratio);
    }
  }).catch(() => {});

  let dragging = false;

  const onDown = (e) => {
    dragging = true;
    resizer.classList.add('active');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    e.preventDefault();
  };

  const onMove = (e) => {
    if (!dragging) return;
    const containerEl = left.parentElement;
    if (!containerEl) return;
    const rect = containerEl.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    let pct = (x / rect.width) * 100;
    pct = Math.max(MIN_PCT, Math.min(MAX_PCT, pct));
    applyRatio(left, right, pct);
  };

  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('active');
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    // Persist current ratio.
    const flex = getComputedStyle(left).flexGrow;
    const ratio = 50; // recomputed below if needed
    const containerEl = left.parentElement;
    if (containerEl) {
      const rect = containerEl.getBoundingClientRect();
      const leftRect = left.getBoundingClientRect();
      const pct = ((leftRect.left - rect.left + leftRect.width) / rect.width) * 100;
      saveRatio(Math.max(MIN_PCT, Math.min(MAX_PCT, pct))).catch(() => {});
    } else {
      saveRatio(ratio).catch(() => {});
    }
  };

  resizer.addEventListener('mousedown', onDown);
  resizer.addEventListener('touchstart', onDown, { passive: false });
  document.addEventListener('mousemove', onMove);
  document.addEventListener('touchmove', onMove, { passive: false });
  document.addEventListener('mouseup', onUp);
  document.addEventListener('touchend', onUp);
}

function applyRatio(left, right, pct) {
  left.style.flexGrow = String(pct);
  right.style.flexGrow = String(100 - pct);
}

async function loadRatio() {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const v = result[STORAGE_KEY];
    return typeof v === 'number' ? v : null;
  } catch (e) {
    log.warn('split ratio load failed', e);
    return null;
  }
}

async function saveRatio(pct) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: pct });
  } catch (e) {
    log.warn('split ratio save failed', e);
  }
}
