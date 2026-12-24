/**
 * Manifest V3 Service Worker for Udyam PDF Extractor & Meta Verification Companion.
 *
 * Strictly local-only: zero host_permissions, zero content_scripts, zero access to
 * facebook.com or business.facebook.com, and zero browser automation.
 */

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "OPEN_FULL_TAB") {
    const url = chrome.runtime.getURL("index.html");
    chrome.tabs.create({ url });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "OPEN_SIDE_PANEL") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (tab && tab.windowId && chrome.sidePanel && chrome.sidePanel.open) {
        chrome.sidePanel.open({ windowId: tab.windowId }).then(
          () => sendResponse({ ok: true }),
          (err) => sendResponse({ ok: false, error: String(err) })
        );
      } else {
        sendResponse({ ok: false, error: "Side panel API not available in this browser. Use Open Full Tab." });
      }
    });
    return true;
  }
});
