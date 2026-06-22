// MarkOra — background service worker (Manifest V3, ES module)
// Responsibilities:
//   1. Open (or focus) the converter tab when the toolbar action is clicked.
//   2. Track the open app tab so repeated clicks focus instead of spawning duplicates.
//   3. Surface install / update notifications via chrome.notifications (optional, gracefully degrades).

const APP_URL = chrome.runtime.getURL('src/extractor-app.html');
let appTabId = null;

/**
 * Open the MarkOra converter tab, or focus it if already open.
 * @returns {Promise<void>}
 */
async function openOrFocusApp() {
  try {
    if (appTabId !== null) {
      const tab = await chrome.tabs.get(appTabId).catch(() => null);
      if (tab) {
        await chrome.tabs.update(appTabId, { active: true });
        if (tab.windowId !== undefined) {
          await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        }
        return;
      }
      appTabId = null;
    }
    const tab = await chrome.tabs.create({ url: APP_URL, active: true });
    appTabId = tab.id;
  } catch (err) {
    // Last-resort fallback: just open the URL without tracking.
    console.error('[MarkOra:bg] openOrFocusApp failed:', err);
    await chrome.tabs.create({ url: APP_URL });
  }
}

chrome.action.onClicked.addListener(openOrFocusApp);

// Forget the tracked tab id when it is closed so we can reopen cleanly.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === appTabId) appTabId = null;
});

// On install / update, open the app once so the user sees it immediately.
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install' || details.reason === 'update') {
    openOrFocusApp().catch(() => {});
  }
});
