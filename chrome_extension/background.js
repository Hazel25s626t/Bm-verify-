/**
 * Manifest V3 Service Worker for BM Verify Auto-Pilot & Udyam Extractor (v3.2.15).
 *
 * Scoped strictly to https://business.facebook.com/*.
 * Provides on-demand injection & 1-click Auto-Pilot launch across Stage 1 (Business Info)
 * and Stage 2 (Security Centre BM Verify).
 */

const STORAGE_KEY = "bm_verify_extension_state_v1";
const PDF_B64_KEY = "bm_verify_original_pdf_b64";
const PENDING_AUTOSTART_KEY = "bm_verify_pending_autostart";

// Extension files live either at the extension root (loaded from
// chrome_extension/) or under chrome_extension/ (loaded from the repo root).
// Resolve the prefix from this service worker's own URL so both work.
const EXT_BASE_PREFIX = (() => {
  try {
    const path = new URL(self.location.href).pathname; // e.g. /chrome_extension/background.js
    const dir = path.slice(0, path.lastIndexOf("/") + 1).replace(/^\//, "");
    return dir === "background.js" ? "" : dir;
  } catch (_err) {
    return "";
  }
})();

const SCRIPTS = [
  `${EXT_BASE_PREFIX}js/meta_autofill_engine.js`,
  `${EXT_BASE_PREFIX}js/meta_autopilot_engine.js`,
  `${EXT_BASE_PREFIX}js/content_meta_autofill.js`,
];

const STAGE1_URL = "https://business.facebook.com/latest/settings/business_info";
const STAGE2_URL = "https://business.facebook.com/latest/settings/security_center";
const WHATSAPP_URL = "https://business.facebook.com/latest/settings/whatsapp_accounts";

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

function findBestMetaTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (activeTabs) => {
      const active = activeTabs && activeTabs[0];
      if (active && active.id && active.url && active.url.startsWith("https://business.facebook.com/")) {
        resolve({ tab: active, activeIsMeta: true });
        return;
      }
      chrome.tabs.query({ url: "https://business.facebook.com/*" }, (metaTabs) => {
        if (metaTabs && metaTabs.length > 0) {
          resolve({ tab: metaTabs[metaTabs.length - 1], activeIsMeta: false });
        } else {
          resolve({ tab: active || null, activeIsMeta: false });
        }
      });
    });
  });
}

async function ensureContentScriptInjected(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: SCRIPTS,
    });
    return true;
  } catch (_err) {
    return false;
  }
}

/** Keep ?business_id=... across Stage 1 <-> Stage 2 navigation (Meta needs the same portfolio). */
function withBusinessId(targetUrl, currentUrl) {
  try {
    const target = new URL(targetUrl);
    const cur = currentUrl ? new URL(currentUrl) : null;
    const bid = cur ? cur.searchParams.get("business_id") : "";
    if (bid && !target.searchParams.get("business_id")) target.searchParams.set("business_id", bid);
    return target.toString();
  } catch (_err) {
    return targetUrl;
  }
}

/** tabs.sendMessage that never fails silently: reports chrome.runtime.lastError to the caller. */
function safeSendMessage(tabId, payload, cb) {
  try {
    chrome.tabs.sendMessage(tabId, payload, (resp) => {
      const err = chrome.runtime && chrome.runtime.lastError;
      if (err) {
        if (cb) cb({ ok: false, reason: "content_script_not_reachable", error: err.message || String(err) });
        return;
      }
      if (cb) cb(resp || { ok: true });
    });
  } catch (err) {
    if (cb) cb({ ok: false, reason: "send_failed", error: String(err) });
  }
}

function waitForTabComplete(tabId, cb) {
  function listener(updatedId, info) {
    if (updatedId === tabId && info.status === "complete") {
      chrome.tabs.onUpdated.removeListener(listener);
      // Meta is a React SPA: give it time to hydrate before messaging the page
      setTimeout(cb, 2500);
    }
  }
  chrome.tabs.onUpdated.addListener(listener);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "OPEN_FULL_TAB") {
    chrome.tabs.create({ url: chrome.runtime.getURL(`${EXT_BASE_PREFIX}index.html`) });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "OPEN_META_BUSINESS_SUITE") {
    const targetUrl = msg.url || STAGE1_URL;
    chrome.tabs.create({ url: targetUrl }, (createdTab) => {
      sendResponse({ ok: true, tabId: createdTab && createdTab.id });
    });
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
        sendResponse({ ok: false, error: "Side panel unavailable." });
      }
    });
    return true;
  }

  if (msg.type === "GET_META_TAB_STATUS") {
    findBestMetaTab().then(({ tab, activeIsMeta }) => {
      const isMeta = Boolean(tab && tab.url && tab.url.startsWith("https://business.facebook.com/"));
      sendResponse({
        ok: true,
        hasMetaTab: isMeta,
        activeIsMeta,
        tabId: isMeta ? tab.id : null,
        url: isMeta ? tab.url : "",
        title: isMeta ? tab.title : "",
      });
    });
    return true;
  }

  if (msg.type === "STOP_AUTOPILOT_ALL") {
    // Stop everything: cancel any pending auto-start (so a page still loading
    // cannot restart the pilot after the user pressed Stop), then tell the
    // Meta tab's pilot to stop (observer + countdowns cleared there).
    try {
      chrome.storage.local.remove([PENDING_AUTOSTART_KEY]);
    } catch (_e) {}
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: true, stopped: false, message: "No Meta tab open — nothing is running." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "STOP_AUTOPILOT_ON_TAB" }, (resp) => {
        if (resp && resp.ok === false && resp.reason === "content_script_not_reachable") {
          sendResponse({ ok: true, stopped: false, message: "Meta tab found but Auto-Pilot panel is not loaded there — reload the Meta tab once." });
          return;
        }
        sendResponse({ ok: true, stopped: true, resp: resp || null });
      });
    });
    return true;
  }

  if (msg.type === "SHOW_ACTIVE_META_TAB") {
    // Bring the tab where the extension is working to the front: focus its
    // window, activate the tab, and expand the panel there.
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        chrome.tabs.create({ url: STAGE1_URL }, (created) => {
          sendResponse({ ok: true, openedNewTab: true, tabId: created && created.id });
        });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      try {
        if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
      } catch (_e) {}
      chrome.tabs.update(tab.id, { active: true }, () => {
        safeSendMessage(tab.id, { type: "SHOW_PANEL_EXPANDED" }, (resp) => {
          sendResponse({ ok: true, tabId: tab.id, resp: resp || null });
        });
      });
    });
    return true;
  }

  if (msg.type === "LAUNCH_AUTOPILOT_FLOW") {
    const mode = msg.mode || "running_full"; // running_full | running_stage1 | running_stage2
    const navigateUrl =
      msg.navigateUrl ||
      (mode === "running_stage2" ? STAGE2_URL : mode === "running_whatsapp" ? WHATSAPP_URL : STAGE1_URL);
    const openFreshPage = msg.openFreshPage !== false;

    chrome.storage.local.set({
      [PENDING_AUTOSTART_KEY]: { mode, createdAt: Date.now() },
    });

    findBestMetaTab().then(async ({ tab }) => {
      if (tab && tab.id && tab.url && tab.url.startsWith("https://business.facebook.com/")) {
        await ensureContentScriptInjected(tab.id);
        if (openFreshPage && navigateUrl && tab.url !== navigateUrl) {
          chrome.tabs.update(tab.id, { active: true, url: withBusinessId(navigateUrl, tab.url) }, () => {
            waitForTabComplete(tab.id, async () => {
              await ensureContentScriptInjected(tab.id);
              safeSendMessage(tab.id, { type: "START_AUTOPILOT_ON_TAB", mode }, () => {
                sendResponse({ ok: true, launchedOnExistingTab: true, navigated: true });
              });
            });
          });
        } else {
          chrome.tabs.update(tab.id, { active: true });
          safeSendMessage(tab.id, { type: "START_AUTOPILOT_ON_TAB", mode }, (resp) => {
            sendResponse({ ok: true, launchedOnExistingTab: true, resp: resp || null });
          });
        }
      } else {
        chrome.tabs.create({ url: withBusinessId(navigateUrl, tab && tab.url) }, (created) => {
          if (created && created.id) {
            waitForTabComplete(created.id, async () => {
              await ensureContentScriptInjected(created.id);
              safeSendMessage(created.id, { type: "START_AUTOPILOT_ON_TAB", mode }, () => {
                sendResponse({ ok: true, openedNewTab: true });
              });
            });
          } else {
            sendResponse({ ok: true, openedNewTab: true });
          }
        });
      }
    });
    return true;
  }

  if (msg.type === "INJECT_OR_SHOW_PANEL_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        chrome.tabs.create({ url: STAGE1_URL }, (created) => {
          sendResponse({
            ok: true,
            openedNewTab: true,
            message: "Opened Meta Business Suite — log in if prompted and the Auto-Pilot HUD will appear at top-right.",
            tabId: created && created.id,
          });
        });
        return;
      }
      const injected = await ensureContentScriptInjected(tab.id);
      if (!injected) {
        sendResponse({ ok: false, error: "Could not inject on this tab. Reload business.facebook.com and try again." });
        return;
      }
      chrome.tabs.update(tab.id, { active: true });
      safeSendMessage(tab.id, { type: "SHOW_PANEL_EXPANDED" }, (resp) => {
        sendResponse({ ok: true, injected: true, resp: resp || null });
      });
    });
    return true;
  }

  if (msg.type === "GET_PROFILE_STATE") {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      sendResponse({ ok: true, state: (res && res[STORAGE_KEY]) || null });
    });
    return true;
  }

  if (msg.type === "SET_PENDING_AUTOSTART") {
    // Pilot persists its running mode right before a countdown navigation so
    // the next page (fresh content script) resumes the same MASTER/full run.
    const mode = msg.mode || "running_full";
    chrome.storage.local.set({ [PENDING_AUTOSTART_KEY]: { mode, createdAt: Date.now() } }, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === "CLEAR_PENDING_AUTOSTART") {
    chrome.storage.local.remove([PENDING_AUTOSTART_KEY], () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === "CONSUME_PENDING_AUTOSTART") {
    chrome.storage.local.get([PENDING_AUTOSTART_KEY], (res) => {
      const p = res && res[PENDING_AUTOSTART_KEY];
      if (p && p.createdAt && Date.now() - p.createdAt < 120000) {
        chrome.storage.local.remove([PENDING_AUTOSTART_KEY]);
        sendResponse({ ok: true, pending: p });
      } else {
        sendResponse({ ok: true, pending: null });
      }
    });
    return true;
  }

  if (msg.type === "SAVE_QUICK_FIELDS") {
    const updates = msg.fields && typeof msg.fields === "object" ? msg.fields : {};
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const state = (res && res[STORAGE_KEY]) || null;
      if (!state || !state.fields) {
        sendResponse({ ok: false, error: "Upload your Udyam PDF in the dashboard first." });
        return;
      }
      const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      for (const [key, rawVal] of Object.entries(updates)) {
        if (!state.fields[key]) continue;
        const val = String(rawVal ?? "").trim();
        const prevExt = String(state.fields[key].extracted_value || "").trim();
        state.fields[key].value = val;
        state.fields[key].updated_at = ts;
        if (!val) state.fields[key].source = "missing";
        else if (prevExt) state.fields[key].source = val === prevExt ? "pdf" : "edited";
        else state.fields[key].source = "manual_added";
      }
      state.updated_at = ts;
      if (state.mode === "blank") state.mode = "manual";
      chrome.storage.local.set({ [STORAGE_KEY]: state }, () => {
        sendResponse({ ok: true, state });
      });
    });
    return true;
  }

  if (msg.type === "MARK_STAGE1_SAVED") {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const state = (res && res[STORAGE_KEY]) || null;
      if (!state) {
        sendResponse({ ok: false, error: "No saved profile yet." });
        return;
      }
      state.workflow_progress = {
        ...(state.workflow_progress || {}),
        stage1_business_info_saved: true,
        stage1_saved_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      };
      chrome.storage.local.set({ [STORAGE_KEY]: state }, () => {
        sendResponse({ ok: true, state });
      });
    });
    return true;
  }

  if (msg.type === "MARK_WHATSAPP_CREATED") {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const state = (res && res[STORAGE_KEY]) || null;
      if (!state) {
        sendResponse({ ok: false, error: "No saved profile yet." });
        return;
      }
      const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      state.workflow_progress = {
        ...(state.workflow_progress || {}),
        whatsapp_account_created: true,
        whatsapp_created_at: ts,
      };
      if (state.checklist && state.checklist.step3_whatsapp) {
        state.checklist.step3_whatsapp.account_created_in_meta = true;
      }
      state.updated_at = ts;
      chrome.storage.local.set({ [STORAGE_KEY]: state }, () => {
        sendResponse({ ok: true, state });
      });
    });
    return true;
  }

  if (msg.type === "GET_ORIGINAL_PDF_BASE64") {
    chrome.storage.local.get([STORAGE_KEY, PDF_B64_KEY], (res) => {
      const state = res && res[STORAGE_KEY];
      const b64 = res && res[PDF_B64_KEY];
      if (!b64) {
        sendResponse({ ok: false, error: "No original Udyam PDF stored locally yet." });
        return;
      }
      sendResponse({
        ok: true,
        filename: (state && state.original_pdf && state.original_pdf.filename) || "udyam_certificate.pdf",
        sha256: (state && state.original_pdf && state.original_pdf.sha256) || "",
        base64: b64,
      });
    });
    return true;
  }

  if (msg.type === "TRIGGER_AUTOFILL_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, not_meta_tab: true, error: "No open business.facebook.com tab." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "RUN_AUTOFILL_NOW" }, (resp) => {
        sendResponse(resp || { ok: true });
      });
    });
    return true;
  }

  if (msg.type === "TRIGGER_DIAGNOSE_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, not_meta_tab: true, error: "Open business.facebook.com first." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "DIAGNOSE_PAGE" }, (resp) => sendResponse(resp || { ok: false }));
    });
    return true;
  }

  if (msg.type === "TRIGGER_ATTACH_PDF_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, not_meta_tab: true, error: "Open Meta Business Suite first." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "ATTACH_PDF_NOW" }, (resp) => {
        sendResponse(resp || { ok: true });
      });
    });
    return true;
  }
});
