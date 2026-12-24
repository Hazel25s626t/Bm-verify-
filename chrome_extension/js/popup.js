/** Toolbar Popup Controller (v2.1.0) — Instant BM Verify Panel Injection & 2-Stage Navigation. */

const STAGE1_URL = "https://business.facebook.com/latest/settings/business_info";
const STAGE2_URL = "https://business.facebook.com/latest/settings/security_center";

function showStatus(msg, kind = "") {
  const el = document.getElementById("pop-status");
  el.textContent = msg;
  el.className = "status-msg" + (kind ? " " + kind : "");
  el.classList.remove("hidden");
}

async function init() {
  const res = await chrome.runtime.sendMessage({ type: "GET_PROFILE_STATE" });
  const state = res && res.state;
  if (state && state.fields && (state.fields.business_name?.value || state.fields.udyam_registration_number?.value)) {
    document.getElementById("pop-biz").textContent = state.fields.business_name?.value || "(Name missing)";
    const reg = state.fields.udyam_registration_number?.value || "";
    const loc = [state.fields.city_district?.value, state.fields.state?.value].filter(Boolean).join(", ");
    const s1 = state.workflow_progress?.stage1_business_info_saved ? "✓ Stage 1 Saved" : "Stage 1 Pending";
    document.getElementById("pop-sub").textContent = [reg, loc, s1].filter(Boolean).join(" · ");
  } else {
    document.getElementById("pop-biz").textContent = "No Udyam PDF Uploaded Yet";
    document.getElementById("pop-sub").textContent = "Click 'Open All-in-One UI' to upload your official MSME/Udyam PDF.";
  }
}

document.getElementById("btn-summon-panel").addEventListener("click", async () => {
  showStatus("Injecting & opening BM Verify panel on Meta tab…");
  const res = await chrome.runtime.sendMessage({ type: "INJECT_OR_SHOW_PANEL_ACTIVE_TAB" });
  if (res && res.ok) {
    showStatus("BM Verify Autofill panel is now open on your Meta tab!", "ok");
  } else if (res && res.not_meta_tab) {
    showStatus(res.error, "warn");
    chrome.tabs.create({ url: STAGE2_URL });
  } else {
    showStatus((res && res.error) || "Could not inject panel.", "warn");
  }
});

document.getElementById("btn-autofill-now").addEventListener("click", async () => {
  showStatus("Injecting assistant & filling visible Meta inputs…");
  const res = await chrome.runtime.sendMessage({ type: "TRIGGER_AUTOFILL_ACTIVE_TAB" });
  if (res && res.guardrail_stopped) {
    showStatus(res.message, "warn");
  } else if (res && res.ok) {
    showStatus(res.message || "Autofill complete.", "ok");
  } else if (res && res.not_meta_tab) {
    showStatus(res.error, "warn");
  } else {
    showStatus((res && res.error) || "Could not run autofill.", "warn");
  }
});

document.getElementById("btn-stage1").addEventListener("click", () => {
  chrome.tabs.create({ url: STAGE1_URL });
});

document.getElementById("btn-stage2").addEventListener("click", () => {
  chrome.tabs.create({ url: STAGE2_URL });
});

document.getElementById("btn-attach-pdf").addEventListener("click", async () => {
  showStatus("Attaching original Udyam PDF on active Meta tab…");
  const res = await chrome.runtime.sendMessage({ type: "TRIGGER_ATTACH_PDF_ACTIVE_TAB" });
  if (res && res.attached) {
    showStatus(res.reason, "ok");
  } else {
    showStatus((res && res.reason) || (res && res.error) || "Open BM Verify Document Upload first.", "warn");
  }
});

document.getElementById("btn-open-workspace").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_FULL_TAB" });
});

init();
