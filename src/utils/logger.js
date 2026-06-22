// ============================================================
// MarkOra — Logger
// Tiny leveled logger; respects a debug flag in localStorage.
// ============================================================

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, none: 99 };
let currentLevel = LEVELS.info;

try {
  const stored = localStorage.getItem('markora:logLevel');
  if (stored && LEVELS[stored] !== undefined) currentLevel = LEVELS[stored];
} catch { /* localStorage may be unavailable */ }

export function setLogLevel(level) {
  if (LEVELS[level] !== undefined) currentLevel = LEVELS[level];
}

function emit(level, tag, ...args) {
  if (LEVELS[level] < currentLevel) return;
  const prefix = `[MarkOra:${tag}]`;
  // eslint-disable-next-line no-console
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(prefix, ...args);
}

export const log = {
  debug: (...a) => emit('debug', 'debug', ...a),
  info:  (...a) => emit('info',  'info',  ...a),
  warn:  (...a) => emit('warn',  'warn',  ...a),
  error: (...a) => emit('error', 'error', ...a),
};
