/**
 * Manifest V3 Service Worker for Udyam PDF Extractor & BM Verify Autofill (v2.1.0).
 *
 * Scoped strictly to https://business.facebook.com/*.
 * Supports:
 *  - Opening unified all-in-one workspace / side panel / Meta Business Suite pages
 *  - Active on-demand injection (chrome.scripting.executeScript) into ANY open
 *    https://business.facebook.com/* tab so BM Verify buttons ALWAYS appear
 *    immediately without needing to reload Meta Business Suite
 *  - Passing locally stored MSME/Udyam profile state & original unmodified PDF bytes
 *    ONLY upon explicit user action.
 */

const STORAGE_KEY = "bm_verify_extension_state_v1";
const PDF_B64_KEY = "bm_verify_original_pdf_b64";

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

function findBestMetaTab(preferActive = true) {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (activeTabs) => {
      const active = activeTabs && activeTabs[0];
      if (preferActive && active && active.id && active.url && active.url.startsWith("https://business.facebook.com/")) {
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
    await new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, { type: "PING_PANEL" }, (resp) => {
        if (!chrome.runtime.lastError && resp && resp.ok) resolve(true);
        else resolve(false);
      });
    });
    // Always ensure both scripts are injected; content_meta_autofill.js is idempotent!
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["js/meta_autofill_engine.js", "js/content_meta_autofill.js"],
    });
    return true;
  } catch (err) {
    return false;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "OPEN_FULL_TAB") {
    const url = chrome.runtime.getURL("index.html");
    chrome.tabs.create({ url });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "OPEN_META_BUSINESS_SUITE") {
    const targetUrl = msg.url || "https://business.facebook.com/latest/settings/security_center";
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
        sendResponse({ ok: false, error: "Side panel API not available. Use Open Full Tab." });
      }
    });
    return true;
  }

  if (msg.type === "GET_META_TAB_STATUS") {
    findBestMetaTab(true).then(({ tab, activeIsMeta }) => {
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

  if (msg.type === "INJECT_OR_SHOW_PANEL_ACTIVE_TAB") {
    findBestMetaTab(true).then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({
          ok: false,
          not_meta_tab: true,
          error: "No open business.facebook.com tab found. Opening Security Centre — the BM Verify Autofill panel will appear automatically.",
        });
        return;
      }
      const injected = await ensureContentScriptInjected(tab.id);
      if (!injected) {
        sendResponse({
          ok: false,
          error: "Could not inject into this tab. Reload the business.facebook.com tab (F5) and click again.",
        });
        return;
      }
      chrome.tabs.update(tab.id, { active: true });
      chrome.tabs.sendMessage(tab.id, { type: "SHOW_PANEL_EXPANDED" }, (resp) => {
        sendResponse({ ok: true, injected: true, resp: resp || null, url: tab.url });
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

  if (msg.type === "SAVE_QUICK_FIELDS") {
    const updates = msg.fields && typeof msg.fields === "object" ? msg.fields : {};
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const state = (res && res[STORAGE_KEY]) || null;
      if (!state || !state.fields) {
        sendResponse({ ok: false, error: "Upload your Udyam PDF in the extension workspace first." });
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
    findBestMetaTab(true).then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({
          ok: false,
          not_meta_tab: true,
          error: "Current tab is not on business.facebook.com. Open Meta Business Suite / Security Centre first.",
        });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      chrome.tabs.sendMessage(tab.id, { type: "RUN_AUTOFILL_NOW" }, (resp) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse(resp || { ok: true });
        }
      });
    });
    return true;
  }

  if (msg.type === "TRIGGER_ATTACH_PDF_ACTIVE_TAB") {
    findBestMetaTab(true).then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, not_meta_tab: true, error: "Open Meta Business Suite first." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      chrome.tabs.sendMessage(tab.id, { type: "ATTACH_PDF_NOW" }, (resp) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse(resp || { ok: true });
        }
      });
    });
    return true;
  }
});
