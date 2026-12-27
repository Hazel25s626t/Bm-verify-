/* BM Verify — background.js (Manifest V3 service worker)
 * Lightweight: guarantees a runtime message receiver exists for the content script,
 * and keeps a rolling activity log in chrome.storage.local (bm_logs) so status
 * survives even if the popup is closed.
 */
'use strict';

const LOG_KEY = 'bm_logs';
const LOG_CAP = 200;

async function pushLog(entry) {
  try {
    const r = await chrome.storage.local.get(LOG_KEY);
    const arr = r[LOG_KEY] || [];
    arr.push(entry);
    if (arr.length > LOG_CAP) arr.splice(0, arr.length - LOG_CAP);
    await chrome.storage.local.set({ [LOG_KEY]: arr });
  } catch (e) { /* ignore */ }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'log') {
    pushLog({ ts: Date.now(), level: msg.level, text: msg.text });
  }
  // We intentionally do NOT call sendResponse, so the message is also
  // delivered to the popup's own listener (no port-closed errors).
  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  pushLog({ ts: Date.now(), level: 'sys', text: 'BM Verify installed.' });
});
