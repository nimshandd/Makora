// ============================================================
// MarkOra — Toast notifications
// Lightweight, dependency-free toast + error banner.
// ============================================================

import { log } from '../utils/logger.js';

let toastEl = null;
let toastTimer = null;
let errorEl = null;
let errorTextEl = null;
let statusEl = null;
let statusStatsEl = null;

export function initToasts({ toast, error, errorText, status, statusStats }) {
  toastEl = toast;
  errorEl = error;
  errorTextEl = errorText;
  statusEl = status;
  statusStatsEl = statusStats;
}

/** Show an informational toast that auto-dismisses. */
export function toast(message, durationMs = 2400) {
  if (!toastEl) {
    log.info('toast:', message);
    return;
  }
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), durationMs);
}

/** Show an error banner. Stays until dismissed. */
export function showError(message) {
  if (!errorEl || !errorTextEl) {
    log.error('error:', message);
    return;
  }
  errorTextEl.textContent = message;
  errorEl.classList.remove('hidden');
}

/** Hide the error banner. */
export function clearError() {
  if (errorEl) errorEl.classList.add('hidden');
}

/** Update the status bar text. */
export function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

/** Update the status bar stats (e.g. "247 lines · 1.8 KB"). */
export function setStats(text) {
  if (statusStatsEl) statusStatsEl.textContent = text || '';
}
