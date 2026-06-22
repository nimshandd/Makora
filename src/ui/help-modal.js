// ============================================================
// MarkOra — Help modal controller
// ============================================================

export function initHelpModal({ openBtn, modal, closeBtn }) {
  if (!openBtn || !modal) return;

  const open = () => {
    modal.classList.remove('hidden');
    closeBtn?.focus();
  };
  const close = () => {
    modal.classList.add('hidden');
    openBtn.focus();
  };

  openBtn.addEventListener('click', open);
  closeBtn?.addEventListener('click', close);
  modal.querySelector('.modal-backdrop')?.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) close();
  });
}
