/** Popup launcher script for Chrome/Brave toolbar icon (v2.0.0). */

import { loadState } from "./store.js";
import { validateProfile } from "./validator.js";

document.addEventListener("DOMContentLoaded", async () => {
  const badge = document.getElementById("st-badge");
  const title = document.getElementById("st-title");
  const sub = document.getElementById("st-sub");
  const msgEl = document.getElementById("popup-msg");

  try {
    const state = await loadState();
    const audit = validateProfile(state);
    const biz = state.fields?.business_name?.value || "";
    const reg = state.fields?.udyam_registration_number?.value || "";
    if (audit.is_demo) {
      badge.className = "badge warn";
      badge.textContent = "DEMO PREVIEW";
      title.textContent = "Fictional demo data loaded";
      sub.textContent = "Upload your real original Udyam/MSME PDF before autofilling Meta.";
    } else if (!biz && !reg) {
      badge.className = "badge warn";
      badge.textContent = "STEP 1: UPLOAD PDF";
      title.textContent = "No Udyam PDF extracted yet";
      sub.textContent = "Click 'Upload Udyam PDF / Edit Details' to extract your certificate first.";
    } else if (audit.error_count > 0) {
      badge.className = "badge err";
      badge.textContent = `${audit.error_count} BLOCKER(S)`;
      title.textContent = biz || "Action required before verification";
      sub.textContent = audit.missing_essential_fields.length
        ? `Missing: ${audit.missing_essential_fields.slice(0, 3).join(", ")}`
        : "Review Consistency & Audit tab.";
    } else {
      badge.className = "badge ok";
      badge.textContent = "READY TO AUTOFILL";
      title.textContent = `${biz} (${reg})`;
      sub.textContent = "Open Meta Business Suite and click '1-Click Autofill This Screen'.";
    }
  } catch (_err) {
    badge.className = "badge warn";
    badge.textContent = "READY";
    title.textContent = "Upload your original Udyam PDF";
    sub.textContent = "Click below to extract details locally and autofill Meta Business Suite.";
  }

  document.getElementById("btn-open-stage1").addEventListener("click", () => {
    const url = "https://business.facebook.com/latest/settings/business_info";
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: "OPEN_META_BUSINESS_SUITE", url }, () => window.close());
    } else {
      window.open(url, "_blank");
    }
  });

  document.getElementById("btn-open-stage2").addEventListener("click", () => {
    const url = "https://business.facebook.com/latest/settings/security_center";
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: "OPEN_META_BUSINESS_SUITE", url }, () => window.close());
    } else {
      window.open(url, "_blank");
    }
  });

  document.getElementById("btn-autofill-now").addEventListener("click", () => {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: "TRIGGER_AUTOFILL_ACTIVE_TAB" }, (res) => {
        if (!res || !res.ok) {
          msgEl.style.color = "#b45309";
          msgEl.textContent = (res && res.error) || "Open a business.facebook.com tab first.";
        } else {
          msgEl.style.color = "#047857";
          msgEl.textContent = res.message || `Autofilled ${(res.filled || []).length} field(s)!`;
        }
      });
    } else {
      msgEl.textContent = "Install this extension in Chrome/Brave to autofill live Meta tabs.";
    }
  });

  document.getElementById("btn-full-tab").addEventListener("click", () => {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: "OPEN_FULL_TAB" });
    } else {
      window.open("index.html", "_blank");
    }
  });

  document.getElementById("btn-side-panel").addEventListener("click", () => {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL" }, (res) => {
        if (!res || !res.ok) {
          chrome.runtime.sendMessage({ type: "OPEN_FULL_TAB" });
        } else {
          window.close();
        }
      });
    } else {
      window.open("index.html", "_blank");
    }
  });
});
