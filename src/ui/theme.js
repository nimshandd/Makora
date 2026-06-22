// ============================================================
// MarkOra — Theme controller
// Dark by default. Persists choice to chrome.storage.local
// (fallback: localStorage).
// ============================================================

import { log } from '../utils/logger.js';

const STORAGE_KEY = 'markora:theme';
const THEMES = ['theme-dark', 'theme-light'];

let toggleBtn = null;

export function initTheme(btn) {
  toggleBtn = btn;
  // Restore saved theme.
  loadTheme()
    .then((t) => applyTheme(t || 'theme-dark'))
    .catch(() => applyTheme('theme-dark'));

  if (btn) {
    btn.addEventListener('click', () => {
      const current = document.body.classList.contains('theme-light') ? 'theme-light' : 'theme-dark';
      const next = current === 'theme-light' ? 'theme-dark' : 'theme-light';
      applyTheme(next);
      saveTheme(next).catch(() => {});
    });
  }
}

function applyTheme(theme) {
  for (const t of THEMES) document.body.classList.remove(t);
  document.body.classList.add(theme);
  // Update the toggle icon (sun/moon) via title for simplicity.
  if (toggleBtn) {
    toggleBtn.title = theme === 'theme-light' ? 'Switch to dark' : 'Switch to light';
    toggleBtn.setAttribute('aria-label', toggleBtn.title);
  }
}

async function loadTheme() {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const r = await chrome.storage.local.get(STORAGE_KEY);
      if (r[STORAGE_KEY]) return r[STORAGE_KEY];
    } catch (e) {
      log.warn('theme load failed', e);
    }
  }
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

async function saveTheme(theme) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try { await chrome.storage.local.set({ [STORAGE_KEY]: theme }); return; }
    catch (e) { log.warn('theme save failed', e); }
  }
  try { localStorage.setItem(STORAGE_KEY, theme); } catch {}
}
