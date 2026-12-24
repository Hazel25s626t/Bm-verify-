/** Main controller for the Chrome Extension UI (Side Panel & Full Tab compatible). */

import { INDIAN_STATES_AND_UTS, getUdyamStateHint } from "./india_geo.js";
import { FIELD_DEFINITIONS, SECTION_METADATA } from "./models.js";
import { validateProfile } from "./validator.js";
import { buildJsonExport, buildMarkdownExport, buildMetaMappingGuide } from "./checklist.js";
import {
  addCustomFieldToState,
  deleteCustomFieldFromState,
  ingestPdfFile,
  loadDemoState,
  loadState,
  resetAllToPdf,
  resetFieldToPdf,
  reverifyStoredPdf,
  saveState,
  startBlankState,
  syncWhatsappFromBusinessName,
  updateChecklistInState,
  updateCustomFieldInState,
  updateFieldInState,
} from "./store.js";

let state = null;
let pdfReverify = null;

const IS_EXTENSION = typeof chrome !== "undefined" && Boolean(chrome.runtime && chrome.runtime.id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg, type = "ok") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = "toast " + (type === "error" ? "toast-error" : "toast-ok");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 3200);
}

async function copyText(text, btn) {
  if (!text) {
    showToast("Nothing to copy — field is empty.", "error");
    return;
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    const prev = btn ? btn.textContent : "";
    if (btn) btn.textContent = "Copied!";
    showToast("Copied exact value to clipboard.");
    if (btn) setTimeout(() => (btn.textContent = prev), 1200);
  } catch (_err) {
    showToast("Clipboard copy failed.", "error");
  }
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sourceBadge(source, hasExtracted) {
  if (source === "pdf") return '<span class="tag tag-ok">From PDF</span>';
  if (source === "edited") return '<span class="tag tag-warn">Edited (Differs from PDF)</span>';
  if (source === "manual_added") return '<span class="tag tag-info">Manually Added</span>';
  if (source === "fixed_rule") return '<span class="tag tag-slate">Fixed Selection</span>';
  if (source === "derived") return '<span class="tag tag-purple">Synced</span>';
  return hasExtracted
    ? '<span class="tag tag-warn">Cleared (Was in PDF)</span>'
    : '<span class="tag tag-danger">Missing — Add Manually</span>';
}

function switchTab(name) {
  document.querySelectorAll(".tab").forEach((btn) => {
    const on = btn.dataset.tab === name;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${name}`);
  });
}

function renderAll() {
  const audit = validateProfile(state, pdfReverify);
  const mapping = buildMetaMappingGuide(state);
  const udyamVal = state.fields?.udyam_registration_number?.value || "";
  const stateHint = udyamVal ? getUdyamStateHint(udyamVal) : null;

  renderChromeButtons();
  renderDatalist();
  document.getElementById("demo-banner").classList.toggle("hidden", !state.is_demo);
  renderAuditBanner(audit);
  renderPdfMeta();
  renderProfileEditor(audit, stateHint);
  renderAuditTab(audit);
  renderMappingTab(mapping);
  renderGateTab(audit);
}

function renderChromeButtons() {
  const sideBtn = document.getElementById("btn-open-sidepanel");
  const metaTopBtn = document.getElementById("btn-open-meta-suite");
  const dlBanner = document.getElementById("preview-download-banner");
  if (IS_EXTENSION) {
    sideBtn.classList.remove("hidden");
    if (metaTopBtn) metaTopBtn.classList.remove("hidden");
    dlBanner.classList.add("hidden");
  } else {
    sideBtn.classList.add("hidden");
    if (metaTopBtn) metaTopBtn.classList.add("hidden");
    dlBanner.classList.remove("hidden");
  }
}

function renderDatalist() {
  document.getElementById("indian-states-datalist").innerHTML = INDIAN_STATES_AND_UTS.map(
    (s) => `<option value="${escapeHtml(s)}"></option>`
  ).join("");
}

function renderAuditBanner(audit) {
  const badge = document.getElementById("audit-status-badge");
  const headline = document.getElementById("audit-headline");
  const subline = document.getElementById("audit-subline");
  const chips = document.getElementById("missing-chips");
  const tabBadge = document.getElementById("tab-audit-badge");

  if (audit.is_demo) {
    badge.className = "status-badge status-warn";
    badge.textContent = "DEMO PREVIEW";
    headline.textContent = "Fictional demo data loaded";
    subline.textContent = "Upload your genuine original MSME/Udyam certificate PDF to start verification preparation.";
  } else if (audit.error_count > 0) {
    badge.className = "status-badge status-danger";
    badge.textContent = "ACTION REQUIRED";
    headline.textContent = `${audit.error_count} blocker(s) and ${audit.warning_count} warning(s)`;
    subline.textContent = "Fix missing genuine details or errors below. Never fabricate missing information.";
  } else if (audit.warning_count > 0) {
    badge.className = "status-badge status-warn";
    badge.textContent = "REVIEW WARNINGS";
    headline.textContent = `Required fields present (${audit.warning_count} warning(s))`;
    subline.textContent = "Verify any edited or manually added details character-for-character against your original Udyam PDF.";
  } else {
    badge.className = "status-badge status-ok";
    badge.textContent = "CHECKS PASSED";
    headline.textContent = "All profile checks passed";
    subline.textContent = "Copy exact values manually into Meta Steps 2–5, then complete Step 6 before clicking Submit in Meta.";
  }

  if (audit.error_count > 0) {
    tabBadge.textContent = String(audit.error_count);
    tabBadge.classList.remove("hidden");
  } else {
    tabBadge.classList.add("hidden");
  }

  chips.innerHTML = "";
  for (const lbl of audit.missing_essential_fields || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "missing-chip";
    b.textContent = `+ Add ${lbl}`;
    b.addEventListener("click", () => {
      switchTab("extract");
      const errField = (audit.errors || [])[0]?.field;
      const inp = errField && document.getElementById(`input-${errField}`);
      if (inp) {
        inp.scrollIntoView({ behavior: "smooth", block: "center" });
        inp.focus();
      }
    });
    chips.appendChild(b);
  }
}

function renderPdfMeta() {
  const meta = state.original_pdf;
  const card = document.getElementById("pdf-meta-card");
  const notesBox = document.getElementById("extraction-notes-box");

  if (meta) {
    card.classList.remove("hidden");
    document.getElementById("pdf-meta-filename").textContent = meta.filename || "—";
    const kb = meta.size_bytes ? `${(meta.size_bytes / 1024).toFixed(1)} KB` : "—";
    document.getElementById("pdf-meta-pagesize").textContent = `${meta.page_count || 1} page(s) · ${kb}`;
    document.getElementById("pdf-meta-engine").textContent = meta.engine_used || "pdfjs-dist";
    const ok = Boolean(meta.hash_verified);
    document.getElementById("pdf-meta-hash").textContent = ok ? "Verified Unmodified" : "Check Required";
    document.getElementById("pdf-meta-hash").style.color = ok ? "var(--ok)" : "var(--danger)";
    document.getElementById("pdf-meta-sha").textContent = meta.sha256 || "";
    document.getElementById("raw-text-box").textContent = state.raw_text_preview || "(No selectable text extracted.)";
  } else {
    card.classList.add("hidden");
  }

  const notes = state.extraction_notes || [];
  if (notes.length) {
    notesBox.classList.remove("hidden");
    notesBox.innerHTML = `<strong>Extraction Notes:</strong><ul>${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>`;
  } else {
    notesBox.classList.add("hidden");
  }
}

function renderProfileEditor(audit, stateHint) {
  const fields = state.fields || {};
  const defsByKey = Object.fromEntries(FIELD_DEFINITIONS.map((d) => [d.key, d]));
  const errFields = new Set((audit.errors || []).map((e) => e.field));
  const counts = audit.field_counts || {};

  document.getElementById("provenance-summary").innerHTML = [
    `<span class="prov-pill" style="border-color:#a7f3d0;background:#ecfdf5;color:#0f766e">From PDF: ${counts.pdf || 0}</span>`,
    `<span class="prov-pill" style="border-color:#bfdbfe;background:#eff6ff;color:#1d4ed8">Manual / Edited: ${(counts.manual_added || 0) + (counts.edited || 0)}</span>`,
    `<span class="prov-pill" style="border-color:#ddd6fe;background:#f5f3ff;color:#6d28d9">Fixed / Synced: ${(counts.fixed_rule || 0) + (counts.derived || 0)}</span>`,
    `<span class="prov-pill" style="border-color:#fecaca;background:#fef2f2;color:#b91c1c">Missing: ${counts.missing || 0}</span>`,
  ].join("");

  const container = document.getElementById("profile-sections");
  container.innerHTML = "";

  for (const sec of SECTION_METADATA) {
    const secFields = Object.values(fields).filter((f) => f.section === sec.key);
    if (!secFields.length) continue;

    const secEl = document.createElement("div");
    secEl.className = "field-section";
    secEl.innerHTML = `<h3>${escapeHtml(sec.title)}</h3><p class="muted">${escapeHtml(sec.subtitle)}</p>`;
    const grid = document.createElement("div");
    grid.className = "fields-grid";

    for (const f of secFields) {
      const def = defsByKey[f.key] || {};
      const val = f.value || "";
      const extVal = f.extracted_value || "";
      const isMissing = !val.trim();
      const isEdited = f.source === "edited";
      const isWide = f.key === "business_address" || f.key === "business_name" || f.key === "business_activity";

      const item = document.createElement("div");
      item.id = `field-card-${f.key}`;
      item.className = "field-item" + (isMissing && f.required_for_meta ? " field-missing" : "") + (isEdited ? " field-edited" : "") + (isWide ? " field-wide" : "");

      let inputHtml = "";
      if (f.key === "business_address") {
        inputHtml = `<textarea id="input-${f.key}" data-field="${f.key}" rows="2">${escapeHtml(val)}</textarea>`;
      } else if (f.key === "state") {
        inputHtml = `<input id="input-${f.key}" data-field="${f.key}" type="text" list="indian-states-datalist" value="${escapeHtml(val)}" placeholder="Actual Indian State (e.g. Bihar)" />`;
      } else if (f.key === "website") {
        inputHtml = `<input id="input-${f.key}" data-field="${f.key}" type="url" value="${escapeHtml(val)}" placeholder="https://your-real-business.in" />`;
      } else {
        inputHtml = `<input id="input-${f.key}" data-field="${f.key}" type="text" value="${escapeHtml(val)}" placeholder="${escapeHtml(def.description || "")}" />`;
      }

      const issue = audit.errors.find((e) => e.field === f.key) || audit.warnings.find((w) => w.field === f.key);
      const showReset = Boolean(extVal) || def.extracted_from_pdf;
      const showStateHint = f.key === "state" && !val.trim() && stateHint;

      item.innerHTML = `
        <div class="field-top">
          <label class="field-label" for="input-${f.key}">${escapeHtml(f.label)}${f.required_for_meta ? '<span class="req-star">*</span>' : ""}</label>
          ${sourceBadge(f.source, Boolean(extVal))}
        </div>
        <p class="field-desc">${escapeHtml(f.description || "")}</p>
        <div>${inputHtml}</div>
        ${isEdited && extVal ? `<div class="diff-hint"><strong>Original PDF:</strong> <code>${escapeHtml(extVal)}</code> — edited value differs.</div>` : ""}
        ${showStateHint ? `<div class="field-desc" style="color:#1d4ed8">Informational hint from Udyam prefix: <strong>${escapeHtml(stateHint)}</strong> (verify against certificate before entering).</div>` : ""}
        ${issue ? `<div class="diff-hint" style="${errFields.has(f.key) ? "color:#991b1b" : ""}">${escapeHtml(issue.message)}</div>` : ""}
        <div class="field-actions">
          <button type="button" class="btn btn-sm btn-secondary btn-save-field" data-field="${f.key}">Save</button>
          ${val ? `<button type="button" class="btn-copy btn-copy-field" data-field="${f.key}">Copy</button>` : ""}
          ${showReset ? `<button type="button" class="btn btn-sm btn-ghost btn-reset-field" data-field="${f.key}">Reset to PDF</button>` : ""}
        </div>
      `;
      grid.appendChild(item);
    }

    secEl.appendChild(grid);
    container.appendChild(secEl);
  }

  container.querySelectorAll(".btn-save-field").forEach((b) =>
    b.addEventListener("click", () => saveSingleField(b.dataset.field))
  );
  container.querySelectorAll(".btn-copy-field").forEach((b) =>
    b.addEventListener("click", () => {
      const inp = document.getElementById(`input-${b.dataset.field}`);
      copyText(inp ? inp.value : "", b);
    })
  );
  container.querySelectorAll(".btn-reset-field").forEach((b) =>
    b.addEventListener("click", async () => {
      resetFieldToPdf(state, b.dataset.field);
      await saveState(state);
      renderAll();
      showToast(`Reset ${b.dataset.field} back to PDF value.`);
    })
  );

  renderCustomFields();
}

function renderCustomFields() {
  const list = state.custom_fields || [];
  const box = document.getElementById("custom-fields-list");
  if (!list.length) {
    box.innerHTML = `<p class="muted">No custom fields added yet.</p>`;
    return;
  }
  box.innerHTML = "";
  for (const cf of list) {
    const row = document.createElement("div");
    row.className = "custom-field-row";
    row.innerHTML = `
      <div><strong>${escapeHtml(cf.label)}:</strong> <span>${escapeHtml(cf.value)}</span> <span class="tag tag-info">Manually Added</span></div>
      <div class="toolbar">
        <button type="button" class="btn btn-sm btn-outline btn-edit-cf" data-id="${cf.id}">Edit</button>
        <button type="button" class="btn btn-sm btn-danger btn-del-cf" data-id="${cf.id}">Remove</button>
      </div>
    `;
    box.appendChild(row);
  }
  box.querySelectorAll(".btn-edit-cf").forEach((b) => b.addEventListener("click", () => startEditCustomField(b.dataset.id)));
  box.querySelectorAll(".btn-del-cf").forEach((b) =>
    b.addEventListener("click", async () => {
      deleteCustomFieldFromState(state, b.dataset.id);
      await saveState(state);
      renderAll();
      showToast("Custom field removed.");
    })
  );
}

function startEditCustomField(id) {
  const cf = (state.custom_fields || []).find((c) => c.id === id);
  if (!cf) return;
  const box = document.getElementById("custom-fields-list");
  box.innerHTML = "";
  for (const item of state.custom_fields) {
    const row = document.createElement("div");
    if (item.id === id) {
      row.className = "custom-field-row";
      row.innerHTML = `
        <div class="custom-field-form" style="margin:0;flex:1">
          <input id="edit-cf-label" type="text" value="${escapeHtml(item.label)}" />
          <input id="edit-cf-value" type="text" value="${escapeHtml(item.value)}" />
          <div class="toolbar">
            <button type="button" class="btn btn-sm btn-primary" id="btn-save-cf">Save</button>
            <button type="button" class="btn btn-sm btn-outline" id="btn-cancel-cf">Cancel</button>
          </div>
        </div>
      `;
      box.appendChild(row);
      document.getElementById("btn-save-cf").addEventListener("click", async () => {
        try {
          updateCustomFieldInState(state, id, document.getElementById("edit-cf-label").value, document.getElementById("edit-cf-value").value);
          await saveState(state);
          renderAll();
          showToast("Custom field updated.");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
      document.getElementById("btn-cancel-cf").addEventListener("click", renderCustomFields);
    } else {
      row.className = "custom-field-row";
      row.innerHTML = `<div><strong>${escapeHtml(item.label)}:</strong> <span>${escapeHtml(item.value)}</span></div>`;
      box.appendChild(row);
    }
  }
}

function renderAuditTab(audit) {
  document.getElementById("count-errors").textContent = audit.error_count;
  document.getElementById("count-warnings").textContent = audit.warning_count;
  document.getElementById("count-passed").textContent = audit.passed_count;

  const fill = (id, items, cls, emptyTxt) => {
    const el = document.getElementById(id);
    if (!items.length) {
      el.innerHTML = `<div class="audit-item">${escapeHtml(emptyTxt)}</div>`;
      return;
    }
    el.innerHTML = items.map((it) => `<div class="audit-item ${cls}"><strong>${escapeHtml(it.field)}:</strong> ${escapeHtml(it.message)}</div>`).join("");
  };
  fill("audit-errors", audit.errors, "audit-item-err", "No blockers detected.");
  fill("audit-warnings", audit.warnings, "audit-item-warn", "No warnings detected.");
  fill("audit-passed", audit.passed, "audit-item-ok", "No passed checks yet.");

  const tbody = document.getElementById("diff-table-body");
  const rows = Object.values(state.fields || {}).filter((f) => f.extracted_from_pdf || f.required_for_meta || (f.value && f.value.trim()));
  tbody.innerHTML = rows
    .map((f) => {
      const cur = (f.value || "").trim();
      const ext = (f.extracted_value || "").trim();
      let st = '<span class="tag tag-slate">Not on PDF</span>';
      if (ext && cur === ext) st = '<span class="tag tag-ok">Exact Match</span>';
      else if (ext && cur !== ext) st = '<span class="tag tag-warn">Differs from PDF</span>';
      else if (!ext && cur) st = '<span class="tag tag-info">Manually Added</span>';
      else if (!ext && !cur && f.required_for_meta) st = '<span class="tag tag-danger">Missing Required</span>';
      return `<tr><td><strong>${escapeHtml(f.label)}</strong></td><td>${ext ? escapeHtml(ext) : '<span class="muted">—</span>'}</td><td>${cur ? escapeHtml(cur) : '<span class="muted">—</span>'}</td><td>${st}</td></tr>`;
    })
    .join("");
}

function renderMappingTab(mapping) {
  const checklist = state.checklist || {};
  const container = document.getElementById("mapping-cards");
  container.innerHTML = "";

  const addCard = (sec, checksMeta) => {
    const card = document.createElement("div");
    card.className = "card";
    const curChecks = checklist[checksMeta.sectionKey] || {};
    card.innerHTML = `
      <div class="card-header">
        <div>
          <h2>${escapeHtml(sec.title)}</h2>
          <span class="mapping-url">${escapeHtml(sec.url)}</span>
        </div>
        <span class="tag tag-info">Manual Copy &amp; Paste</span>
      </div>
      <ul class="instruction-list">${(sec.instructions || []).map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Meta Field</th><th>Exact Value</th><th>Rule</th></tr></thead>
          <tbody>
            ${sec.fields
              .map(
                (f) => `
              <tr>
                <td><strong>${escapeHtml(f.label)}</strong></td>
                <td><div class="copy-cell"><span>${f.value ? `<code>${escapeHtml(f.value)}</code>` : '<span class="tag tag-danger">MISSING</span>'}</span>${f.value ? `<button type="button" class="btn-copy btn-copy-map" data-val="${escapeHtml(f.value)}">Copy</button>` : ""}</div></td>
                <td>${escapeHtml(f.expected)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="step-checks">
        ${checksMeta.items
          .map(
            (it) => `<label><input type="checkbox" class="checklist-chk" data-section="${checksMeta.sectionKey}" data-key="${it.key}" ${curChecks[it.key] ? "checked" : ""} /> ${escapeHtml(it.label)}</label>`
          )
          .join("")}
      </div>
    `;
    container.appendChild(card);
  };

  addCard(mapping.step2_business_portfolio, {
    sectionKey: "step2_portfolio",
    items: [
      { key: "portfolio_selected", label: "Correct Business Portfolio selected" },
      { key: "info_saved_in_meta", label: "Business Portfolio information saved" },
      { key: "screenshot_taken", label: "Screenshot captured after saving" },
    ],
  });
  addCard(mapping.step3_whatsapp_account, {
    sectionKey: "step3_whatsapp",
    items: [
      { key: "checked_no_duplicate_account", label: "Verified no duplicate WhatsApp account" },
      { key: "reviewed_details_before_submit", label: "Reviewed details (CAPTCHA solved manually if shown)" },
      { key: "account_created_in_meta", label: "WhatsApp Business Account created manually" },
      { key: "screenshot_taken", label: "Screenshot captured" },
    ],
  });
  addCard(mapping.step4_security_centre, {
    sectionKey: "step4_verification_info",
    items: [
      { key: "inspected_registration_status_options", label: "Inspected registration status options ('Registered' for Udyam)" },
      { key: "business_details_entered", label: "Business details entered consistently" },
      { key: "address_entered_and_verified", label: "Address, city, state, PIN verified" },
      { key: "selected_my_business_isnt_listed_if_needed", label: "Selected 'My business isn't listed' if not found" },
      { key: "phone_verification_completed_manually", label: "SMS/Text OTP verified manually" },
    ],
  });

  // Step 5 Document Upload Card
  const doc = mapping.step5_document_upload.document || {};
  const s5 = checklist.step5_document_upload || {};
  const card5 = document.createElement("div");
  card5.className = "card";
  card5.innerHTML = `
    <div class="card-header">
      <h2>${escapeHtml(mapping.step5_document_upload.title)}</h2>
      <button id="btn-step5-reverify" class="btn btn-sm btn-secondary" type="button">Re-verify Stored PDF Integrity</button>
    </div>
    <ul class="instruction-list">${mapping.step5_document_upload.instructions.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Document Check</th><th>Value / Status</th></tr></thead>
        <tbody>
          <tr><td>Original Certificate Filename</td><td>${doc.filename ? `<strong>${escapeHtml(doc.filename)}</strong>` : '<span class="tag tag-danger">No PDF uploaded</span>'}</td></tr>
          <tr><td>Readable &amp; Unmodified (SHA-256)</td><td>${doc.readable && doc.hash_verified ? '<span class="tag tag-ok">Verified Readable &amp; Unchanged</span>' : '<span class="tag tag-warn">Upload / Re-verify original PDF</span>'}</td></tr>
          <tr><td>Business Name Matches Original PDF</td><td>${doc.current_name_matches_pdf ? '<span class="tag tag-ok">Exact Match</span>' : '<span class="tag tag-warn">Check manually</span>'}</td></tr>
          <tr><td>Udyam Reg. No. Matches Original PDF</td><td>${doc.current_reg_no_matches_pdf ? '<span class="tag tag-ok">Exact Match</span>' : '<span class="tag tag-warn">Check manually</span>'}</td></tr>
          <tr><td>Meta Document Category Selected</td><td>${doc.entered_document_type ? escapeHtml(doc.entered_document_type) : '<span class="muted">Enter in Step 1B</span>'}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="step-checks">
      <label><input type="checkbox" class="checklist-chk" data-section="step5_document_upload" data-key="original_pdf_readable_checked" ${s5.original_pdf_readable_checked ? "checked" : ""} /> Document is clear &amp; readable</label>
      <label><input type="checkbox" class="checklist-chk" data-section="step5_document_upload" data-key="name_and_regno_match_checked" ${s5.name_and_regno_match_checked ? "checked" : ""} /> Name &amp; registration number match entered fields</label>
      <label><input type="checkbox" class="checklist-chk" data-section="step5_document_upload" data-key="original_unmodified_pdf_selected_in_meta" ${s5.original_unmodified_pdf_selected_in_meta ? "checked" : ""} /> Original unmodified Udyam PDF selected in Meta (never a screenshot)</label>
    </div>
  `;
  container.appendChild(card5);

  container.querySelectorAll(".btn-copy-map").forEach((b) => b.addEventListener("click", () => copyText(b.dataset.val, b)));
  container.querySelectorAll(".checklist-chk").forEach((chk) =>
    chk.addEventListener("change", async () => {
      updateChecklistInState(state, { [chk.dataset.section]: { [chk.dataset.key]: chk.checked } });
      await saveState(state);
      showToast("Checklist saved.");
    })
  );
  document.getElementById("btn-step5-reverify").addEventListener("click", handleReverifyPdf);
}

function renderGateTab(audit) {
  const fg = audit.final_gate;
  const fields = state.fields || {};
  const pdf = state.original_pdf;
  const s6 = state.checklist?.step6_final_gate || {};

  const pill = document.getElementById("gate-status-pill");
  const msgBox = document.getElementById("gate-message-box");
  if (fg.ready_for_manual_submission) {
    pill.className = "status-badge status-ok";
    pill.textContent = "READY FOR MANUAL SUBMISSION";
    msgBox.className = "gate-message-box gate-ok";
    msgBox.textContent = fg.message;
  } else if (fg.status === "awaiting_manual_confirmation") {
    pill.className = "status-badge status-warn";
    pill.textContent = "AWAITING MANUAL CONFIRMATION";
    msgBox.className = "gate-message-box gate-warn";
    msgBox.textContent = fg.message;
  } else {
    pill.className = "status-badge status-danger";
    pill.textContent = fg.status === "demo_blocked" ? "DEMO BLOCKED" : "ACTION REQUIRED";
    msgBox.className = "gate-message-box gate-err";
    msgBox.textContent = fg.message;
  }

  const rows = [
    ["Country: India", fields.country?.value || "—", (fields.country?.value || "").toLowerCase() === "india"],
    ["Business type: Sole Proprietorship", fields.business_type?.value || "—", (fields.business_type?.value || "").toLowerCase().includes("proprietor")],
    ["Business name (Udyam certificate)", fields.business_name?.value || "—", Boolean(fields.business_name?.value) && fields.business_name?.value === fields.business_name?.extracted_value],
    ["Udyam Registration Number", fields.udyam_registration_number?.value || "—", Boolean(fields.udyam_registration_number?.value) && fields.udyam_registration_number?.value === fields.udyam_registration_number?.extracted_value],
    ["Address, City, State, PIN", [fields.business_address?.value, fields.city_district?.value, fields.state?.value, fields.pin_code?.value].filter(Boolean).join(" · ") || "—", Boolean(fields.business_address?.value && fields.city_district?.value && fields.state?.value && fields.state.value.toLowerCase() !== "india" && /^[1-9]\d{5}$/.test(fields.pin_code?.value || ""))],
    ["Genuine Business Phone Number", fields.mobile_number?.value || "—", Boolean(fields.mobile_number?.value) && !audit.errors.some((e) => e.field === "mobile_number")],
    ["Genuine HTTPS Business Website", fields.website?.value || "—", Boolean(fields.website?.value?.startsWith("https://")) && !audit.errors.some((e) => e.field === "website")],
    ["Original Udyam Certificate Unmodified", pdf ? `${pdf.filename} (SHA-256 ${pdf.hash_verified ? "verified" : "FAILED"})` : "Not uploaded", Boolean(pdf && pdf.readable && pdf.hash_verified)],
  ];
  document.getElementById("final-summary-body").innerHTML = rows
    .map(([l, v, ok]) => `<tr><td><strong>${escapeHtml(l)}</strong></td><td>${escapeHtml(v)}</td><td>${ok ? '<span class="tag tag-ok">Verified</span>' : '<span class="tag tag-danger">Check Required</span>'}</td></tr>`)
    .join("");

  const confirmDefs = [
    ["country_india_confirmed", "Country is India"],
    ["business_type_sole_proprietorship_confirmed", "Business type is Sole Proprietorship"],
    ["name_matches_udyam_certificate", "Business name matches Udyam certificate exactly"],
    ["registration_number_accurate", "Registration number is accurate"],
    ["address_matches_certificate", "Business address, city, state, and PIN match certificate"],
    ["phone_number_genuine", "Phone number is genuine"],
    ["website_genuine_https", "Website is genuine HTTPS (if required)"],
    ["original_udyam_uploaded", "Original unmodified Udyam PDF uploaded (not a screenshot)"],
    ["phone_verification_completed", "Phone verification (SMS/OTP) completed manually"],
  ];
  const stack = document.getElementById("step6-checks");
  stack.innerHTML = confirmDefs
    .map(([k, lbl]) => `<label><input type="checkbox" class="step6-chk" data-key="${k}" ${s6[k] ? "checked" : ""} /> ${escapeHtml(lbl)}</label>`)
    .join("");
  stack.querySelectorAll(".step6-chk").forEach((chk) =>
    chk.addEventListener("change", async () => {
      updateChecklistInState(state, { step6_final_gate: { [chk.dataset.key]: chk.checked } });
      await saveState(state);
      renderAll();
      showToast("Confirmation saved.");
    })
  );

  document.getElementById("chk-ready-submit").checked = Boolean(s6.ready_for_manual_meta_submit);
  document.getElementById("post-meta-status").value = s6.post_submission_meta_status || "";
  document.getElementById("post-meta-notes").value = s6.post_submission_notes || "";
}

async function saveSingleField(fieldKey) {
  const inp = document.getElementById(`input-${fieldKey}`);
  if (!inp) return;
  updateFieldInState(state, fieldKey, inp.value);
  await saveState(state);
  renderAll();
  showToast(`Saved ${fieldKey}.`);
}

async function saveAllFields() {
  document.querySelectorAll("#profile-sections input[data-field], #profile-sections textarea[data-field]").forEach((el) => {
    updateFieldInState(state, el.dataset.field, el.value);
  });
  await saveState(state);
  renderAll();
  showToast("All manual edits saved locally.");
}

async function handlePdfFile(file) {
  if (!file) return;
  const preserve = document.getElementById("preserve-manual-toggle").checked;
  try {
    showToast("Extracting PDF locally (read-only)...");
    state = await ingestPdfFile(state, file, { preserveManualContact: preserve });
    pdfReverify = null;
    renderAll();
    showToast(`Extracted details from ${file.name}. Original PDF untouched.`);
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function handleReverifyPdf() {
  pdfReverify = await reverifyStoredPdf(state);
  state = await loadState();
  renderAll();
  showToast(pdfReverify.reason, pdfReverify.verified ? "ok" : "error");
}

function bindEvents() {
  document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));

  const fileInput = document.getElementById("pdf-file-input");
  const dropzone = document.getElementById("dropzone");
  fileInput.addEventListener("change", () => {
    if (fileInput.files?.[0]) handlePdfFile(fileInput.files[0]);
    fileInput.value = "";
  });
  ["dragenter", "dragover"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("dragover"); }));
  ["dragleave", "drop"].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("dragover"); }));
  dropzone.addEventListener("drop", (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) handlePdfFile(f);
  });

  document.getElementById("btn-reverify-pdf").addEventListener("click", handleReverifyPdf);
  document.getElementById("btn-toggle-rawtext").addEventListener("click", () => {
    const box = document.getElementById("raw-text-box");
    const hidden = box.classList.toggle("hidden");
    document.getElementById("btn-toggle-rawtext").textContent = hidden ? "Show Raw Extracted Text" : "Hide Raw Extracted Text";
  });

  document.getElementById("btn-save-all").addEventListener("click", saveAllFields);
  document.getElementById("btn-reset-all").addEventListener("click", async () => {
    resetAllToPdf(state);
    await saveState(state);
    renderAll();
    showToast("Reset all fields back to original PDF extraction.");
  });
  document.getElementById("btn-sync-whatsapp").addEventListener("click", async () => {
    try {
      syncWhatsappFromBusinessName(state);
      await saveState(state);
      renderAll();
      showToast("Synced WhatsApp Account & Display Name from Business Name.");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("custom-field-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const lEl = document.getElementById("custom-field-label");
    const vEl = document.getElementById("custom-field-value");
    try {
      addCustomFieldToState(state, lEl.value, vEl.value);
      await saveState(state);
      lEl.value = "";
      vEl.value = "";
      renderAll();
      showToast("Custom field added.");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("btn-start-blank").addEventListener("click", async () => {
    state = await startBlankState();
    pdfReverify = null;
    renderAll();
    switchTab("extract");
    showToast("Started blank manual profile.");
  });
  document.getElementById("btn-load-demo").addEventListener("click", async () => {
    state = await loadDemoState();
    pdfReverify = null;
    renderAll();
    switchTab("extract");
    showToast("Loaded fictional demo preview (do not submit to Meta).");
  });
  document.getElementById("btn-clear-demo").addEventListener("click", async () => {
    state = await startBlankState();
    pdfReverify = null;
    renderAll();
    showToast("Cleared demo data. Ready for your real Udyam PDF.");
  });

  document.getElementById("btn-refresh-audit").addEventListener("click", async () => {
    state = await loadState();
    renderAll();
    showToast("Audit refreshed.");
  });

  document.getElementById("btn-open-sidepanel").addEventListener("click", () => {
    if (IS_EXTENSION) chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL" });
  });

  const openMetaHandler = async (url) => {
    await saveState(state);
    if (IS_EXTENSION && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: "OPEN_META_BUSINESS_SUITE", url });
    } else {
      window.open(url, "_blank");
    }
  };
  const metaTopBtn = document.getElementById("btn-open-meta-suite");
  if (metaTopBtn) metaTopBtn.addEventListener("click", () => openMetaHandler("https://business.facebook.com/latest/settings/business_info"));
  const metaCardBtn = document.getElementById("btn-launch-meta-from-card");
  if (metaCardBtn) metaCardBtn.addEventListener("click", () => openMetaHandler("https://business.facebook.com/latest/settings/business_info"));
  const secCardBtn = document.getElementById("btn-launch-security-from-card");
  if (secCardBtn) secCardBtn.addEventListener("click", () => openMetaHandler("https://business.facebook.com/latest/settings/security_center"));

  document.getElementById("btn-export-json").addEventListener("click", () => {
    const audit = validateProfile(state, pdfReverify);
    downloadFile("business_profile.json", JSON.stringify(buildJsonExport(state, audit), null, 2), "application/json");
    showToast("Downloaded business_profile.json");
  });
  document.getElementById("btn-export-md").addEventListener("click", () => {
    const audit = validateProfile(state, pdfReverify);
    downloadFile("meta_verification_checklist.md", buildMarkdownExport(state, audit), "text/markdown;charset=utf-8");
    showToast("Downloaded meta_verification_checklist.md");
  });

  document.getElementById("chk-ready-submit").addEventListener("change", async (e) => {
    updateChecklistInState(state, { step6_final_gate: { ready_for_manual_meta_submit: e.target.checked } });
    await saveState(state);
    renderAll();
    showToast("Approval checkbox updated.");
  });
  document.getElementById("btn-save-post-status").addEventListener("click", async () => {
    updateChecklistInState(state, {
      step6_final_gate: {
        ready_for_manual_meta_submit: document.getElementById("chk-ready-submit").checked,
        post_submission_meta_status: document.getElementById("post-meta-status").value,
        post_submission_notes: document.getElementById("post-meta-notes").value,
      },
    });
    await saveState(state);
    renderAll();
    showToast("Saved Step 6 checklist and status log.");
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  bindEvents();
  state = await loadState();
  if (state.original_pdf) {
    pdfReverify = await reverifyStoredPdf(state);
    state = await loadState();
  }
  renderAll();
});
