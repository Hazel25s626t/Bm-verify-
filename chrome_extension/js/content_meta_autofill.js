/**
 * Persistent Visible Floating Autofill & BM Verify Panel for https://business.facebook.com/* (v2.1.0).
 *
 * Reliability & UI improvements:
 *  - Mounts on document.documentElement (never wiped out by Meta React body re-renders)
 *    with a lightweight self-healing watchdog so buttons NEVER vanish in BM Verify / Security Centre.
 *  - Positioned top-right (top: 74px; right: 16px) above Meta UI, never covered by Meta chat widget.
 *  - ALL BM Verify & Business Info buttons ALWAYS visible and working in one compact place:
 *    1. 1-Click Autofill Current Page / BM Verify Form
 *    2. Find & Click Safe Meta Step Button (Start Verification / Edit / Continue / Next — NEVER Submit!)
 *    3. Select Safe Options (India / Sole Proprietorship / Registered / My business isn't listed)
 *    4. Attach Original Udyam PDF (works with hidden <input type="file"> or highlights Upload button)
 *    5. Live Page Audit vs Udyam PDF + Manual Input Picker + Inline Edit & Quick Copy.
 *
 * Safety & transparency guarantees:
 *  - Visible UI only — zero stealth, zero anti-detection, zero CAPTCHA/OTP bypass, zero auto-submit.
 */

(function () {
  "use strict";

  const ENGINE = (typeof globalThis !== "undefined" && globalThis.BmVerifyAutofillEngine) || null;
  if (!ENGINE) return;

  const HOST_ID = ENGINE.ASSISTANT_HOST_ID || "bm-verify-autofill-assistant-v2";
  if (globalThis.__bmVerifyAssistantLoaded && document.getElementById(HOST_ID)) {
    globalThis.__bmVerifyAssistantLoaded.expandAndRender();
    return;
  }

  let currentState = null;
  let panelExpanded = true;
  let quickEditOpen = false;
  let quickCopyOpen = false;
  let manualFillOpen = false;
  let metaStepsOpen = false;
  let lastReport = null;
  let lastUnmatchedInputs = [];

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

  function ensureHost() {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = HOST_ID;
      host.style.setProperty("all", "initial", "important");
      host.style.setProperty("position", "fixed", "important");
      host.style.setProperty("top", "74px", "important");
      host.style.setProperty("right", "16px", "important");
      host.style.setProperty("z-index", "2147483647", "important");
      host.style.setProperty("font-family", '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', "important");
      (document.documentElement || document.body).appendChild(host);
      host.__bmShadow = host.attachShadow({ mode: "open" });
    } else if (!host.__bmShadow) {
      host.__bmShadow = host.attachShadow({ mode: "open" });
    }
    return host.__bmShadow;
  }

  function render() {
    if (!document.documentElement && !document.body) return;
    const shadow = ensureHost();
    const profile = ENGINE.flattenProfileForAutofill(currentState);
    const scope = ENGINE.getActiveFormScope(document);
    const pageText = (scope && scope.innerText) || (document.body && document.body.innerText) || "";
    const context = ENGINE.detectMetaPageContext(pageText, window.location.href, document);
    const visibleMetaBtns = ENGINE.findVisibleMetaButtons(document);
    const visibleInputs = ENGINE.collectEditableControls(document);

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

    if (!panelExpanded) {
      shadow.innerHTML = `
        <style>
          .pill {
            display: inline-flex; align-items: center; gap: 8px;
            background: #0f172a; color: #fff; border: 2px solid #10b981;
            border-radius: 999px; padding: 10px 16px; cursor: pointer;
            font-size: 13px; font-weight: 700; box-shadow: 0 10px 28px rgba(0,0,0,0.32);
          }
          .dot { width: 10px; height: 10px; border-radius: 50%; background: ${badgeColor}; }
        </style>
        <button class="pill" id="bm-expand-btn" type="button">
          <span class="dot"></span>
          <span>⚡ Open BM Verify Panel</span>
        </button>
      `;
      shadow.getElementById("bm-expand-btn").addEventListener("click", () => {
        panelExpanded = true;
        render();
      });
      return;
    }

    const reportHtml = lastReport
      ? `<div class="report ${lastReport.kind}">${escHtml(lastReport.text)}</div>`
      : "";

    const stopBanner = context.must_stop_manual
      ? `<div class="alert-stop">🛑 <strong>Manual Step Required (${escHtml(context.title)}):</strong> ${escHtml(context.guide)}</div>`
      : "";

    const demoBanner = profile.is_demo
      ? `<div class="alert-stop">⚠️ <strong>Demo data loaded!</strong> Do not autofill fictional demo details into Meta. Open the extension workspace and upload your real Udyam PDF.</div>`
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
          <label class="fld-lbl">Udyam Registration Number</label>
          <input class="fld-in" id="qe-udyam_registration_number" value="${escHtml(profile.udyam_registration_number)}" />
          <label class="fld-lbl">Proprietor / Owner Name (only if genuine)</label>
          <input class="fld-in" id="qe-proprietor_name" value="${escHtml(profile.proprietor_name)}" placeholder="Leave blank if not needed" />
          <label class="fld-lbl">Business Phone / Mobile</label>
          <input class="fld-in" id="qe-mobile_number" value="${escHtml(profile.mobile_number)}" />
          <label class="fld-lbl">Genuine HTTPS Business Website</label>
          <input class="fld-in" id="qe-website" value="${escHtml(profile.website)}" placeholder="https://your-real-business-domain.com" />
          <label class="fld-lbl">Street Address</label>
          <input class="fld-in" id="qe-address_line" value="${escHtml(profile.address_line || profile.business_address)}" />
          <div class="row2">
            <div style="flex:1">
              <label class="fld-lbl">City / District</label>
              <input class="fld-in" id="qe-city_district" value="${escHtml(profile.city_district)}" />
            </div>
            <div style="flex:1">
              <label class="fld-lbl">State (NOT 'INDIA')</label>
              <input class="fld-in" id="qe-state" value="${escHtml(profile.state)}" />
            </div>
            <div style="width:90px">
              <label class="fld-lbl">PIN Code</label>
              <input class="fld-in" id="qe-pin_code" value="${escHtml(profile.pin_code)}" />
            </div>
          </div>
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

    const visibleNonSubmitBtns = visibleMetaBtns.filter((b) => !b.is_final_submit);
    const visibleSubmitBtns = visibleMetaBtns.filter((b) => b.is_final_submit);
    const metaStepsHtml = metaStepsOpen
      ? `
        <div class="subpanel">
          <div class="sub-title">Visible Meta Buttons Detected on This Screen (${visibleMetaBtns.length})</div>
          ${
            visibleNonSubmitBtns.length
              ? visibleNonSubmitBtns
                  .map(
                    (b, idx) => `
                <div class="copy-row">
                  <div class="copy-info">
                    <div class="copy-lbl">Safe Navigation Button</div>
                    <div class="copy-val"><strong>${escHtml(b.text)}</strong></div>
                  </div>
                  <div style="display:flex;gap:4px">
                    <button class="btn ghost xs" data-hl-btn="${idx}" type="button">Highlight</button>
                    <button class="btn primary xs" data-click-btn="${idx}" type="button">Click</button>
                  </div>
                </div>`
                  )
                  .join("")
              : `<div class="muted-note">No Start/Edit/Continue/Next button visible yet. If you are on Security Centre main page, scroll down to 'Business Verification' or click 'Start Verification' / 'Edit' directly in Meta.</div>`
          }
          ${
            visibleSubmitBtns.length
              ? `<div class="alert-warn" style="margin-top:4px">🛑 Final Submit button (${escHtml(visibleSubmitBtns.map((b) => b.text).join(", "))}) detected — review every field manually in Meta and click Submit yourself!</div>`
              : ""
          }
        </div>
      `
      : "";

    const manualFillHtml = manualFillOpen
      ? `
        <div class="subpanel">
          <div class="sub-title">Fill Any Visible Input Manually (${visibleInputs.length} found on screen)</div>
          ${
            visibleInputs.length
              ? visibleInputs
                  .slice(0, 10)
                  .map((el, idx) => {
                    const desc = ENGINE.isSkippableInputDescriptor({
                      label: el.getAttribute && el.getAttribute("aria-label"),
                      placeholder: el.placeholder,
                      name: el.name,
                      type: el.type,
                    })
                      ? "Protected (OTP/Code)"
                      : (el.placeholder || (el.getAttribute && el.getAttribute("aria-label")) || el.name || `Input #${idx + 1}`);
                    if (/protected/i.test(desc)) return "";
                    return `
                      <div class="copy-row" style="flex-direction:column;align-items:stretch;gap:4px">
                        <div class="copy-lbl">Target #${idx + 1}: ${escHtml(desc)}</div>
                        <div style="display:flex;gap:4px">
                          <select class="fld-in" id="mf-key-${idx}" style="padding:4px 6px;font-size:11.5px">
                            <option value="business_name">Business Name (${escHtml(profile.business_name)})</option>
                            <option value="udyam_registration_number">Udyam Reg. No. (${escHtml(profile.udyam_registration_number)})</option>
                            <option value="address_line">Street Address</option>
                            <option value="city_district">City (${escHtml(profile.city_district)})</option>
                            <option value="state">State (${escHtml(profile.state)})</option>
                            <option value="pin_code">PIN Code (${escHtml(profile.pin_code)})</option>
                            <option value="phone_10digit">Phone 10-digit (${escHtml(profile.phone_10digit)})</option>
                            <option value="phone_intl">Phone +91 (${escHtml(profile.phone_intl)})</option>
                            <option value="website">Website (${escHtml(profile.website || "missing")})</option>
                          </select>
                          <button class="btn green xs" data-fill-input="${idx}" type="button">Fill</button>
                        </div>
                      </div>`;
                  })
                  .join("")
              : `<div class="muted-note">No editable text inputs visible right now. Click 'Edit' or 'Start Verification' in Meta first.</div>`
          }
        </div>
      `
      : "";

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .panel {
          width: 375px; max-height: 84vh; overflow-y: auto;
          background: #ffffff; color: #0f172a;
          border: 2px solid #1e293b; border-radius: 12px;
          box-shadow: 0 16px 44px rgba(15, 23, 42, 0.34);
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12.5px; line-height: 1.38;
        }
        .hdr {
          background: #0f172a; color: #fff; padding: 9px 11px;
          display: flex; align-items: center; justify-content: space-between;
          border-radius: 10px 10px 0 0;
        }
        .hdr-left { display: flex; align-items: center; gap: 7px; font-weight: 700; font-size: 13px; }
        .dot { width: 9px; height: 9px; border-radius: 50%; background: ${badgeColor}; flex-shrink: 0; }
        .hdr-btns { display: flex; gap: 5px; }
        .icon-btn {
          background: #1e293b; color: #e2e8f0; border: 1px solid #475569;
          border-radius: 6px; padding: 3px 7px; cursor: pointer; font-size: 11px; font-weight: 700;
        }
        .icon-btn:hover { background: #334155; color: #fff; }
        .body { padding: 10px 11px; display: flex; flex-direction: column; gap: 8px; }
        .stepper { display: flex; gap: 5px; }
        .step-pill {
          flex: 1; border: 1.5px solid #cbd5e1; background: #f8fafc; color: #1e293b;
          border-radius: 7px; padding: 6px 6px; font-size: 11px; font-weight: 700;
          cursor: pointer; text-align: center;
        }
        .step-pill.active { background: #eff6ff; border-color: #2563eb; color: #1d4ed8; }
        .step-pill.done { background: #ecfdf5; border-color: #10b981; color: #047857; }
        .card {
          background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 9px;
        }
        .ctx-tag { font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.03em; color: #1d4ed8; margin-bottom: 2px; }
        .biz-line { font-weight: 700; color: #0f172a; font-size: 13px; }
        .biz-sub { color: #475569; font-size: 11.5px; margin-top: 2px; }
        .stats-row { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
        .stat-chip { font-size: 10.5px; font-weight: 700; padding: 2px 6px; border-radius: 5px; background: #e2e8f0; color: #1e293b; }
        .guide { color: #334155; font-size: 11.8px; margin-top: 5px; }
        .alert-stop {
          background: #fef2f2; color: #991b1b; border: 1px solid #fecaca;
          border-radius: 8px; padding: 7px 9px; font-size: 11.8px;
        }
        .alert-warn {
          background: #fffbeb; color: #92400e; border: 1px solid #fde68a;
          border-radius: 8px; padding: 6px 8px; font-size: 11.3px;
        }
        .actions { display: flex; flex-direction: column; gap: 5px; }
        .btn {
          width: 100%; border-radius: 7px; border: 1px solid transparent;
          padding: 8px 9px; font-weight: 700; font-size: 12px; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center; gap: 4px;
        }
        .btn.primary { background: #1a56db; color: #fff; }
        .btn.primary:hover { background: #1444b3; }
        .btn.green { background: #059669; color: #fff; font-size: 12.8px; padding: 9px 10px; }
        .btn.green:hover { background: #047857; }
        .btn.amber { background: #d97706; color: #fff; }
        .btn.amber:hover { background: #b45309; }
        .btn.secondary { background: #eef2ff; color: #1e40af; border-color: #93c5fd; }
        .btn.secondary:hover { background: #dbeafe; }
        .btn.ghost { background: #fff; color: #1e293b; border-color: #cbd5e1; }
        .btn.ghost:hover { background: #f1f5f9; }
        .btn.sm { width: auto; flex: 1; padding: 6px 6px; font-size: 11px; }
        .btn.xs { width: auto; padding: 4px 7px; font-size: 11px; flex: 0 0 auto; }
        .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
        .row3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px; }
        .report {
          border-radius: 8px; padding: 8px 9px; font-size: 11.6px; white-space: pre-wrap; word-break: break-word;
        }
        .report.ok { background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
        .report.warn { background: #fffbeb; color: #92400e; border: 1px solid #fcd34d; }
        .report.err { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
        .subpanel {
          background: #f8fafc; border: 1px solid #94a3b8; border-radius: 8px;
          padding: 8px; display: flex; flex-direction: column; gap: 5px;
        }
        .sub-title { font-weight: 700; font-size: 11.8px; color: #0f172a; margin-bottom: 2px; }
        .muted-note { font-size: 11px; color: #475569; }
        .fld-lbl { font-size: 10.8px; font-weight: 600; color: #475569; margin-top: 2px; display: block; }
        .fld-in {
          width: 100%; padding: 5px 7px; border: 1px solid #cbd5e1; border-radius: 6px;
          font-size: 11.8px; color: #0f172a; background: #fff;
        }
        .copy-row {
          display: flex; align-items: center; justify-content: space-between; gap: 5px;
          background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; padding: 5px 7px;
        }
        .copy-lbl { font-size: 10.2px; color: #64748b; font-weight: 600; }
        .copy-val { font-size: 11.3px; color: #0f172a; word-break: break-word; }
        .foot {
          font-size: 10.2px; color: #64748b; border-top: 1px solid #e2e8f0;
          padding-top: 5px; line-height: 1.32;
        }
      </style>
      <div class="panel">
        <div class="hdr">
          <div class="hdr-left">
            <span class="dot"></span>
            <span>BM Verify Autofill</span>
          </div>
          <div class="hdr-btns">
            <button class="icon-btn" id="bm-refresh-btn" type="button" title="Refresh & re-scan Meta screen">↻ Scan</button>
            <button class="icon-btn" id="bm-min-btn" type="button" title="Minimize">—</button>
          </div>
        </div>
        <div class="body">
          <div class="stepper">
            <button class="step-pill ${isStage1Page ? "active" : stage1Done ? "done" : ""}" id="bm-nav-stage1" type="button">
              ${stage1Done ? "✓" : "1"} · Business Info Page
            </button>
            <button class="step-pill ${isStage2Page ? "active" : ""}" id="bm-nav-stage2" type="button">
              2 · BM Verify (Security)
            </button>
          </div>
          ${stopBanner}
          ${demoBanner}
          <div class="card">
            <div class="ctx-tag">${escHtml(context.title)}</div>
            <div class="biz-line">${hasProfile ? escHtml(profile.business_name || "(Name missing)") : "No Udyam PDF Loaded Yet"}</div>
            <div class="biz-sub">${
              hasProfile
                ? `${escHtml(profile.udyam_registration_number || "No Reg No.")} · ${escHtml(profile.city_district || "")}${profile.state ? ", " + escHtml(profile.state) : ""}`
                : "Open the extension workspace to upload your official Udyam PDF."
            }</div>
            <div class="stats-row">
              <span class="stat-chip">Inputs: ${visibleInputs.length}</span>
              <span class="stat-chip">Meta Buttons: ${visibleNonSubmitBtns.length}</span>
              <span class="stat-chip">${isStage2Page ? "Mode: BM Verify" : "Mode: Business Info"}</span>
            </div>
            <div class="guide">${escHtml(context.guide)}</div>
          </div>
          ${
            missingQuickWarnings.length
              ? `<div class="alert-warn">⚠️ Missing genuine details: <strong>${escHtml(missingQuickWarnings.join(" · "))}</strong> — click 'Edit Details' below to add them.</div>`
              : ""
          }
          <div class="actions">
            <button class="btn green" id="bm-autofill-btn" type="button">
              ${isStage2Page ? "⚡ 1-Click Autofill BM Verify Form" : "⚡ 1-Click Fill Business Info / Form"}
            </button>
            <div class="grid2">
              <button class="btn primary sm" id="bm-meta-steps-btn" type="button">▶ Meta Step Button (${visibleNonSubmitBtns.length})</button>
              <button class="btn amber sm" id="bm-guide-btn" type="button">✅ Select Safe Choices</button>
            </div>
            <div class="grid2">
              <button class="btn secondary sm" id="bm-attach-pdf-btn" type="button">📎 Attach Udyam PDF</button>
              <button class="btn secondary sm" id="bm-audit-btn" type="button">🔍 Check Screen vs PDF</button>
            </div>
            ${
              isStage1Page
                ? `<button class="btn secondary" id="bm-goto-stage2-btn" type="button">✓ Saved Business Info → Open BM Verify (Security Centre)</button>`
                : `<button class="btn ghost" id="bm-goto-stage1-btn" type="button">← Back to Stage 1: Business Info Page</button>`
            }
            <div class="row3">
              <button class="btn ghost sm" id="bm-manual-fill-btn" type="button">🎯 Fill Input</button>
              <button class="btn ghost sm" id="bm-edit-toggle-btn" type="button">✏️ Edit Details</button>
              <button class="btn ghost sm" id="bm-copy-toggle-btn" type="button">📋 Copy</button>
            </div>
          </div>
          ${reportHtml}
          ${metaStepsHtml}
          ${manualFillHtml}
          ${editPanelHtml}
          ${copyPanelHtml}
          <div class="foot">
            Visible user-triggered assistant · Uses genuine Udyam PDF details · Never bypasses OTP/CAPTCHA · Never auto-clicks final Submit.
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
      lastReport = { kind: "ok", text: `Re-scanned screen: ${visibleInputs.length} input(s) and ${visibleNonSubmitBtns.length} safe Meta button(s) detected.` };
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

    shadow.getElementById("bm-meta-steps-btn").addEventListener("click", () => {
      metaStepsOpen = !metaStepsOpen;
      manualFillOpen = false;
      quickEditOpen = false;
      quickCopyOpen = false;
      render();
    });

    shadow.getElementById("bm-guide-btn").addEventListener("click", () => {
      const hits = ENGINE.highlightSafeChoices(document, currentState, { autoClick: true });
      lastReport = hits.length
        ? { kind: "ok", text: `Selected & highlighted safe choice(s): ${hits.map((h) => h.label).join(", ")}. Check the screen and click Next/Continue manually.` }
        : { kind: "warn", text: "No preset radio/option (India / Sole Proprietorship / Registered / My business isn't listed) visible right now." };
      render();
    });

    shadow.getElementById("bm-attach-pdf-btn").addEventListener("click", async () => {
      await runAttachPdfFromUserClick();
    });

    shadow.getElementById("bm-audit-btn").addEventListener("click", async () => {
      await refreshState();
      const audit = ENGINE.auditVisiblePageAgainstProfile(document, currentState);
      lastReport = {
        kind: audit.ok ? "ok" : "warn",
        text: audit.findings.join("\n"),
      };
      render();
    });

    shadow.getElementById("bm-manual-fill-btn").addEventListener("click", () => {
      manualFillOpen = !manualFillOpen;
      metaStepsOpen = false;
      quickEditOpen = false;
      quickCopyOpen = false;
      render();
    });

    shadow.getElementById("bm-edit-toggle-btn").addEventListener("click", () => {
      quickEditOpen = !quickEditOpen;
      quickCopyOpen = false;
      manualFillOpen = false;
      metaStepsOpen = false;
      render();
    });

    shadow.getElementById("bm-copy-toggle-btn").addEventListener("click", () => {
      quickCopyOpen = !quickCopyOpen;
      quickEditOpen = false;
      manualFillOpen = false;
      metaStepsOpen = false;
      render();
    });

    // Bind visible Meta step button highlight & explicit safe click
    shadow.querySelectorAll("[data-hl-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-hl-btn"));
        const target = visibleNonSubmitBtns[idx];
        if (target && target.element) {
          target.element.style.outline = "3px solid #f59e0b";
          target.element.style.boxShadow = "0 0 0 4px rgba(245,158,11,0.28)";
          if (target.element.scrollIntoView) target.element.scrollIntoView({ behavior: "smooth", block: "center" });
          lastReport = { kind: "ok", text: `Highlighted Meta button '${target.text}' in amber on screen.` };
          render();
        }
      });
    });
    shadow.querySelectorAll("[data-click-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-click-btn"));
        const target = visibleNonSubmitBtns[idx];
        if (target && !target.is_final_submit && target.element && typeof target.element.click === "function") {
          lastReport = { kind: "ok", text: `Clicked safe Meta button '${target.text}'. Re-scan inputs after the screen updates.` };
          target.element.click();
          setTimeout(() => render(), 600);
        }
      });
    });

    // Bind manual input fill
    shadow.querySelectorAll("[data-fill-input]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-fill-input"));
        const sel = shadow.getElementById(`mf-key-${idx}`);
        if (!sel) return;
        const res = ENGINE.fillInputByIndexWithFieldKey(document, idx, sel.value, currentState);
        lastReport = { kind: res.ok ? "ok" : "warn", text: res.message };
        render();
      });
    });

    if (quickEditOpen) {
      shadow.getElementById("qe-cancel-btn").addEventListener("click", () => {
        quickEditOpen = false;
        render();
      });
      shadow.getElementById("qe-save-btn").addEventListener("click", async () => {
        const payload = {
          business_name: shadow.getElementById("qe-business_name").value,
          udyam_registration_number: shadow.getElementById("qe-udyam_registration_number").value,
          proprietor_name: shadow.getElementById("qe-proprietor_name").value,
          mobile_number: shadow.getElementById("qe-mobile_number").value,
          website: shadow.getElementById("qe-website").value,
          address_line: shadow.getElementById("qe-address_line").value,
          city_district: shadow.getElementById("qe-city_district").value,
          state: shadow.getElementById("qe-state").value,
          pin_code: shadow.getElementById("qe-pin_code").value,
        };
        const res = await sendBg({ type: "SAVE_QUICK_FIELDS", fields: payload });
        if (res && res.ok) {
          currentState = res.state;
          quickEditOpen = false;
          lastReport = { kind: "ok", text: "Saved updated genuine details locally! Click '1-Click Autofill' to apply them." };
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

    lastUnmatchedInputs = result.unmatchedEmptyFields || [];
    if (!result.filled.length && lastUnmatchedInputs.length) {
      manualFillOpen = true;
    }

    const lines = [result.message];
    if (result.filled.length) {
      lines.push("Filled: " + result.filled.map((f) => `${f.label} = ${f.value}`).join(" | "));
    }
    if (result.missing_in_profile.length) {
      lines.push("Missing genuine details (not fabricated): " + result.missing_in_profile.map((m) => m.label).join(", "));
    }
    if (result.skipped.length) {
      lines.push("Protected/optional left blank: " + result.skipped.join(", "));
    }
    if (result.context && result.context.must_confirm_manual_submit) {
      lines.push("🛑 STOP BEFORE SUBMIT: Review every green-highlighted field against your Udyam PDF and click Submit yourself.");
    }
    lastReport = { kind: result.filled.length ? "ok" : "warn", text: lines.join("\n") };
    render();
    return result;
  }

  async function runAttachPdfFromUserClick() {
    await refreshState();
    const pdfRes = await sendBg({ type: "GET_ORIGINAL_PDF_BASE64" });
    if (!pdfRes || !pdfRes.ok) {
      lastReport = { kind: "warn", text: (pdfRes && pdfRes.error) || "Upload your original Udyam .pdf in the extension workspace first." };
      render();
      return { attached: false };
    }
    const res = ENGINE.attachOriginalPdfToVisibleInput(document, pdfRes);
    lastReport = {
      kind: res.attached ? "ok" : "warn",
      text: (res.has_screenshot_warning ? "⚠️ Screenshot (.jpg/.png) detected — remove it and attach your original .pdf!\n" : "") + res.reason,
    };
    render();
    return res;
  }

  // Expose idempotent re-open hook in case popup / workspace re-injects the script
  globalThis.__bmVerifyAssistantLoaded = {
    expandAndRender: async () => {
      panelExpanded = true;
      await refreshState();
      render();
    },
  };

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "PING_PANEL") {
        sendResponse({ ok: true, mounted: true });
        return true;
      }
      if (msg.type === "SHOW_PANEL_EXPANDED") {
        panelExpanded = true;
        refreshState().then(() => {
          lastReport = { kind: "ok", text: "BM Verify Autofill panel is active and ready! All buttons are visible below." };
          render();
          sendResponse({ ok: true });
        });
        return true;
      }
      if (msg.type === "RUN_AUTOFILL_NOW") {
        panelExpanded = true;
        runAutofillFromUserClick().then((res) => sendResponse(res));
        return true;
      }
      if (msg.type === "ATTACH_PDF_NOW") {
        panelExpanded = true;
        runAttachPdfFromUserClick().then((res) => sendResponse(res));
        return true;
      }
    });
  }

  // Self-healing watchdog: ensures host is ALWAYS mounted on documentElement even after Meta SPA navigation!
  setInterval(() => {
    if (!document.getElementById(HOST_ID) && (document.documentElement || document.body)) {
      render();
    }
  }, 2000);

  let debounceTimer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!document.getElementById(HOST_ID)) {
        render();
      }
    }, 800);
  });
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true });
  }

  refreshState().then(() => render());
})();
