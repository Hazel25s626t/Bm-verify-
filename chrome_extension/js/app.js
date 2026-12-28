/**
 * BM Verify Auto-Pilot v3.2.28 — Pro Command Center Application Controller.
 *
 * Connects:
 *  - Local Udyam PDF extraction (100% browser-local, original PDF locked unmodified)
 *  - Live editable profile & validation
 *  - Auto-Pilot configuration (Country, Business Type, Registration Status, Method, Portfolio Guard)
 *  - 1-click 2-stage Meta launch (Stage 1 Business Info -> Stage 2 Security Centre BM Verify)
 *  - Live Meta tab indicator & screen mismatch auditor
 *  - Readiness checklist & 13-screen real Meta flow preview
 */
(function () {
  "use strict";

  const M = globalThis.BmVerifyModels;
  const Geo = globalThis.BmVerifyIndiaGeo;
  const V = globalThis.BmVerifyValidator;
  const CL = globalThis.BmVerifyChecklist;
  const S = globalThis.BmVerifyStore;
  const EX = globalThis.BmVerifyExtractor;
  const AF = globalThis.BmVerifyAutofillEngine;

  let appState = null;
  let localPdfObjectUrl = null;

  const $ = (id) => document.getElementById(id);

  const FORM_FIELDS = [
    "business_name",
    "udyam_registration_number",
    "proprietor_name",
    "constitution",
    "address_line",
    "business_address",
    "city_district",
    "state",
    "pin_code",
    "business_activity",
    "mobile_number",
    "official_email",
    "website",
  ];

  const FLOW_STEPS = [
    "Stage 1 · Business Info (/latest/settings/business_info) → Click 'Business details → Edit', overwrite Name/Address/City/State/PIN/Phone/Website, Save.",
    "Stage 1.5 · WhatsApp accounts (/latest/settings/whatsapp_accounts) → Create WhatsApp Business account: account/display name = your business name, category 'Professional Services', 'Display name only' (any code/CAPTCHA stays manual).",
    "Stage 2 · Security Centre (/latest/settings/security_center) → Recognises Verified / Pending submission (Continue) / Pending review; otherwise 'Start verification' under Business Verification.",
    "Stage 2.2 · Verify <Portfolio> welcome modal → Click 'Get started'.",
    "Stage 2.3 · Select a country → Auto-select 'India' → Click 'Next'.",
    "Stage 2.4 · Select your business type → Auto-select 'Sole Proprietorship' → Click 'Next'.",
    "Stage 2.5 · Officially registered? → Auto-select dashboard Step 2 choice (default 'Registered' — form matches the Udyam certificate uploaded in the document step) → Click 'Next'.",
    "Stage 2.6 · Add business details (Identity) → Fill Tax ID/Registration Number (UDYAM-...) & Business Name → Click 'Next'.",
    "Stage 2.7 · Add business details (Address) → Fill Street Address, Town/City, Indian State (replaces INDIA), PIN Code → Click 'Next'.",
    "Stage 2.8 · Add business details (Contact) → Fill +91 Phone Number & genuine HTTPS Website (replaces yopmail.com; blank website — not on Udyam PDF — still taps Next once) → Click 'Next'.",
    "Stage 2.9 · Select your business → If exact match absent, auto-select 'My business isn't listed' → Click 'Next'.",
    "Stage 2.10 · Verify with document & connection check → Select 'Text message (SMS)' → Click 'Next'.",
    "Stage 2.11 · Upload documents → Select 'UDYAM Registration Certificate (MSME)', attach original unmodified PDF (warns if .jpg attached) → Click 'Next'.",
    "Stage 2.12 · Confirm phone number → Verify +91 mobile → Click 'Send text' → HARD PAUSE on 'Enter confirmation code' / CAPTCHA (you complete manually, Auto-Pilot resumes) → HARD STOP at Final Review & Approval Gate before Submit!",
  ];

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sendBg(msg) {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(resp || { ok: false });
        });
      } else {
        resolve({ ok: false, error: "Extension runtime not available in browser preview." });
      }
    });
  }

  function setBanner(text, kind = "") {
    const el = $("status-banner");
    el.textContent = text;
    el.className = "banner" + (kind ? " " + kind : "");
  }

  function populateStatesDatalist() {
    const dl = $("indian-states-list");
    if (!dl || !Geo || !Geo.INDIAN_STATES) return;
    dl.innerHTML = Geo.INDIAN_STATES.map((st) => `<option value="${escHtml(st)}"></option>`).join("");
  }

  function populateFlowPreview() {
    const ol = $("flow-preview-list");
    if (!ol) return;
    ol.innerHTML = FLOW_STEPS.map((s) => `<li>${escHtml(s)}</li>`).join("");
  }

  function renderAll() {
    const profile = S.toProfileDict(appState);
    const val = V.validateProfile(profile);
    const pilot = appState.pilot_config || S.defaultPilotConfig();

    // Step 1: PDF Bar
    const pdfInfo = appState.original_pdf || {};
    if (pdfInfo.filename) {
      $("pdf-file-bar").hidden = false;
      $("pdf-filename-label").textContent = pdfInfo.filename;
      const sizeKb = pdfInfo.size_bytes ? `${Math.round(pdfInfo.size_bytes / 1024)} KB` : "";
      const sha = pdfInfo.sha256 ? `SHA-256 ${pdfInfo.sha256.slice(0, 12)}…` : "";
      const pages = pdfInfo.pages ? `${pdfInfo.pages} pg` : "";
      $("pdf-meta-label").textContent = [sizeKb, pages, sha].filter(Boolean).join(" · ");
      $("pdf-viewer-empty").hidden = true;
      $("pdf-viewer-wrap").hidden = false;
      $("pdf-viewer-meta").textContent = `${pdfInfo.filename} · ${sizeKb} · ${sha} (unmodified)`;
      ensurePdfPreviewRendered();
    } else {
      $("pdf-file-bar").hidden = true;
      $("pdf-viewer-empty").hidden = false;
      $("pdf-viewer-wrap").hidden = true;
    }

    // Pipeline stages
    const s1Saved = Boolean(appState.workflow_progress && appState.workflow_progress.stage1_business_info_saved);
    const s2Status = (appState.workflow_progress && appState.workflow_progress.stage2_status) || "idle";
    const s1El = $("pipe-s1");
    const s2El = $("pipe-s2");
    const hasProfile = Boolean(profile.business_name && !profile.is_demo);
    s1El.className = "pipe-stage " + (s1Saved ? "done" : hasProfile ? "active" : "");
    $("pipe-s1-status").textContent = s1Saved ? "✓ Saved in Meta" : hasProfile ? "Ready to auto-fill" : "Upload PDF first";
    s2El.className = "pipe-stage " + (s2Status === "submitted_awaiting_meta" ? "done" : s1Saved ? "active" : "");
    $("pipe-s2-status").textContent =
      s2Status === "submitted_awaiting_meta"
        ? "✓ Submitted to Meta"
        : hasProfile
          ? "Ready (13 modals mapped)"
          : "Waiting for PDF";

    // Step 2: Form fields & tags
    for (const key of FORM_FIELDS) {
      const inp = $(`f-${key}`);
      const tag = $(`tag-${key}`);
      const errEl = $(`err-${key}`);
      const fObj = (appState.fields && appState.fields[key]) || { value: "", source: "missing" };
      const valStr = fObj.value || "";
      if (inp && document.activeElement !== inp) {
        inp.value = valStr;
      }
      if (tag) {
        const src = fObj.source || "missing";
        tag.className = "tag " + src;
        tag.textContent =
          src === "pdf"
            ? "PDF"
            : src === "edited"
              ? "Edited"
              : src === "manual_added"
                ? "Added"
                : "Missing";
      }
      if (errEl) {
        const errList = (val.errors || []).filter((e) => e.field === key);
        const warnList = (val.warnings || []).filter((w) => w.field === key);
        errEl.textContent = errList[0]?.message || warnList[0]?.message || "";
        errEl.style.color = errList.length ? "#dc2626" : warnList.length ? "#b45309" : "";
        if (inp) inp.classList.toggle("invalid", errList.length > 0);
      }
    }

    const reqFilledCount = ["business_name", "udyam_registration_number", "business_address", "city_district", "state", "pin_code"].filter(
      (k) => Boolean((profile[k] || "").trim())
    ).length;
    $("filled-count-badge").textContent = `${reqFilledCount}/6 core`;

    // Validation strip
    const vStrip = $("validation-strip");
    const chips = [];
    if (profile.is_demo) {
      chips.push(`<span class="v-chip err">⚠️ Demo Mode — upload real Udyam PDF to automate Meta</span>`);
    } else if (val.is_valid) {
      chips.push(`<span class="v-chip ok">✓ All required Udyam fields valid</span>`);
    } else {
      chips.push(`<span class="v-chip err">Fix ${val.errors.length} error(s) before submitting to Meta</span>`);
    }
    if (!profile.website) {
      chips.push(`<span class="v-chip warn">Website blank — enter genuine https:// URL if Meta requires it</span>`);
    }
    if (profile.official_email && /@gmal\.com$/i.test(profile.official_email)) {
      chips.push(`<span class="v-chip warn">PDF email has '@gmal.com' typo — verify if needed</span>`);
    }
    if (profile.business_name && profile.business_name.length <= 4 && /\s/.test(profile.business_name)) {
      chips.push(`<span class="v-chip warn">Short business name ('${escHtml(profile.business_name)}') — enter exact Udyam spelling</span>`);
    }
    vStrip.innerHTML = chips.join("");

    // Auto-Pilot config controls
    $("cfg-country").value = pilot.country || "India";
    $("cfg-business-type").value = pilot.business_type || "Sole Proprietorship";
    $("cfg-reg-status").value = pilot.registration_status_choice || "Registered";
    $("cfg-verify-method").value = pilot.verification_method_choice || "Text message (SMS)";
    $("cfg-expected-portfolio").value = pilot.expected_portfolio_name || "";
    $("cfg-overwrite").checked = pilot.overwrite_mismatched_values !== false;
    $("cfg-auto-advance").checked = pilot.auto_advance_steps !== false;
    $("cfg-auto-nav").checked = pilot.auto_navigate_stage2 !== false;
    $("cfg-whatsapp-before").checked = pilot.create_whatsapp_before_verify !== false;

    const readyPill = $("pilot-ready-pill");
    if (profile.is_demo) {
      readyPill.className = "pill pill-red";
      readyPill.textContent = "Demo Blocked";
    } else if (hasProfile) {
      readyPill.className = "pill pill-emerald";
      readyPill.textContent = val.is_valid ? "Auto-Pilot Ready" : "Check Warnings";
    } else {
      readyPill.className = "pill pill-amber";
      readyPill.textContent = "Upload PDF First";
    }

    // Missing confirmations box
    const mBox = $("missing-confirmations-box");
    if (val.missing_confirmations && val.missing_confirmations.length) {
      mBox.className = "missing-box";
      mBox.innerHTML = `
        <strong>Genuine details to double-check before Meta Submit (never fabricated):</strong>
        <ul>${val.missing_confirmations.map((m) => `<li>${escHtml(m)}</li>`).join("")}</ul>
      `;
    } else {
      mBox.className = "missing-box ok";
      mBox.innerHTML = `<strong>✓ All core Udyam details are populated and validated.</strong>`;
    }

    renderChecklist(profile, val);
  }

  function renderChecklist(profile, val) {
    const res = CL.buildReadinessChecklist(profile, val);
    $("checklist-summary").innerHTML = `
      <span>Readiness: <strong>${res.required_done}/${res.required_total} required</strong> · ${res.overall_percent}% overall</span>
      <span class="pill ${res.required_done === res.required_total && !profile.is_demo ? "pill-emerald" : "pill-amber"}">
        ${profile.is_demo ? "Demo Mode" : res.required_done === res.required_total ? "Ready for Auto-Pilot" : "Missing items"}
      </span>
    `;
    $("checklist-container").innerHTML = res.items
      .map((it) => {
        const cls = it.present ? (it.required ? "required-done" : "") : it.required ? "required-miss" : "";
        const badge = it.present
          ? `<span class="pill pill-emerald">✓ Ready</span>`
          : it.required
            ? `<span class="pill pill-amber">Required</span>`
            : `<span class="pill" style="background:#f1f5f9;color:#475569">Optional</span>`;
        return `
          <div class="chk-item ${cls}">
            <div class="chk-top">
              <span class="chk-title">${escHtml(it.label)}</span>
              ${badge}
            </div>
            <div class="chk-detail">${escHtml(it.value || it.hint || "Not provided")}</div>
          </div>
        `;
      })
      .join("");
  }

  async function refreshMetaTabIndicator() {
    const res = await sendBg({ type: "GET_META_TAB_STATUS" });
    const dot = $("meta-tab-dot");
    const txt = $("meta-tab-text");
    if (res && res.ok && res.hasMetaTab) {
      dot.className = "dot dot-green";
      txt.textContent = res.url.includes("security_center")
        ? "Meta Open · Security Centre"
        : res.url.includes("business_info")
          ? "Meta Open · Business Info"
          : "Meta Business Suite Open";
    } else {
      dot.className = "dot dot-slate";
      txt.textContent = "Meta tab opens on launch";
    }
  }

  // PDF Preview: pehle PDF.js canvas render (mobile Chrome/Helium par native
  // iframe PDF aksar blank aata hai — wahi "preview work nahi kar raha" tha),
  // fail ho to iframe fallback. Fresh attach, dashboard reload (stored blob
  // se restore) aur Preview tab khulne — teeno par chalta hai.
  let pdfPreviewKey = "";

  async function renderPdfPreview(bytes) {
    const wrap = $("pdf-pages");
    const frame = $("pdf-viewer-frame");
    const errBox = $("pdf-preview-err");
    if (!wrap || !bytes) return false;
    try {
      const pdfjs = await import("../vendor/pdf.min.mjs");
      try {
        if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) {
          pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.mjs");
        }
      } catch (_e) {}
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const pdf = await pdfjs.getDocument({ data }).promise;
      wrap.innerHTML = "";
      const maxPages = Math.min(pdf.numPages || 1, 5);
      const containerW = wrap.clientWidth || Math.min(window.innerWidth || 800, 860);
      for (let pno = 1; pno <= maxPages; pno++) {
        const page = await pdf.getPage(pno);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(2, Math.max(0.5, containerW / base.width));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.className = "pdf-page-canvas";
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas 2d unavailable");
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        wrap.appendChild(canvas);
      }
      wrap.hidden = false;
      if (frame) frame.hidden = true;
      if (errBox) errBox.hidden = true;
      return true;
    } catch (_err) {
      wrap.hidden = true;
      if (errBox) errBox.hidden = false;
      if (frame) frame.hidden = false;
      return false;
    }
  }

  async function ensurePdfPreviewRendered() {
    try {
      const info = (appState && appState.original_pdf) || {};
      if (!info.filename) return;
      const key = info.sha256 || info.filename;
      const frame = $("pdf-viewer-frame");
      const newTabLink = $("pdf-open-newtab");
      let blob = null;
      if (S.getOriginalPdfBlob) blob = await S.getOriginalPdfBlob().catch(() => null);
      if (blob && !localPdfObjectUrl) {
        try {
          localPdfObjectUrl = URL.createObjectURL(blob);
          if (frame && !frame.getAttribute("src")) frame.src = localPdfObjectUrl;
          if (newTabLink) newTabLink.href = localPdfObjectUrl;
        } catch (_e) {}
      }
      if (pdfPreviewKey === key) return;
      pdfPreviewKey = key;
      let bytes = null;
      if (blob) bytes = await blob.arrayBuffer().catch(() => null);
      if (!bytes && localPdfObjectUrl) {
        try { bytes = await (await fetch(localPdfObjectUrl)).arrayBuffer(); } catch (_e) {}
      }
      if (!bytes) {
        try {
          const r = await sendBg({ type: "GET_ORIGINAL_PDF_BASE64" });
          if (r && r.ok && r.base64) {
            const bin = atob(r.base64);
            const arr = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            bytes = arr.buffer;
          }
        } catch (_e) {}
      }
      if (bytes) await renderPdfPreview(bytes);
    } catch (_e) {}
  }

  async function handlePdfFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      setBanner("Please select a valid PDF file (.pdf).", "err");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setBanner("PDF exceeds 20 MB limit.", "err");
      return;
    }

    setBanner(`Reading & extracting '${file.name}' locally (original PDF untouched)…`);
    try {
      const extracted = await EX.extractUdyamFromPdfFile(file);
      const buf = await file.arrayBuffer();
      const b64 = EX.arrayBufferToBase64(buf);

      if (localPdfObjectUrl) URL.revokeObjectURL(localPdfObjectUrl);
      localPdfObjectUrl = URL.createObjectURL(file);
      $("pdf-viewer-frame").src = localPdfObjectUrl;
      $("pdf-open-newtab").href = localPdfObjectUrl;
      pdfPreviewKey = extracted.metadata.sha256 || file.name;
      renderPdfPreview(buf).catch(() => {});

      appState = await S.ingestPdfFile(appState, extracted, {
        filename: file.name,
        size_bytes: file.size,
        sha256: extracted.metadata.sha256,
        pages: extracted.metadata.page_count,
        base64: b64,
      });

      renderAll();

      const p = S.toProfileDict(appState);
      const missing = [];
      if (!p.website) missing.push("genuine HTTPS website");
      if (!p.proprietor_name) missing.push("proprietor name (optional)");

      if (!p.business_name && !p.udyam_registration_number) {
        // PDF itself is locked/stored for Meta upload, but its text layer could
        // not be read in this browser — never claim a successful extraction.
        setBanner(
          `⚠️ PDF attached & locked unmodified ('${file.name}'), but its text could not be read in this browser. Paste the certificate text below or type your genuine details in Step 2 — the locked PDF will still be used for Meta upload.`,
          "err"
        );
      } else {
        setBanner(
          `✓ Extracted '${p.business_name || "Business"}' (${p.udyam_registration_number || "No Reg. No."}) — ${p.city_district || ""}, ${p.state || ""} ${p.pin_code || ""}. Original PDF locked unmodified.${
            missing.length ? " Double-check: " + missing.join(", ") + "." : ""
          }`,
          "ok"
        );
      }
    } catch (err) {
      setBanner("PDF extraction error: " + (err.message || err), "err");
    }
  }

  async function savePilotConfigFromUI() {
    appState = await S.savePilotConfig(appState, {
      country: $("cfg-country").value,
      business_type: $("cfg-business-type").value,
      registration_status_choice: $("cfg-reg-status").value,
      verification_method_choice: $("cfg-verify-method").value,
      expected_portfolio_name: $("cfg-expected-portfolio").value,
      overwrite_mismatched_values: $("cfg-overwrite").checked,
      auto_advance_steps: $("cfg-auto-advance").checked,
      auto_navigate_stage2: $("cfg-auto-nav").checked,
      create_whatsapp_before_verify: $("cfg-whatsapp-before").checked,
    });
    setBanner("✓ Auto-Pilot configuration saved.", "ok");
  }

  function wireEvents() {
    // PDF dropzone & file picker
    const dz = $("pdf-dropzone");
    const fi = $("pdf-file-input");
    dz.addEventListener("click", (e) => {
      if (e.target === fi) return; // input sits inside the dropzone; its click bubbles here
      fi.click();
    });
    dz.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fi.click();
      }
    });
    fi.addEventListener("change", () => {
      if (fi.files && fi.files[0]) handlePdfFile(fi.files[0]);
      fi.value = "";
    });
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      dz.classList.add("dragover");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handlePdfFile(e.dataTransfer.files[0]);
      }
    });

    $("btn-replace-pdf").addEventListener("click", () => fi.click());
    $("btn-view-pdf").addEventListener("click", () => {
      activateTab("pdf");
      ensurePdfPreviewRendered();
    });

    $("btn-load-demo").addEventListener("click", async () => {
      appState = await S.loadDemoState(appState);
      renderAll();
      setBanner("Loaded sample demo profile (Auto-Pilot blocks demo data on Meta until you upload a real PDF).", "warn");
    });
    $("btn-start-blank").addEventListener("click", async () => {
      appState = await S.startBlankState(appState);
      renderAll();
      setBanner("Started blank profile — fill in genuine details manually or drop your Udyam PDF.", "");
    });

    // Editable form fields (instant local save)
    for (const key of FORM_FIELDS) {
      const inp = $(`f-${key}`);
      if (!inp) continue;
      inp.addEventListener("change", async () => {
        appState = await S.updateFieldValue(appState, key, inp.value);
        renderAll();
      });
    }

    $("btn-reset-edits").addEventListener("click", async () => {
      appState = await S.resetAllFieldsToExtracted(appState);
      renderAll();
      setBanner("Reset all fields back to original PDF extracted values.", "ok");
    });

    $("btn-copy-all-top").addEventListener("click", async () => {
      const text = S.buildFormattedCopyPack(appState);
      try {
        await navigator.clipboard.writeText(text);
        setBanner("✓ Copied all formatted Udyam details to clipboard!", "ok");
      } catch (_e) {
        setBanner("Clipboard unavailable in this view.", "warn");
      }
    });

    $("btn-copy-pack").addEventListener("click", async () => {
      const text = S.buildFormattedCopyPack(appState);
      try {
        await navigator.clipboard.writeText(text);
        setBanner("✓ Copied complete BM Verify copy pack to clipboard!", "ok");
      } catch (_e) {}
    });

    $("btn-export-json").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(S.toProfileDict(appState), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "bm-verify-profile.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });

    // Auto-Pilot config bindings
    ["cfg-country", "cfg-business-type", "cfg-reg-status", "cfg-verify-method", "cfg-expected-portfolio", "cfg-overwrite", "cfg-auto-advance", "cfg-auto-nav"].forEach((id) => {
      $(id).addEventListener("change", savePilotConfigFromUI);
    });

    /* ===== Portfolio Scan & Select (multiple portfolios / BMs) ===== */
    let portfolioState = { portfolios: [], active: null, hints: [] };
    function pfMsg(text, ok = true) {
      const el = $("pf-msg");
      if (el) {
        el.textContent = text;
        el.style.color = ok ? "#047857" : "#b91c1c";
      }
    }
    async function loadPortfolioState() {
      try {
        const r = await sendBg({ type: "GET_PORTFOLIO_STATE" });
        if (r && r.ok) portfolioState = { portfolios: r.portfolios || [], active: r.active || null, hints: portfolioState.hints || [] };
      } catch (_e) {}
      renderPortfolios();
    }
    function renderPortfolios() {
      const grid = $("portfolio-grid");
      if (!grid) return;
      const countEl = $("pf-count");
      if (countEl) countEl.textContent = String(portfolioState.portfolios.length);
      const selEl = $("pf-selected-name");
      if (selEl) {
        selEl.textContent = portfolioState.active
          ? `${portfolioState.active.name || "(no name)"} · ID ${portfolioState.active.id}`
          : "Koi portfolio select nahi hai";
      }
      grid.innerHTML = "";
      if (!portfolioState.portfolios.length) {
        const d = document.createElement("div");
        d.className = "pf-empty";
        d.textContent = "Abhi koi portfolio scan/add nahi hai. Upar '🔍 Scan BMs from Meta Session' dabayein (Meta tab khula ho), ya neeche naam + BM ID manually add karein.";
        grid.appendChild(d);
        return;
      }
      for (const pf of portfolioState.portfolios) {
        const isActive = Boolean(portfolioState.active && String(portfolioState.active.id) === String(pf.id));
        const card = document.createElement("div");
        card.className = "pf-card" + (isActive ? " pf-selected" : "");
        const title = document.createElement("div");
        title.className = "pf-name";
        title.textContent = pf.name || "(Untitled portfolio)";
        card.appendChild(title);
        const idEl = document.createElement("div");
        idEl.className = "pf-id";
        idEl.textContent = `BM ID: ${pf.id}`;
        card.appendChild(idEl);
        const chips = document.createElement("div");
        chips.className = "pf-chips";
        const c1 = document.createElement("span");
        c1.className = "pf-chip" + (isActive ? " pf-chip-active" : "");
        c1.textContent = isActive ? "✓ SELECTED — isi par kaam hoga" : "Business Manager";
        chips.appendChild(c1);
        if (pf.source) {
          const c2 = document.createElement("span");
          c2.className = "pf-chip";
          c2.textContent = pf.source === "manual" ? "Manual" : pf.source === "graph" ? "Graph Scan" : "Scanned";
          chips.appendChild(c2);
        }
        if (pf.verification_status) {
          const vsLower = String(pf.verification_status).toLowerCase();
          const c3 = document.createElement("span");
          c3.className = "pf-chip" + (vsLower === "verified" ? " pf-chip-active" : "");
          c3.textContent = vsLower === "verified" ? "✓ BM Verified" : vsLower.includes("pending") ? "⏳ Verification Pending" : String(pf.verification_status);
          chips.appendChild(c3);
        }
        card.appendChild(chips);
        const btns = document.createElement("div");
        btns.className = "pf-actions";
        const mkBtn = (label, cls, fn) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "btn " + cls;
          b.textContent = label;
          b.addEventListener("click", fn);
          btns.appendChild(b);
          return b;
        };
        if (!isActive) mkBtn("🎯 Use this Portfolio", "btn-indigo", () => selectPortfolio(pf));
        mkBtn("📋 Business Info Kholo", "btn-outline", () => openPortfolioPage(pf, "business_info"));
        mkBtn("🛡️ BM Verify Kholo", "btn-outline", () => openPortfolioPage(pf, "security_center"));
        mkBtn("✕ Remove", "btn-red", () => removePortfolio(pf));
        card.appendChild(btns);
        grid.appendChild(card);
      }
      const hintsEl = $("portfolio-hints");
      if (hintsEl) {
        hintsEl.innerHTML = "";
        for (const hintName of portfolioState.hints || []) {
          const card = document.createElement("div");
          card.className = "pf-card";
          const ht = document.createElement("div");
          ht.className = "pf-name";
          ht.textContent = hintName;
          card.appendChild(ht);
          const hn = document.createElement("div");
          hn.className = "pf-id";
          hn.textContent = "Switcher me naam mila · BM ID nahi mila";
          card.appendChild(hn);
          const hb = document.createElement("button");
          hb.type = "button";
          hb.className = "btn btn-green";
          hb.textContent = "＋ Is naam se ID Add Karo";
          hb.addEventListener("click", () => {
            const nameInp = $("pf-name");
            const idInp = $("pf-id");
            if (nameInp) nameInp.value = hintName;
            if (idInp) {
              idInp.focus();
              idInp.scrollIntoView({ behavior: "smooth", block: "center" });
            }
          });
          card.appendChild(hb);
          hintsEl.appendChild(card);
        }
      }
    }
    async function selectPortfolio(pf) {
      const r = await sendBg({ type: "SET_ACTIVE_PORTFOLIO", portfolio: { name: pf.name || "", id: String(pf.id) } });
      if (r && r.ok) {
        portfolioState.active = r.active || { name: pf.name || "", id: String(pf.id) };
        const cfg = $("cfg-expected-portfolio");
        if (cfg && pf.name) cfg.value = pf.name;
        try {
          await savePilotConfigFromUI();
        } catch (_e) {}
        renderPortfolios();
        pfMsg(`🎯 Selected portfolio: ${pf.name || pf.id} — ab saare buttons (Fill / WhatsApp / Verify / MASTER) isi par chalenge.`);
      } else {
        pfMsg("Select nahi ho paya — dashboard ko extension ke andar kholo (chrome-extension:// page).", false);
      }
    }
    async function removePortfolio(pf) {
      const list = portfolioState.portfolios.filter((x) => String(x.id) !== String(pf.id));
      const r = await sendBg({ type: "SET_PORTFOLIOS", portfolios: list });
      if (r && r.ok) {
        portfolioState.portfolios = list;
        if (portfolioState.active && String(portfolioState.active.id) === String(pf.id)) {
          portfolioState.active = null;
          await sendBg({ type: "SET_ACTIVE_PORTFOLIO", portfolio: null });
        }
        renderPortfolios();
        pfMsg("Portfolio remove kar diya.");
      }
    }
    async function openPortfolioPage(pf, stage) {
      if (!portfolioState.active || String(portfolioState.active.id) !== String(pf.id)) await selectPortfolio(pf);
      const r = await sendBg({ type: "OPEN_PORTFOLIO_PAGE", stage, businessId: String(pf.id) });
      pfMsg(
        r && r.ok
          ? `🌐 ${pf.name || pf.id} ka page khul raha hai (${stage === "security_center" ? "BM Verify" : "Business Info"})...`
          : "Page nahi khula — Meta tab/session check karein.",
        Boolean(r && r.ok)
      );
    }

    // 1-CLICK LAUNCH BUTTONS -> META BUSINESS SUITE!
    $("btn-launch-full-auto").addEventListener("click", async () => {
      await savePilotConfigFromUI();
      const prof = S.toProfileDict(appState);
      if (prof.is_demo) {
        setBanner("Blocked: Demo sample data is active. Upload your real Udyam PDF first!", "err");
        return;
      }
      if (!prof.business_name) {
        setBanner("Please upload your official Udyam PDF first.", "warn");
        return;
      }
      setBanner("🚀 MASTER Auto-Pilot launching: ① Business Information → ② WhatsApp Account → ③ BM Verification — one by one automatically…", "ok");
      const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_full", openFreshPage: true });
      if (!r.ok) setBanner(r.error || "Open this page inside the installed Chrome Extension to launch Meta Auto-Pilot.", "warn");
      setTimeout(refreshMetaTabIndicator, 1500);
    });

    $("btn-launch-stage1").addEventListener("click", async () => {
      await savePilotConfigFromUI();
      const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_stage1", openFreshPage: true });
      setBanner(r.ok ? "▶ Opened Stage 1: Business Info Auto-Fill on Meta." : r.error || "Install extension to launch.", r.ok ? "ok" : "warn");
      setTimeout(refreshMetaTabIndicator, 1500);
    });

    $("btn-launch-stage2").addEventListener("click", async () => {
      await savePilotConfigFromUI();
      const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_stage2", openFreshPage: true });
      setBanner(r.ok ? "▶ Opened Stage 2: Security Centre BM Verify Auto-Pilot on Meta." : r.error || "Install extension to launch.", r.ok ? "ok" : "warn");
      setTimeout(refreshMetaTabIndicator, 1500);
    });

    $("btn-launch-whatsapp").addEventListener("click", async () => {
      await savePilotConfigFromUI();
      const prof = S.toProfileDict(appState);
      if (prof.is_demo || !prof.business_name) {
        setBanner("Upload your real Udyam PDF first — WhatsApp account name comes from the PDF business name.", "warn");
        return;
      }
      const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_whatsapp", openFreshPage: true });
      setBanner(
        r.ok ? "💬 Creating WhatsApp Account on Meta (business name · Professional Services · Display name only)…" : r.error || "Install extension to launch.",
        r.ok ? "ok" : "warn"
      );
      setTimeout(refreshMetaTabIndicator, 1500);
    });

    // Portfolio Scan & Select bindings
    if ($("btn-scan-portfolios")) {
      $("btn-scan-portfolios").addEventListener("click", async () => {
        const scanBtn = $("btn-scan-portfolios");
        scanBtn.disabled = true;
        const oldTxt = scanBtn.textContent;
        scanBtn.textContent = "🔍 Scanning… Meta session se portfolios dhundh rahe hain…";
        pfMsg("Scanning… khule hue Meta Business Suite tab se portfolios collect ho rahe hain (portfolio switcher bhi kholkar dekhenge).");
        const r = await sendBg({ type: "SCAN_PORTFOLIOS" });
        scanBtn.disabled = false;
        scanBtn.textContent = oldTxt;
        if (r && r.ok) {
          portfolioState = { portfolios: r.portfolios || [], active: r.active || null, hints: r.nameHints || [] };
          renderPortfolios();
          pfMsg(`✓ Scan complete: is session se ${r.scanned || 0} portfolio(s) mile${r.wideScan ? " (wide scan: naya tab kholkar switcher dobara check kiya)" : ""}${r.graphScan ? " 📡 Graph API (/me/businesses) se bhi saare BMs mile — naam + verification status ke saath." : ""}. Total saved: ${portfolioState.portfolios.length}.${(r.nameHints || []).length ? ` Switcher me ${(r.nameHints || []).length} aur naam mile jinka BM ID nahi mila — neeche hints se unke ID add kar do.` : ""} Ab jis card par kaam karna hai us par '🎯 Use this Portfolio' dabayein.${r.dangerPopup ? " ⚠️ Scan ke dauran remove-dialog band kiya gaya — kuch bhi delete/remove NAHI hua." : ""}`);
        } else {
          pfMsg((r && r.error) || "Scan nahi ho paya — pehle Meta Business Suite tab kholo, phir dobara Scan dabao.", false);
        }
      });
    }
    if ($("btn-create-portfolio")) {
      $("btn-create-portfolio").addEventListener("click", async () => {
        pfMsg("🏢 Naya Business Portfolio (PDF naam/email se) bana raha hoon — Meta tab par wizard khulega. Email-confirm aaye to inbox se confirm karke wapas aao; naya portfolio auto-detect hokar select ho jayega.");
        const r = await sendBg({ type: "START_CREATE_PORTFOLIO" });
        if (r && r.ok) {
          pfMsg(`✓ ${r.message || "Create Portfolio flow Meta tab par chala diya hai — wahaan panel ke logs follow karo."}`);
        } else {
          pfMsg((r && r.error) || "Create Portfolio shuru nahi ho paya — pehle Meta Business Suite tab kholo, phir dobara try karo.", false);
        }
        const st = await sendBg({ type: "GET_PORTFOLIO_STATE" }).catch(() => null);
        if (st && st.ok) {
          portfolioState = { portfolios: st.portfolios || [], active: st.active || null, hints: portfolioState.hints || [] };
          renderPortfolios();
        }
      });
    }
    if ($("btn-clear-active-pf")) {
      $("btn-clear-active-pf").addEventListener("click", async () => {
        const r = await sendBg({ type: "SET_ACTIVE_PORTFOLIO", portfolio: null });
        if (r && r.ok) {
          portfolioState.active = null;
          renderPortfolios();
          pfMsg("Selected portfolio clear kar diya — ab kaam current Meta tab wale portfolio par hoga.");
        }
      });
    }
    if ($("btn-pf-add")) {
      $("btn-pf-add").addEventListener("click", async () => {
        const nameEl = $("pf-name");
        const idEl = $("pf-id");
        const name = nameEl ? nameEl.value.trim() : "";
        const id = idEl ? idEl.value.replace(/\D/g, "") : "";
        if (!name || !/^\d{5,25}$/.test(id)) {
          pfMsg("Sahi Portfolio Name aur BM ID (Business portfolio ID — sirf digits) dono daalein.", false);
          return;
        }
        const list = [...portfolioState.portfolios.filter((x) => String(x.id) !== id), { name, id, source: "manual" }];
        const r = await sendBg({ type: "SET_PORTFOLIOS", portfolios: list });
        if (r && r.ok) {
          portfolioState.portfolios = r.portfolios || list;
          if (nameEl) nameEl.value = "";
          if (idEl) idEl.value = "";
          renderPortfolios();
          pfMsg(`✓ Add ho gaya: ${name} (${id}). Ab card par '🎯 Use this Portfolio' dabayein.`);
        } else {
          pfMsg("Add nahi ho paya — dashboard ko extension ke andar kholo.", false);
        }
      });
    }
    loadPortfolioState();

    $("btn-show-active-tab").addEventListener("click", async () => {
      const r = await sendBg({ type: "SHOW_ACTIVE_META_TAB" });
      setBanner(
        r && r.ok ? "📺 Active Meta tab saamne la diya — extension wahin work kar raha hai." : (r && r.error) || "Install extension to show the active tab.",
        r && r.ok ? "ok" : "warn"
      );
      setTimeout(refreshMetaTabIndicator, 800);
    });

    $("btn-stop-all").addEventListener("click", async () => {
      const r = await sendBg({ type: "STOP_AUTOPILOT_ALL" });
      setBanner(
        r && r.ok && r.stopped
          ? "🛑 All Auto-Pilot process stopped on the Meta tab."
          : (r && r.message) || "Nothing was running — Auto-Pilot is stopped.",
        "ok"
      );
      setTimeout(refreshMetaTabIndicator, 800);
    });

    $("btn-attach-pdf-meta").addEventListener("click", async () => {
      const r = await sendBg({ type: "TRIGGER_ATTACH_PDF_ACTIVE_TAB" });
      setBanner(r.attached ? "✓ Attached original unmodified Udyam PDF into Meta's Upload Documents screen!" : r.reason || r.error || "Open Meta Upload Documents screen first.", r.attached ? "ok" : "warn");
    });

    const showHud = async () => {
      const r = await sendBg({ type: "INJECT_OR_SHOW_PANEL_ACTIVE_TAB" });
      setBanner(r.ok ? r.message || "🛡️ Floating Auto-Pilot HUD opened on Meta Business Suite!" : r.error || "Could not open HUD.", r.ok ? "ok" : "warn");
      setTimeout(refreshMetaTabIndicator, 1200);
    };
    $("btn-show-hud-meta").addEventListener("click", showHud);
    $("btn-open-popup-hud").addEventListener("click", showHud);

    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => activateTab(btn.getAttribute("data-tab")));
    });

    // Auditor
    $("btn-run-audit").addEventListener("click", () => {
      const txt = $("audit-input").value || "";
      const prof = S.toProfileDict(appState);
      const res = AF.auditVisiblePageAgainstProfile({ body: { innerText: txt, textContent: txt } }, appState);
      const ctx = AF.detectMetaPageContext(txt, "");
      const box = $("audit-results");
      const rows = [];
      rows.push(`<div class="audit-row ok"><strong>Detected Meta Screen:</strong> ${escHtml(ctx.title)} — ${escHtml(ctx.guide)}</div>`);
      if (ctx.must_stop_manual) {
        rows.push(`<div class="audit-row warn"><strong>Manual Pause Guard:</strong> Auto-Pilot will hard-pause here for your manual ${escHtml(ctx.manual_kind)} and auto-resume after.</div>`);
      }
      for (const f of res.findings) {
        const isErr = /missing|mismatch|wrong|placeholder|yopmail|\.jpg/i.test(f);
        const isWarn = /empty|blank|verify/i.test(f);
        rows.push(`<div class="audit-row ${isErr ? "err" : isWarn ? "warn" : "ok"}">${escHtml(f)}</div>`);
      }
      if (!prof.business_name) {
        rows.push(`<div class="audit-row warn">Upload your Udyam PDF in Step 1 first so Audit can compare against your exact certificate.</div>`);
      }
      box.innerHTML = rows.join("");
    });
    $("btn-clear-audit").addEventListener("click", () => {
      $("audit-input").value = "";
      $("audit-results").innerHTML = "";
    });
  }

  function activateTab(tabName) {
    document.querySelectorAll(".tab-btn").forEach((b) => {
      const on = b.getAttribute("data-tab") === tabName;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".tab-pane").forEach((p) => {
      p.classList.toggle("active", p.id === `pane-${tabName}`);
    });
  }

  async function init() {
    populateStatesDatalist();
    populateFlowPreview();
    wireEvents();

    appState = await S.loadState();
    renderAll();
    if (window.location.hash && window.location.hash.includes("pdf-preview")) activateTab("pdf");
    ensurePdfPreviewRendered();
    refreshMetaTabIndicator();

    const isExt = typeof chrome !== "undefined" && chrome.runtime && Boolean(chrome.runtime.id);
    $("ext-mode-note").textContent = isExt
      ? "Installed as Chrome Extension (Manifest V3) — ready to launch Meta Auto-Pilot."
      : "Running in Local Preview / Server Mode — click above to download ZIP and install in Chrome.";

    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.bm_verify_extension_state_v1 && changes.bm_verify_extension_state_v1.newValue) {
          appState = changes.bm_verify_extension_state_v1.newValue;
          renderAll();
        }
      });
    }
    setInterval(refreshMetaTabIndicator, 4000);
  }

  // CRITICAL: bootstrap.js injects this classic script dynamically after the
  // ES modules load. On slower loads (Brave, side panel) that can be AFTER
  // DOMContentLoaded has already fired — a plain listener then never runs,
  // init() never wires the dropzone/file-picker, and PDF attach looks dead.
  // Start immediately when the document is already parsed; guard once.
  let _initStarted = false;
  function initOnce() {
    if (_initStarted) return;
    _initStarted = true;
    Promise.resolve()
      .then(init)
      .catch((err) => {
        console.error("BM Verify dashboard init failed:", err);
        try {
          setBanner("Dashboard failed to start: " + (err && err.message ? err.message : err) + " — please reload the extension page.", "err");
        } catch (_e) {}
      });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initOnce);
  } else {
    initOnce();
  }
})();
