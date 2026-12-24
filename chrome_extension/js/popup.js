/** Popup launcher script for Chrome/Brave toolbar icon. */

import { loadState } from "./store.js";
import { validateProfile } from "./validator.js";

document.addEventListener("DOMContentLoaded", async () => {
  const badge = document.getElementById("st-badge");
  const title = document.getElementById("st-title");
  const sub = document.getElementById("st-sub");

  try {
    const state = await loadState();
    const audit = validateProfile(state);
    if (audit.is_demo) {
      badge.className = "badge warn";
      badge.textContent = "DEMO PREVIEW";
      title.textContent = "Fictional demo data loaded";
      sub.textContent = "Open workspace to upload your real original Udyam/MSME PDF.";
    } else if (audit.error_count > 0) {
      badge.className = "badge err";
      badge.textContent = `${audit.error_count} BLOCKER(S)`;
      title.textContent = "Action required before verification";
      sub.textContent = audit.missing_essential_fields.length
        ? `Missing: ${audit.missing_essential_fields.slice(0, 3).join(", ")}`
        : "Check Consistency & Audit tab.";
    } else {
      badge.className = "badge ok";
      badge.textContent = "CHECKS PASSED";
      title.textContent = state.fields?.business_name?.value || "Profile verified";
      sub.textContent = "Ready for Steps 2–6 manual copy & verification.";
    }
  } catch (_err) {
    badge.className = "badge warn";
    badge.textContent = "READY";
    title.textContent = "Open workspace to begin";
    sub.textContent = "Upload your original MSME/Udyam certificate PDF locally.";
  }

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
