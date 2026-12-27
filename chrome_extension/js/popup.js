/**
 * Popup Controller for BM Verify Auto-Pilot (ES module so the toolbar popup can
 * attach the Udyam PDF directly via the same local extractor + store used by
 * the dashboard — no dashboard visit needed just to attach the PDF).
 */
import { extractUdyamFromPdfFile, arrayBufferToBase64 } from "./extractor.js";
import * as Store from "./store.js";


const STORAGE_KEY = "bm_verify_extension_state_v1";
const $ = (id) => document.getElementById(id);

function sendBg(msg) {
  return new Promise((resolve) => {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
        else resolve(resp || { ok: false });
      });
    } else {
      resolve({ ok: false, error: "Runtime unavailable" });
    }
  });
}

function showMsg(text, ok = true) {
  const el = $("popup-msg");
  el.textContent = text;
  el.className = "msg " + (ok ? "ok" : "err");
}

async function refresh() {
  const [profRes, tabRes, pfRes] = await Promise.all([
    sendBg({ type: "GET_PROFILE_STATE" }),
    sendBg({ type: "GET_META_TAB_STATUS" }),
    sendBg({ type: "GET_PORTFOLIO_STATE" }),
  ]);

  const state = profRes && profRes.ok ? profRes.state : null;
  const fields = (state && state.fields) || {};
  const biz = fields.business_name && fields.business_name.value;
  const reg = fields.udyam_registration_number && fields.udyam_registration_number.value;
  const city = fields.city_district && fields.city_district.value;
  const st = fields.state && fields.state.value;
  const web = fields.website && fields.website.value;
  const hasPdf = Boolean(state && state.original_pdf && state.original_pdf.filename);
  const isDemo = Boolean(state && state.mode === "demo");

  if (isDemo) {
    $("p-name").textContent = "Demo Sample Loaded";
    $("p-meta").textContent = "Upload your real Udyam PDF before automating Meta.";
    $("p-pill").textContent = "Demo";
    $("p-pill").className = "pill pill-err";
  } else if (biz || reg) {
    $("p-name").textContent = biz || "(Business name missing)";
    const loc = [city, st].filter(Boolean).join(", ");
    $("p-meta").textContent = [reg, loc].filter(Boolean).join(" · ") || "Extracted from Udyam PDF";
    if (hasPdf && biz && reg && city && st && web) {
      $("p-pill").textContent = "Ready";
      $("p-pill").className = "pill pill-ok";
    } else {
      $("p-pill").textContent = "Check Details";
      $("p-pill").className = "pill pill-warn";
    }
  } else {
    $("p-name").textContent = "No Udyam PDF Loaded";
    $("p-meta").textContent = "Open Pro Dashboard & drop your Udyam PDF.";
    $("p-pill").textContent = "Setup";
    $("p-pill").className = "pill pill-warn";
  }

  const s1Done = Boolean(state && state.workflow_progress && state.workflow_progress.stage1_business_info_saved);
  $("stage-prog").textContent = s1Done ? "✓ Stage 1 Saved" : "Stage 1 → 2";

  if (tabRes && tabRes.ok && tabRes.hasMetaTab) {
    $("tab-dot").style.background = "#10b981";
    $("tab-text").textContent = "Meta Business Suite tab open";
  } else {
    $("tab-dot").style.background = "#94a3b8";
    $("tab-text").textContent = "Meta tab will open automatically";
  }

  $("btn-open-dash").textContent =
    biz && !isDemo ? "📊 Open Pro Dashboard & Edit Details" : "🚀 Open Pro Dashboard & Upload PDF";

  const pfEl = $("popup-active-portfolio");
  if (pfEl) {
    const act = pfRes && pfRes.ok ? pfRes.active : null;
    pfEl.textContent = act
      ? `🏢 Selected portfolio: ${act.name || ""} (${act.id}) — saara kaam isi par hoga`
      : "🏢 Portfolio: select nahi hai — Dashboard me Scan & Select karo";
  }
}

$("btn-open-dash").addEventListener("click", () => {
  sendBg({ type: "OPEN_FULL_TAB" });
  window.close();
});

$("btn-open-portfolios").addEventListener("click", () => {
  sendBg({ type: "OPEN_FULL_TAB" });
  window.close();
});

$("btn-master-run").addEventListener("click", async () => {
  const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_full", openFreshPage: true });
  if (r && r.ok)
    showMsg("🚀 MASTER started: ① Fill Business Information → ② Create WhatsApp Account → ③ Start Business Verification — one by one automatically. OTP/CAPTCHA par rukega, final Submit aapke approval se hoga. 🛑 Stop All Process kabhi bhi dabayein.", true);
  else showMsg((r && r.error) || "Failed to launch MASTER Auto-Pilot.", false);
});

$("btn-fill-business-info").addEventListener("click", async () => {
  const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_stage1", openFreshPage: true });
  if (r && r.ok) showMsg("▶ Fill Business Information launched (opens Business Info in Meta)!", true);
  else showMsg((r && r.error) || "Could not launch Fill Business Information.", false);
});

$("btn-start-bm-verify").addEventListener("click", async () => {
  const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_stage2", openFreshPage: true });
  if (r && r.ok)
    showMsg("▶ Start Business Verification launched — opens Security Centre and taps Start verification / Continue / the primary blue button.", true);
  else showMsg((r && r.error) || "Could not launch Business Verification.", false);
});

$("btn-stop-all").addEventListener("click", async () => {
  const r = await sendBg({ type: "STOP_AUTOPILOT_ALL" });
  if (r && r.ok && r.stopped) showMsg("🛑 All Auto-Pilot process stopped on Meta tab.", true);
  else if (r && r.ok) showMsg(r.message || "Nothing was running — Auto-Pilot is stopped.", true);
  else showMsg((r && r.error) || "Could not stop Auto-Pilot.", false);
});

$("btn-whatsapp").addEventListener("click", async () => {
  const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_whatsapp", openFreshPage: true });
  if (r && r.ok)
    showMsg(
      "💬 WhatsApp creation launched — opens WhatsApp accounts and creates with your business name (Professional Services · Display name only). Any code/CAPTCHA stays manual.",
      true
    );
  else showMsg((r && r.error) || "Could not launch WhatsApp creation.", false);
});

$("btn-show-active-tab").addEventListener("click", async () => {
  const r = await sendBg({ type: "SHOW_ACTIVE_META_TAB" });
  if (r && r.ok) showMsg("📺 Active Meta tab saamne la diya — panel wahin khula hai.", true);
  else showMsg((r && r.error) || "Could not show the active Meta tab.", false);
});

$("btn-hud").addEventListener("click", async () => {
  const r = await sendBg({ type: "INJECT_OR_SHOW_PANEL_ACTIVE_TAB" });
  if (r && r.ok) showMsg(r.message || "🛡️ Auto-Pilot HUD opened on Meta!", true);
  else showMsg((r && r.error) || "Could not open HUD.", false);
});

$("btn-attach-pdf").addEventListener("click", async () => {
  const r = await sendBg({ type: "TRIGGER_ATTACH_PDF_ACTIVE_TAB" });
  if (r && r.attached) showMsg("✓ Attached original Udyam PDF to Meta!", true);
  else showMsg((r && r.reason) || (r && r.error) || "Open Meta Upload Documents screen first.", false);
});


  // 📄 Attach Udyam PDF directly from the popup (same locked-original flow as Step 1)
  $("btn-attach-udyam").addEventListener("click", () => {
    $("popup-pdf-input").click();
  });
  $("popup-pdf-input").addEventListener("change", async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    showMsg(`Reading '${file.name}' locally…`, true);
    try {
      const extracted = await extractUdyamFromPdfFile(file);
      const b64 = arrayBufferToBase64(await file.arrayBuffer());
      let state = await Store.loadState();
      state = await Store.ingestPdfFile(state, extracted, {
        filename: file.name,
        size_bytes: file.size,
        sha256: extracted.metadata.sha256,
        pages: extracted.metadata.page_count,
        base64: b64,
      });
      const p = Store.toProfileDict(state);
      if (!p.business_name && !p.udyam_registration_number) {
        showMsg("⚠️ PDF attached & locked, but its text could not be read in this browser. Open the dashboard and paste/type your genuine details — the locked PDF is still used for Meta upload.", false);
      } else {
        showMsg(`✓ PDF attached: ${p.business_name} (${p.udyam_registration_number}) — ${p.city_district}, ${p.state} ${p.pin_code}. Original locked unmodified.`, true);
      }
      await refresh();
    } catch (err) {
      showMsg("PDF attach failed: " + (err && err.message ? err.message : err), false);
    }
  });

refresh();
