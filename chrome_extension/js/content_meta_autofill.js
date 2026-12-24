/**
 * Visible Floating Autofill Assistant Panel for https://business.facebook.com/*.
 *
 * Safety & transparency guarantees:
 *  - Visible UI (Shadow DOM panel bottom-right) — zero stealth, zero anti-detection.
 *  - Runs autofill ONLY when the user explicitly clicks a button.
 *  - Detects OTP / confirmation code / CAPTCHA screens and stops for manual user action.
 *  - Never auto-clicks final Submit / Verify buttons.
 *  - Uses strictly genuine extracted Udyam/MSME PDF details + user-entered details.
 */

(function () {
  "use strict";

  const ENGINE = (typeof globalThis !== "undefined" && globalThis.BmVerifyAutofillEngine) || null;
  if (!ENGINE) return;

  const HOST_ID = "bm-verify-autofill-assistant-v2";
  if (document.getElementById(HOST_ID)) return;

  let currentState = null;
  let panelExpanded = true;
  let quickEditOpen = false;
  let quickCopyOpen = false;
  let lastReport = null;

  function sendBg(msg) {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(resp || { ok: false, error: "No response" });
        });
      } else {
        resolve({ ok: false, error: "Extension runtime unavailable" });
      }
    });
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function refreshState() {
    const res = await sendBg({ type: "GET_PROFILE_STATE" });
    currentState = (res && res.ok && res.state) ? res.state : null;
  }

  async function copyText(text, btnEl) {
    try {
      await navigator.clipboard.writeText(text);
      if (btnEl) {
        const orig = btnEl.textContent;
        btnEl.textContent = "Copied!";
        setTimeout(() => { btnEl.textContent = orig; }, 1200);
      }
    } catch (_e) {}
  }

  function buildShadowShell() {
    const host = document.createElement("div");
    host.id = HOST_ID;
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.right = "16px";
    host.style.bottom = "16px";
    host.style.zIndex = "2147483647";
    host.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    document.body.appendChild(host);
    return host.attachShadow({ mode: "open" });
  }

  const shadow = buildShadowShell();

  function render() {
    const profile = ENGINE.flattenProfileForAutofill(currentState);
    const rootScope = document.querySelector('div[role="dialog"]') || document.body;
    const pageText = (rootScope && rootScope.innerText) || "";
    const context = ENGINE.detectMetaPageContext(pageText, window.location.href);

    const hasProfile = Boolean(profile.business_name || profile.udyam_registration_number);
    const badgeColor = context.must_stop_manual
      ? "#dc2626"
      : hasProfile && !profile.is_demo
        ? "#059669"
        : "#d97706";
    const stage1Done = Boolean(currentState && currentState.workflow_progress && currentState.workflow_progress.stage1_business_info_saved);
    const isStage1Page = context.stage === 1;
    const isStage2Page = context.stage === 2;

    const stage1Url = ENGINE.STAGE1_BUSINESS_INFO_URL;
    const stage2Url = ENGINE.STAGE2_SECURITY_CENTER_URL;
    const primaryFillLabel = isStage1Page
      ? "⚡ 1-Click Fill Business Info Page (Selected Portfolio)"
      : isStage2Page
        ? "⚡ 1-Click Autofill BM Verify Form (Same Udyam Details)"
        : "⚡ 1-Click Autofill This Screen";

    const nextStageBtnHtml = isStage1Page
      ? `<button class="btn primary" id="bm-goto-stage2-btn" type="button">✓ Saved Business Info → Proceed to BM Verify (Security Centre)</button>`
      : isStage2Page
        ? `<button class="btn secondary" id="bm-goto-stage1-btn" type="button">← Back to Stage 1: Business Info Page</button>`
        : "";

    if (!panelExpanded) {
      shadow.innerHTML = `
        <style>
          .pill {
            display: inline-flex; align-items: center; gap: 8px;
            background: #0f172a; color: #fff; border: 1px solid #334155;
            border-radius: 999px; padding: 9px 14px; cursor: pointer;
            font-size: 13px; font-weight: 700; box-shadow: 0 8px 24px rgba(0,0,0,0.28);
          }
          .dot { width: 9px; height: 9px; border-radius: 50%; background: ${badgeColor}; }
        </style>
        <button class="pill" id="bm-expand-btn" type="button">
          <span class="dot"></span>
          <span>BM Verify Autofill</span>
        </button>
      `;
      shadow.getElementById("bm-expand-btn").addEventListener("click", () => {
        panelExpanded = true;
        render();
      });
      return;
    }

    const f = (currentState && currentState.fields) || {};
    const reportHtml = lastReport
      ? `<div class="report ${lastReport.kind}">${escHtml(lastReport.text)}</div>`
      : "";

    const stopBanner = context.must_stop_manual
      ? `<div class="alert-stop">🛑 <strong>Manual Step Required (${escHtml(context.title)}):</strong> ${escHtml(context.guide)}</div>`
      : "";

    const demoBanner = profile.is_demo
      ? `<div class="alert-stop">⚠️ <strong>Demo data is loaded!</strong> Do not autofill fictional demo details into Meta. Open the extension workspace and upload your real Udyam PDF.</div>`
      : "";

    const missingQuickWarnings = [];
    if (hasProfile && !profile.website) missingQuickWarnings.push("HTTPS Business Website missing");
    if (hasProfile && !profile.proprietor_name) missingQuickWarnings.push("Proprietor Name not on Udyam PDF");

    const editPanelHtml = quickEditOpen
      ? `
        <div class="subpanel">
          <div class="sub-title">Edit / Add Genuine Details (Saved Locally)</div>
          <label class="fld-lbl">Business Name (Exact Udyam)</label>
          <input class="fld-in" id="qe-business_name" value="${escHtml(profile.business_name)}" />
          <label class="fld-lbl">Proprietor / Owner Name (only if genuine)</label>
          <input class="fld-in" id="qe-proprietor_name" value="${escHtml(profile.proprietor_name)}" placeholder="Leave blank if not needed" />
          <label class="fld-lbl">Business Phone / Mobile</label>
          <input class="fld-in" id="qe-mobile_number" value="${escHtml(profile.mobile_number)}" />
          <label class="fld-lbl">Genuine HTTPS Business Website</label>
          <input class="fld-in" id="qe-website" value="${escHtml(profile.website)}" placeholder="https://your-real-business-domain.com" />
          <label class="fld-lbl">State (Indian State — NEVER 'INDIA')</label>
          <input class="fld-in" id="qe-state" value="${escHtml(profile.state)}" />
          <div class="row2">
            <button class="btn primary sm" id="qe-save-btn" type="button">Save Details</button>
            <button class="btn ghost sm" id="qe-cancel-btn" type="button">Close</button>
          </div>
        </div>
      `
      : "";

    const copyFields = [
      ["Business Name", profile.business_name],
      ["Udyam Reg. No.", profile.udyam_registration_number],
      ["Street Address", profile.address_line || profile.business_address],
      ["City / District", profile.city_district],
      ["State", profile.state],
      ["PIN Code", profile.pin_code],
      ["Phone (+91)", profile.phone_intl],
      ["Website (HTTPS)", profile.website],
      ["Email", profile.official_email],
      ["WhatsApp Name", profile.whatsapp_account_name],
      ["Country", profile.country],
      ["Business Type", profile.business_type],
    ].filter(([, v]) => Boolean(v));

    const copyPanelHtml = quickCopyOpen
      ? `
        <div class="subpanel">
          <div class="sub-title">Quick Copy Genuine Udyam Details</div>
          ${copyFields
            .map(
              ([lbl, val], idx) => `
            <div class="copy-row">
              <div class="copy-info">
                <div class="copy-lbl">${escHtml(lbl)}</div>
                <div class="copy-val">${escHtml(val)}</div>
              </div>
              <button class="btn ghost xs" data-copy-idx="${idx}" type="button">Copy</button>
            </div>`
            )
            .join("")}
        </div>
      `
      : "";

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .panel {
          width: 355px; max-height: 82vh; overflow-y: auto;
          background: #ffffff; color: #0f172a;
          border: 1px solid #cbd5e1; border-radius: 12px;
          box-shadow: 0 14px 40px rgba(15, 23, 42, 0.28);
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12.5px; line-height: 1.4;
        }
        .hdr {
          background: #0f172a; color: #fff; padding: 10px 12px;
          display: flex; align-items: center; justify-content: space-between;
          border-radius: 11px 11px 0 0;
        }
        .hdr-left { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; }
        .dot { width: 9px; height: 9px; border-radius: 50%; background: ${badgeColor}; flex-shrink: 0; }
        .hdr-btns { display: flex; gap: 6px; }
        .icon-btn {
          background: #1e293b; color: #cbd5e1; border: 1px solid #334155;
          border-radius: 6px; padding: 3px 7px; cursor: pointer; font-size: 11px;
        }
        .icon-btn:hover { background: #334155; color: #fff; }
        .body { padding: 11px 12px; display: flex; flex-direction: column; gap: 9px; }
        .card {
          background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 10px;
        }
        .ctx-tag { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; color: #1d4ed8; margin-bottom: 2px; }
        .biz-line { font-weight: 700; color: #0f172a; font-size: 13px; }
        .biz-sub { color: #475569; font-size: 11.5px; margin-top: 2px; }
        .guide { color: #334155; font-size: 12px; margin-top: 5px; }
        .alert-stop {
          background: #fef2f2; color: #991b1b; border: 1px solid #fecaca;
          border-radius: 8px; padding: 8px 10px; font-size: 12px;
        }
        .alert-warn {
          background: #fffbeb; color: #92400e; border: 1px solid #fde68a;
          border-radius: 8px; padding: 7px 9px; font-size: 11.5px;
        }
        .actions { display: flex; flex-direction: column; gap: 6px; }
        .btn {
          width: 100%; border-radius: 7px; border: 1px solid transparent;
          padding: 8px 10px; font-weight: 700; font-size: 12.5px; cursor: pointer;
        }
        .btn.primary { background: #1a56db; color: #fff; }
        .btn.primary:hover { background: #1444b3; }
        .btn.green { background: #059669; color: #fff; }
        .btn.green:hover { background: #047857; }
        .btn.amber { background: #d97706; color: #fff; }
        .btn.amber:hover { background: #b45309; }
        .btn.secondary { background: #eef2ff; color: #1e40af; border-color: #c7d2fe; }
        .btn.secondary:hover { background: #e0e7ff; }
        .btn.ghost { background: #fff; color: #334155; border-color: #cbd5e1; }
        .btn.ghost:hover { background: #f1f5f9; }
        .btn.sm, .btn.xs { width: auto; flex: 1; padding: 6px 8px; font-size: 11.5px; }
        .btn.xs { padding: 4px 8px; flex: 0 0 auto; }
        .row2 { display: flex; gap: 6px; }
        .report {
          border-radius: 8px; padding: 8px 10px; font-size: 11.8px; white-space: pre-line;
        }
        .report.ok { background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
        .report.warn { background: #fffbeb; color: #92400e; border: 1px solid #fcd34d; }
        .report.err { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
        .subpanel {
          background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px;
          padding: 9px; display: flex; flex-direction: column; gap: 6px;
        }
        .sub-title { font-weight: 700; font-size: 12px; color: #0f172a; margin-bottom: 2px; }
        .fld-lbl { font-size: 11px; font-weight: 600; color: #475569; margin-top: 2px; }
        .fld-in {
          width: 100%; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px;
          font-size: 12px; color: #0f172a; background: #fff;
        }
        .copy-row {
          display: flex; align-items: center; justify-content: space-between; gap: 6px;
          background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; padding: 5px 7px;
        }
        .copy-lbl { font-size: 10.5px; color: #64748b; font-weight: 600; }
        .copy-val { font-size: 11.5px; color: #0f172a; word-break: break-word; }
        .stepper { display: flex; gap: 5px; }
        .step-pill {
          flex: 1; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155;
          border-radius: 7px; padding: 6px 7px; font-size: 11px; font-weight: 700;
          cursor: pointer; text-align: center;
        }
        .step-pill.active { background: #eff6ff; border-color: #2563eb; color: #1d4ed8; }
        .step-pill.done { background: #ecfdf5; border-color: #10b981; color: #047857; }
        .foot {
          font-size: 10.5px; color: #64748b; border-top: 1px solid #e2e8f0;
          padding-top: 6px; line-height: 1.35;
        }
      </style>
      <div class="panel">
        <div class="hdr">
          <div class="hdr-left">
            <span class="dot"></span>
            <span>BM Verify Autofill</span>
          </div>
          <div class="hdr-btns">
            <button class="icon-btn" id="bm-refresh-btn" type="button" title="Refresh detected Meta screen">↻</button>
            <button class="icon-btn" id="bm-min-btn" type="button" title="Minimize">—</button>
          </div>
        </div>
        <div class="body">
          <div class="stepper">
            <button class="step-pill ${isStage1Page ? "active" : stage1Done ? "done" : ""}" id="bm-nav-stage1" type="button">
              ${stage1Done ? "✓" : "1"} · Fill Business Info
            </button>
            <button class="step-pill ${isStage2Page ? "active" : ""}" id="bm-nav-stage2" type="button">
              2 · BM Verify (Security)
            </button>
          </div>
          ${stopBanner}
          ${demoBanner}
          <div class="card">
            <div class="ctx-tag">Detected Screen: ${escHtml(context.title)}</div>
            <div class="biz-line">${hasProfile ? escHtml(profile.business_name || "(Name missing)") : "No Udyam PDF Loaded Yet"}</div>
            <div class="biz-sub">${
              hasProfile
                ? `${escHtml(profile.udyam_registration_number || "No Reg No.")} · ${escHtml(profile.city_district || "")}${profile.state ? ", " + escHtml(profile.state) : ""}`
                : "Open the extension workspace to upload your official Udyam PDF."
            }</div>
            <div class="guide">${escHtml(context.guide)}</div>
          </div>
          ${
            missingQuickWarnings.length
              ? `<div class="alert-warn">⚠️ Needs your genuine input before verification: <strong>${escHtml(missingQuickWarnings.join(" · "))}</strong></div>`
              : ""
          }
          <div class="actions">
            <button class="btn green" id="bm-autofill-btn" type="button">${escHtml(primaryFillLabel)}</button>
            ${nextStageBtnHtml}
            <button class="btn secondary" id="bm-attach-pdf-btn" type="button">📎 Attach Original Udyam PDF</button>
            <div class="row2">
              <button class="btn secondary sm" id="bm-guide-btn" type="button">🧭 Highlight Safe Choice</button>
              <button class="btn ghost sm" id="bm-edit-toggle-btn" type="button">✏️ Edit Details</button>
              <button class="btn ghost sm" id="bm-copy-toggle-btn" type="button">📋 Copy</button>
            </div>
          </div>
          ${reportHtml}
          ${editPanelHtml}
          ${copyPanelHtml}
          <div class="foot">
            Visible user-triggered assistant · Uses only genuine Udyam PDF details · Never bypasses OTP/CAPTCHA · Never auto-submits final Submit.
          </div>
        </div>
      </div>
    `;

    shadow.getElementById("bm-min-btn").addEventListener("click", () => {
      panelExpanded = false;
      render();
    });
    shadow.getElementById("bm-refresh-btn").addEventListener("click", async () => {
      await refreshState();
      lastReport = { kind: "ok", text: "Refreshed saved Udyam details and re-checked current Meta screen." };
      render();
    });

    shadow.getElementById("bm-nav-stage1").addEventListener("click", () => {
      window.location.href = stage1Url;
    });
    shadow.getElementById("bm-nav-stage2").addEventListener("click", () => {
      window.location.href = stage2Url;
    });
    const gotoStage2Btn = shadow.getElementById("bm-goto-stage2-btn");
    if (gotoStage2Btn) {
      gotoStage2Btn.addEventListener("click", async () => {
        await sendBg({ type: "MARK_STAGE1_SAVED" });
        if (currentState) {
          currentState.workflow_progress = { ...(currentState.workflow_progress || {}), stage1_business_info_saved: true };
        }
        window.location.href = stage2Url;
      });
    }
    const gotoStage1Btn = shadow.getElementById("bm-goto-stage1-btn");
    if (gotoStage1Btn) {
      gotoStage1Btn.addEventListener("click", () => {
        window.location.href = stage1Url;
      });
    }

    shadow.getElementById("bm-autofill-btn").addEventListener("click", async () => {
      await runAutofillFromUserClick();
    });

    shadow.getElementById("bm-attach-pdf-btn").addEventListener("click", async () => {
      await refreshState();
      const pdfRes = await sendBg({ type: "GET_ORIGINAL_PDF_BASE64" });
      if (!pdfRes || !pdfRes.ok) {
        lastReport = { kind: "warn", text: (pdfRes && pdfRes.error) || "Upload your original Udyam .pdf in the extension workspace first." };
        render();
        return;
      }
      const res = ENGINE.attachOriginalPdfToVisibleInput(document, pdfRes);
      lastReport = {
        kind: res.attached ? "ok" : "warn",
        text: (res.has_screenshot_warning ? "⚠️ Screenshot (.jpg/.png) detected in modal — remove it and attach the original .pdf!\n" : "") + res.reason,
      };
      render();
    });

    shadow.getElementById("bm-guide-btn").addEventListener("click", () => {
      const hits = ENGINE.highlightSafeChoices(document, currentState);
      lastReport = hits.length
        ? { kind: "ok", text: `Highlighted safe choice(s) on screen: ${hits.map((h) => h.label).join(", ")}. Click the highlighted option manually.` }
        : { kind: "warn", text: "No preset choice matched this view. Use the screen guidance shown above." };
      render();
    });

    shadow.getElementById("bm-edit-toggle-btn").addEventListener("click", () => {
      quickEditOpen = !quickEditOpen;
      quickCopyOpen = false;
      render();
    });

    shadow.getElementById("bm-copy-toggle-btn").addEventListener("click", () => {
      quickCopyOpen = !quickCopyOpen;
      quickEditOpen = false;
      render();
    });

    if (quickEditOpen) {
      shadow.getElementById("qe-cancel-btn").addEventListener("click", () => {
        quickEditOpen = false;
        render();
      });
      shadow.getElementById("qe-save-btn").addEventListener("click", async () => {
        const payload = {
          business_name: shadow.getElementById("qe-business_name").value,
          proprietor_name: shadow.getElementById("qe-proprietor_name").value,
          mobile_number: shadow.getElementById("qe-mobile_number").value,
          website: shadow.getElementById("qe-website").value,
          state: shadow.getElementById("qe-state").value,
        };
        const res = await sendBg({ type: "SAVE_QUICK_FIELDS", fields: payload });
        if (res && res.ok) {
          currentState = res.state;
          quickEditOpen = false;
          lastReport = { kind: "ok", text: "Saved updated genuine details locally. Click '1-Click Autofill This Screen' to apply them." };
        } else {
          lastReport = { kind: "err", text: (res && res.error) || "Could not save details." };
        }
        render();
      });
    }

    if (quickCopyOpen) {
      shadow.querySelectorAll("[data-copy-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-copy-idx"));
          const pair = copyFields[idx];
          if (pair) copyText(pair[1], btn);
        });
      });
    }
  }

  async function runAutofillFromUserClick() {
    await refreshState();
    const result = ENGINE.autofillVisibleFormFields(document, currentState);
    if (result.guardrail_stopped) {
      lastReport = { kind: "err", text: result.message };
      render();
      return result;
    }
    if (!result.ok) {
      lastReport = { kind: "warn", text: result.message };
      render();
      return result;
    }

    const lines = [result.message];
    if (result.filled.length) {
      lines.push("Filled: " + result.filled.map((f) => `${f.label} = ${f.value}`).join(" | "));
    }
    if (result.missing_in_profile.length) {
      lines.push("Missing genuine details (not fabricated): " + result.missing_in_profile.map((m) => m.label).join(", "));
    }
    if (result.skipped.length) {
      lines.push("Protected/optional fields left blank: " + result.skipped.join(", "));
    }
    if (result.context && result.context.must_confirm_manual_submit) {
      lines.push("🛑 STOP BEFORE SUBMIT: Review every highlighted field and click Submit yourself.");
    }
    lastReport = { kind: result.filled.length ? "ok" : "warn", text: lines.join("\n") };
    render();
    return result;
  }

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.type === "RUN_AUTOFILL_NOW") {
        panelExpanded = true;
        runAutofillFromUserClick().then((res) => sendResponse(res));
        return true;
      }
    });
  }

  // Lightly refresh detected screen label when Meta opens/closes a modal
  let debounceTimer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!shadow.activeElement) {
        render();
      }
    }, 800);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  refreshState().then(() => render());
})();
