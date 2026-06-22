// ============================================================
// MarkOra — Drop zone controller
//
// Handles:
//   - click-to-choose (opens the file picker)
//   - drag-and-drop on the drop zone AND on the whole window
//   - file-type validation feedback (highlight red if unsupported)
//   - keyboard accessibility (Enter / Space opens the picker)
//
// Calls back with a single File object when the user picks one.
// ============================================================

import { isLikelySupported } from '../extractors/index.js';
import { log } from '../utils/logger.js';

/**
 * @param {Object} els
 * @param {HTMLElement} els.dropZone
 * @param {HTMLInputElement} els.fileInput
 * @param {HTMLButtonElement} [els.chooseBtn]
 * @param {(file:File)=>void} onFile
 * @param {(supported:boolean)=>void} [onDragStateChange]
 */
export function initDropZone({ dropZone, fileInput, chooseBtn }, onFile, onDragStateChange) {
  if (!dropZone || !fileInput) {
    log.warn('drop zone: missing elements');
    return;
  }

  // ----- Click to choose -----
  dropZone.addEventListener('click', (e) => {
    // Avoid double-trigger from the label/input.
    if (e.target === fileInput) return;
    fileInput.click();
  });
  if (chooseBtn) {
    chooseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
  }

  // ----- Keyboard -----
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  // ----- File picker -----
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) onFile(file);
    // Reset so picking the same file twice still triggers 'change'.
    e.target.value = '';
  });

  // ----- Drag & drop on the drop zone -----
  let dragCounter = 0;

  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter++;
    dropZone.classList.add('drag-over');
    const file = dragFile(e);
    if (file) {
      const supported = isLikelySupported(file);
      dropZone.classList.toggle('drag-invalid', !supported);
      onDragStateChange?.(supported);
    }
  };
  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      dropZone.classList.remove('drag-over', 'drag-invalid');
      onDragStateChange?.(true);
    }
  };
  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter = 0;
    dropZone.classList.remove('drag-over', 'drag-invalid');
    onDragStateChange?.(true);
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      onFile(file);
    }
  };

  dropZone.addEventListener('dragenter', handleDragEnter);
  dropZone.addEventListener('dragover', handleDragOver);
  dropZone.addEventListener('dragleave', handleDragLeave);
  dropZone.addEventListener('drop', handleDrop);

  // ----- Drag & drop on the whole window (so the user can drop anywhere) -----
  let windowCounter = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !e.dataTransfer.types || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    windowCounter++;
    document.body.classList.add('window-drag');
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer || !e.dataTransfer.types || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    windowCounter--;
    if (windowCounter <= 0) {
      windowCounter = 0;
      document.body.classList.remove('window-drag');
    }
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    windowCounter = 0;
    document.body.classList.remove('window-drag');
    // Only handle if not already handled by dropZone.
    if (e.defaultPrevented && e.target !== dropZone) return;
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      // Don't double-fire if the drop zone already handled it.
      if (e._markoraHandled) return;
      e._markoraHandled = true;
      onFile(e.dataTransfer.files[0]);
    }
  });
}

function dragFile(e) {
  if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
    const item = e.dataTransfer.items[0];
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  return null;
}
