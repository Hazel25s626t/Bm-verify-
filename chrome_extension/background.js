/**
 * Manifest V3 Service Worker for Udyam PDF Extractor & BM Autofill Assistant (v2.0.0).
 *
 * Scoped strictly to https://business.facebook.com/*.
 * Supports:
 *  - Opening workspace / side panel / Meta Business Suite settings
 *  - Passing locally stored MSME/Udyam profile state & original unmodified PDF bytes
 *    to the visible floating autofill assistant on business.facebook.com ONLY upon
 *    explicit user action.
 *  - Zero stealth/evasion, zero CAPTCHA/OTP bypass, zero unattended auto-submission.
 */

const STORAGE_KEY = "bm_verify_extension_state_v1";
const PDF_B64_KEY = "bm_verify_original_pdf_b64";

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

  if (msg.type === "OPEN_META_BUSINESS_SUITE") {
    const targetUrl = msg.url || "https://business.facebook.com/latest/settings/business_info";
    chrome.tabs.create({ url: targetUrl });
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
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id) {
        sendResponse({ ok: false, error: "No active browser tab found." });
        return;
      }
      if (!tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({
          ok: false,
          not_meta_tab: true,
          error: "Current tab is not on business.facebook.com. Open Meta Business Suite first.",
        });
        return;
      }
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
});
