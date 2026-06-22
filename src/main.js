// ============================================================
// MarkOra — Main entry point
//
// Wires together every module:
//   - drop-zone  → file intake
//   - extractors → MarkOraDoc
//   - markdown   → Markdown string
//   - preview    → live rendered preview
//   - export     → clipboard / download
//   - ui/*       → toasts, theme, help, tabs, resizer
// ============================================================

import { log } from './utils/logger.js';
import { MarkOraError, ErrorCode } from './utils/errors.js';
import { detectFileType, formatBytes, FileType } from './utils/filetype.js';
import { extractDocument, isLikelySupported } from './extractors/index.js';
import { toMarkdown } from './markdown/engine.js';
import { copyToClipboard, downloadMarkdown, defaultMarkdownFilename } from './markdown/export.js';
import { createDebouncedRenderer } from './preview/renderer.js';
import { initSplit } from './preview/split.js';
import { initDropZone } from './ui/drop-zone.js';
import { initTheme } from './ui/theme.js';
import { initHelpModal } from './ui/help-modal.js';
import { initToasts, toast, showError, clearError, setStatus, setStats } from './ui/toast.js';

// ---------- State ----------
const state = {
  /** @type {File|null} */
  file: null,
  /** @type {MarkOraDoc|null} */
  doc: null,
  markdown: '',
  view: 'source', // 'source' | 'preview' | 'split'
  busy: false,
};

// ---------- DOM cache ----------
const $ = (sel) => document.querySelector(sel);
const els = {
  dropZone:        $('#drop-zone'),
  fileInput:       $('#file-input'),
  chooseBtn:       $('#choose-btn'),
  progressPanel:   $('#progress-panel'),
  progressLabel:   $('#progress-label'),
  progressPct:     $('#progress-pct'),
  progressFill:    $('#progress-fill'),
  progressDetail:  $('#progress-detail'),
  workspace:       $('#workspace'),
  fileName:        $('#file-name'),
  fileSize:        $('#file-size'),
  fileType:        $('#file-type'),
  resetBtn:        $('#reset-btn'),
  tabSource:       $('#tab-source'),
  tabPreview:      $('#tab-preview'),
  tabSplit:        $('#tab-split'),
  paneSource:      $('#pane-source'),
  panePreview:     $('#pane-preview'),
  mdSource:        $('#md-source'),
  mdPreview:       $('#md-preview'),
  resizer:         $('#resizer'),
  copyBtn:         $('#copy-btn'),
  downloadBtn:     $('#download-btn'),
  statusText:      $('#status-text'),
  statusStats:     $('#status-stats'),
  errorToast:      $('#error-toast'),
  errorText:       $('#error-text'),
  errorClose:      $('#error-close'),
  themeToggle:     $('#theme-toggle'),
  helpBtn:         $('#help-btn'),
  helpModal:       $('#help-modal'),
  helpClose:       $('#help-close'),
  // Reuse error toast element as a dual-purpose banner; also create a small toast element below.
};

// Insert a toast element dynamically (kept simple — it's just a transient chip).
const toastEl = document.createElement('div');
toastEl.className = 'error-toast hidden';
toastEl.style.background = 'var(--primary-soft)';
toastEl.style.borderColor = 'var(--primary)';
toastEl.style.color = 'var(--primary)';
const toastTextEl = document.createElement('span');
toastTextEl.className = 'error-text';
toastEl.appendChild(toastTextEl);
document.body.appendChild(toastEl);

// ---------- Init ----------
function init() {
  log.info('MarkOra starting up');

  initToasts({
    toast: toastEl,
    error: els.errorToast,
    errorText: els.errorText,
    status: els.statusText,
    statusStats: els.statusStats,
  });
  initTheme(els.themeToggle);
  initHelpModal({ openBtn: els.helpBtn, modal: els.helpModal, closeBtn: els.helpClose });

  // The debounced preview renderer — bound to the preview element.
  const debouncedRender = createDebouncedRenderer(els.mdPreview, 120);

  // Drop zone.
  initDropZone(
    { dropZone: els.dropZone, fileInput: els.fileInput, chooseBtn: els.chooseBtn },
    handleFile,
    (supported) => {
      // Could surface a "supported=false" hint on the drop zone if needed.
    }
  );

  // Reset button.
  els.resetBtn.addEventListener('click', reset);

  // Tab switching.
  els.tabSource.addEventListener('click', () => setView('source'));
  els.tabPreview.addEventListener('click', () => setView('preview'));
  els.tabSplit.addEventListener('click', () => setView('split'));

  // Source editor: live update preview when the user edits.
  els.mdSource.addEventListener('input', () => {
    state.markdown = els.mdSource.value;
    if (state.view !== 'source') debouncedRender(state.markdown);
    updateStats();
  });

  // Copy + download buttons.
  els.copyBtn.addEventListener('click', onCopy);
  els.downloadBtn.addEventListener('click', onDownload);

  // Error banner close.
  els.errorClose.addEventListener('click', clearError);

  // Resizer.
  initSplit({ resizer: els.resizer, left: els.paneSource, right: els.panePreview });

  // Window-level paste (Ctrl/Cmd-V) does nothing here — but Ctrl-C in the textarea already works.

  setStatus('Ready — drop a file to begin');
}

// ---------- File handling ----------

/**
 * Receive a chosen/dropped File and run the full pipeline.
 * @param {File} file
 */
async function handleFile(file) {
  if (state.busy) {
    toast('A conversion is already running.');
    return;
  }
  if (!file) return;
  clearError();

  // Quick pre-check before we even read magic bytes — extension/type hint.
  if (!isLikelySupported(file)) {
    showError(`Unsupported file: "${file.name}". MarkOra supports .pdf and .pptx files.`);
    return;
  }

  state.file = file;
  state.busy = true;
  showProgress(true, 'Reading file…', 0);

  try {
    // Detect type for the badge (display purposes).
    const type = await detectFileType(file).catch(() => FileType.UNKNOWN);
    const typeLabel = type === FileType.PDF ? 'PDF' : type === FileType.PPTX ? 'PPTX' : '—';

    // Extract.
    const doc = await extractDocument(file, (pct, detail) => {
      showProgress(true, detail || 'Working…', pct);
    });

    state.doc = doc;

    // Generate Markdown.
    const md = toMarkdown(doc, {
      includeMetadata: true,
      includePageBreaks: true,
      includeSlideNotes: true,
      escapeText: true,
    });
    state.markdown = md;
    els.mdSource.value = md;

    // Render preview (will be visible when the user switches tabs).
    els.mdPreview.innerHTML = '';
    // Use a one-off render (not the debounced one) for the initial paint.
    import('./preview/renderer.js').then(({ renderInto }) => renderInto(md, els.mdPreview));

    // Update file metadata strip.
    els.fileName.textContent = file.name;
    els.fileSize.textContent = formatBytes(file.size);
    els.fileType.textContent = typeLabel;

    // Show workspace.
    showProgress(false);
    showWorkspace(true);

    // Enable export buttons.
    els.copyBtn.disabled = false;
    els.downloadBtn.disabled = false;

    // Pick a sensible default view.
    setView('split');
    updateStats();

    setStatus(`Converted ${file.name}`);
    if (doc.warnings.length > 0) {
      // Surface warnings as a toast; details in the console.
      toast(`${doc.warnings.length} warning(s) — see console for details.`);
      log.warn('conversion warnings:', doc.warnings);
    } else {
      toast('Converted successfully.');
    }
  } catch (e) {
    showProgress(false);
    const err = e instanceof MarkOraError ? e : MarkOraError.wrap(e, ErrorCode.PARSE_FAILED);
    log.error('conversion failed', err);
    showError(`${err.message}`);
    // Keep drop zone visible so the user can try another file.
    showWorkspace(false);
  } finally {
    state.busy = false;
  }
}

// ---------- View switching ----------

function setView(view) {
  state.view = view;

  // Update tab buttons.
  els.tabSource.classList.toggle('tab-active', view === 'source');
  els.tabPreview.classList.toggle('tab-active', view === 'preview');
  els.tabSplit.classList.toggle('tab-active', view === 'split');
  els.tabSource.setAttribute('aria-selected', view === 'source');
  els.tabPreview.setAttribute('aria-selected', view === 'preview');
  els.tabSplit.setAttribute('aria-selected', view === 'split');

  // Show/hide panes.
  if (view === 'source') {
    els.paneSource.classList.remove('hidden');
    els.panePreview.classList.add('hidden');
    els.resizer.classList.add('hidden');
    els.paneSource.style.flexGrow = '1';
    els.panePreview.style.flexGrow = '1';
  } else if (view === 'preview') {
    els.paneSource.classList.add('hidden');
    els.panePreview.classList.remove('hidden');
    els.resizer.classList.add('hidden');
    els.panePreview.style.flexGrow = '1';
    // Ensure preview reflects the latest text.
    import('./preview/renderer.js').then(({ renderInto }) =>
      renderInto(els.mdSource.value, els.mdPreview)
    );
  } else { // split
    els.paneSource.classList.remove('hidden');
    els.panePreview.classList.remove('hidden');
    els.resizer.classList.remove('hidden');
    import('./preview/renderer.js').then(({ renderInto }) =>
      renderInto(els.mdSource.value, els.mdPreview)
    );
  }
}

// ---------- Export handlers ----------

async function onCopy() {
  if (!state.markdown) return;
  els.copyBtn.disabled = true;
  try {
    const result = await copyToClipboard(state.markdown);
    if (result === 'ok' || result === 'fallback') {
      toast('Markdown copied to clipboard');
    } else {
      showError('Clipboard access was denied. Try the Download button instead.');
    }
  } catch (e) {
    showError('Copy failed: ' + (e?.message || e));
  } finally {
    els.copyBtn.disabled = false;
  }
}

async function onDownload() {
  if (!state.markdown) return;
  els.downloadBtn.disabled = true;
  try {
    const filename = defaultMarkdownFilename(state.file?.name || 'converted.md');
    const result = await downloadMarkdown(state.markdown, filename);
    if (result === 'ok' || result === 'fallback') {
      toast(`Downloading ${filename}`);
    } else {
      showError('Download was blocked by the browser.');
    }
  } catch (e) {
    showError('Download failed: ' + (e?.message || e));
  } finally {
    els.downloadBtn.disabled = false;
  }
}

// ---------- Reset ----------

function reset() {
  state.file = null;
  state.doc = null;
  state.markdown = '';
  els.mdSource.value = '';
  els.mdPreview.innerHTML = '';
  els.fileName.textContent = '';
  els.fileSize.textContent = '';
  els.fileType.textContent = '';
  els.copyBtn.disabled = true;
  els.downloadBtn.disabled = true;
  showWorkspace(false);
  showProgress(false);
  clearError();
  setStatus('Ready — drop a file to begin');
  setStats('');
}

// ---------- Helpers ----------

function showProgress(show, label, pct) {
  if (show) {
    els.progressPanel.classList.remove('hidden');
    els.dropZone.classList.add('hidden');
    els.workspace.classList.add('hidden');
    if (typeof label === 'string') els.progressLabel.textContent = label;
    if (typeof pct === 'number') {
      els.progressPct.textContent = pct + '%';
      els.progressFill.style.width = pct + '%';
    }
    els.progressDetail.textContent = label || '';
  } else {
    els.progressPanel.classList.add('hidden');
    els.progressFill.style.width = '0%';
    els.progressPct.textContent = '0%';
  }
}

function showWorkspace(show) {
  els.workspace.classList.toggle('hidden', !show);
  els.dropZone.classList.toggle('hidden', show);
}

function updateStats() {
  const md = state.markdown || els.mdSource.value || '';
  if (!md) { setStats(''); return; }
  const lines = md.split('\n').length;
  const words = md.split(/\s+/).filter(Boolean).length;
  const bytes = new Blob([md]).size;
  setStats(`${lines} lines · ${words} words · ${formatBytes(bytes)}`);
}

// ---------- Bootstrap ----------
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
