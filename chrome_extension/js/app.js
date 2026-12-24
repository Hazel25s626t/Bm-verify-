/**
 * Unified All-in-One Dashboard Controller for BM Verify Autofill & Udyam Companion (v2.1.0).
 *
 * Everything in one place — zero hidden tabs:
 *  1. Original Udyam PDF upload & read-only local extraction (pdfjs-dist)
 *  2. Instant BM Verify & Meta Autofill Controls (actively injects panel onto open
 *     business.facebook.com tab without reload, opens Stage 1 Business Info -> Stage 2 BM Verify,
 *     runs 1-click autofill, attaches original unmodified Udyam PDF)
 *  3. Extracted Udyam Details + Inline Manual Add/Edit + Custom Fields
 *  4. Business Info & BM Verify (Meta Steps 2–5) Action & Quick-Copy Panel
 *  5. Live Consistency & PDF Match Audit + Step 6 Mandatory Human Gate & Export.
 */

import { sha256HexFromBuffer } from "./models.js";
import {
  createBlankState,
  createDemoState,
  preserveManualFieldsFromPrevious,
  updateFieldInState,
  resetFieldToPdf,
  addCustomFieldToState,
  updateCustomFieldInState,
  deleteCustomFieldFromState,
  updateChecklistInState,
  FIELD_DEFINITIONS,
  SECTION_METADATA,
} from "./models.js";
import { extractTextFromPdfBytes } from "./extractor.js";
import { validateProfileState, deriveStateHintFromUdyamPrefix } from "./validator.js";
import { buildMetaMappingGuide, buildJsonExport, buildMarkdownExport } from "./checklist.js";
import { loadState, saveState, saveOriginalPdfBytes, loadOriginalPdfBytes } from "./store.js";

const STAGE1_URL = "https://business.facebook.com/latest/settings/business_info";
const STAGE2_URL = "https://business.facebook.com/latest/settings/security_center";
const WHATSAPP_URL = "https://business.facebook.com/latest/settings/whatsapp_accounts";

const PRIMARY_SECTIONS = new Set(["identity", "address", "contact", "meta_selection"]);

let state = null;
let lastAudit = null;
let otherFieldsExpanded = false;

function hasChromeExtensionRuntime() {
  return typeof chrome !== "undefined" && Boolean(chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage);
}

function sendExtensionMessage(msg) {
  if (!hasChromeExtensionRuntime()) {
    return Promise.resolve({ ok: false, preview_mode: true, error: "You are in standalone preview mode. Install the v2.1 Chrome extension in chrome://extensions to connect live to business.facebook.com." });
  }
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(resp || { ok: false, error: "No response from extension background service." });
        }
      });
    } catch (err) {
      resolve({ ok: false, error: String(err.message || err) });
    }
  });
}

function showToast(msg, kind = "ok") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = "toast " + (kind === "error" ? "toast-error" : "toast-ok");
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 3200);
}

function setBmFeedback(text, kind = "ok") {
  const el = document.getElementById("bm-action-feedback");
  el.textContent = text;
  el.className = "inline-feedback " + kind;
  el.classList.remove("hidden");
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sourceBadge(source, hasExtracted) {
  if (source === "pdf") return '<span class="tag tag-ok">PDF</span>';
  if (source === "edited") return '<span class="tag tag-warn">Edited</span>';
  if (source === "manual_added") return '<span class="tag tag-info">Manual</span>';
  if (source === "fixed_rule") return '<span class="tag tag-purple">Fixed</span>';
  if (source === "derived") return '<span class="tag tag-purple">Synced</span>';
  return hasExtracted ? '<span class="tag tag-warn">Cleared</span>' : '<span class="tag tag-danger">Missing</span>';
}

async function copyText(text, btn) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = orig; }, 1100);
    }
  } catch (_e) {
    showToast("Copy failed — please select and copy manually.", "error");
  }
}

function downloadTextFile(filename, content, mime) {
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

async function handlePdfFileSelected(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    showToast("Please choose a valid .pdf Udyam/MSME certificate file.", "error");
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showToast("PDF exceeds 15 MB limit.", "error");
    return;
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = await sha256HexFromBuffer(bytes.buffer);
    const extracted = await extractTextFromPdfBytes(bytes);
    const prev = preserveManualFieldsFromPrevious(state, document.getElementById("preserve-manual-toggle").checked);
    const fresh = createBlankState();

    fresh.mode = "pdf";
    fresh.is_demo = false;
    fresh.created_at = state?.created_at || fresh.created_at;
    fresh.raw_text_preview = extracted.raw_text_preview;
    fresh.extraction_notes = extracted.extraction_notes || [];
    fresh.original_extracted = extracted.fields || {};
    fresh.original_pdf = {
      filename: file.name,
      size_bytes: file.size,
      page_count: extracted.page_count || 1,
      sha256,
      sha256_at_upload: sha256,
      uploaded_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      readable: extracted.readable,
      hash_verified: true,
      engine_used: extracted.engine_used || "pdfjs-dist",
    };

    for (const def of FIELD_DEFINITIONS) {
      const k = def.key;
      const extVal = String(extracted.fields?.[k] || "").trim();
      const prevField = prev.fields?.[k];
      if (extVal) {
        fresh.fields[k] = {
          ...fresh.fields[k],
          value: extVal,
          extracted_value: extVal,
          source: "pdf",
          updated_at: fresh.updated_at,
        };
      } else if (prevField && prevField.value && (prevField.source === "manual_added" || prevField.source === "edited")) {
        fresh.fields[k] = { ...prevField, extracted_value: "" };
      }
    }

    fresh.custom_fields = prev.custom_fields || [];
    fresh.workflow_progress = prev.workflow_progress || fresh.workflow_progress;

    await saveOriginalPdfBytes(sha256, bytes.buffer);
    state = fresh;
    await saveState(state);
    renderAll();
    showToast(`Extracted genuine Udyam details from ${file.name}!`, "ok");
    setBmFeedback(`Extracted ${file.name} (${extracted.page_count || 1} page${extracted.page_count === 1 ? "" : "s"}). Ready for Stage 1 Business Info → Stage 2 BM Verify!`, "ok");
  } catch (err) {
    showToast(err.message || "Could not read PDF file.", "error");
  }
}

async function handleReverifyPdf() {
  if (!state?.original_pdf?.sha256) {
    showToast("No original PDF stored yet.", "error");
    return;
  }
  const buf = await loadOriginalPdfBytes(state.original_pdf.sha256_at_upload || state.original_pdf.sha256);
  if (!buf) {
    state.original_pdf.hash_verified = false;
    await saveState(state);
    renderAll();
    showToast("Original PDF bytes not found in local storage — please re-upload your original PDF.", "error");
    return;
  }
  const curHash = await sha256HexFromBuffer(buf);
  const ok = curHash === state.original_pdf.sha256_at_upload;
  state.original_pdf.hash_verified = ok;
  state.original_pdf.sha256 = curHash;
  await saveState(state);
  renderAll();
  showToast(ok ? "SHA-256 verified: Original PDF is 100% unmodified!" : "Hash mismatch!", ok ? "ok" : "error");
}

async function saveAllVisibleEdits() {
  document.querySelectorAll("[data-field]").forEach((inp) => {
    updateFieldInState(state, inp.dataset.field, inp.value);
  });
  await saveState(state);
  renderAll();
  showToast("All details saved locally and synced to BM Verify Autofill!", "ok");
}

function renderAuditSummary(audit) {
  const badge = document.getElementById("audit-status-badge");
  const headline = document.getElementById("audit-headline");
  const subline = document.getElementById("audit-subline");
  const counters = document.getElementById("audit-mini-counters");
  const chips = document.getElementById("missing-chips");

  if (state.is_demo) {
    badge.className = "status-badge status-danger";
    badge.textContent = "DEMO BLOCKED";
    headline.textContent = "Fictional demo sample active";
    subline.textContent = "Upload your real Udyam PDF before running autofill on business.facebook.com.";
  } else if (audit.error_count > 0) {
    badge.className = "status-badge status-danger";
    badge.textContent = "ACTION REQUIRED";
    headline.textContent = `${audit.error_count} missing required field(s)`;
    subline.textContent = "Click any red chip below to add genuine missing details right here.";
  } else if (audit.warning_count > 0) {
    badge.className = "status-badge status-warn";
    badge.textContent = "REVIEW WARNINGS";
    headline.textContent = `Required fields present (${audit.warning_count} note/warning)`;
    subline.textContent = "Verify every field against your original Udyam PDF before clicking Submit in Meta.";
  } else {
    badge.className = "status-badge status-ok";
    badge.textContent = "CHECKS PASSED";
    headline.textContent = "Ready for Stage 1 Business Info → Stage 2 BM Verify";
    subline.textContent = "All profile checks passed and original Udyam PDF is verified.";
  }

  counters.innerHTML = `
    <span class="tag tag-danger">${audit.error_count} Error(s)</span>
    <span class="tag tag-warn">${audit.warning_count} Warning(s)</span>
    <span class="tag tag-ok">${audit.passed_count} Passed</span>
  `;

  chips.innerHTML = "";
  for (const lbl of audit.missing_essential_fields || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "missing-chip";
    b.textContent = `+ Add ${lbl}`;
    b.addEventListener("click", () => {
      const firstMissingDef = FIELD_DEFINITIONS.find((d) => {
        const v = state.fields?.[d.key]?.value || "";
        return d.required_for_meta && !v.trim() && d.label.toLowerCase().includes(lbl.toLowerCase().split(" ")[0]);
      }) || FIELD_DEFINITIONS.find((d) => d.required_for_meta && !(state.fields?.[d.key]?.value || "").trim());
      if (firstMissingDef) {
        if (!PRIMARY_SECTIONS.has(state.fields?.[firstMissingDef.key]?.section)) {
          otherFieldsExpanded = true;
          document.getElementById("profile-secondary-sections").classList.remove("hidden");
          renderProfileEditor(audit);
        }
        const inp = document.getElementById(`input-${firstMissingDef.key}`);
        if (inp) {
          inp.scrollIntoView({ behavior: "smooth", block: "center" });
          inp.focus();
        }
      }
    });
    chips.appendChild(b);
  }

  const s1Done = Boolean(state.workflow_progress?.stage1_business_info_saved);
  const p1 = document.getElementById("wf-pill-s1");
  const p2 = document.getElementById("wf-pill-s2");
  p1.className = "step-pill " + (s1Done ? "done" : "active");
  p1.textContent = s1Done ? "✓ 1 · Business Info Saved" : "1 · Business Info Page";
  p2.className = "step-pill " + (s1Done ? "active" : "");
}

function renderPdfMeta() {
  const meta = state.original_pdf;
  const card = document.getElementById("pdf-meta-card");
  const drop = document.getElementById("dropzone");
  const pill = document.getElementById("pdf-status-pill");
  const notesBox = document.getElementById("extraction-notes-box");

  if (meta) {
    card.classList.remove("hidden");
    pill.className = "tag " + (meta.hash_verified ? "tag-ok" : "tag-danger");
    pill.textContent = meta.hash_verified ? "PDF Verified" : "Check Hash";
    document.getElementById("pdf-meta-filename").textContent = meta.filename || "—";
    const kb = meta.size_bytes ? `${(meta.size_bytes / 1024).toFixed(1)} KB` : "—";
    document.getElementById("pdf-meta-pagesize").textContent = `${meta.page_count || 1} pg · ${kb} · ${meta.engine_used || "pdfjs-dist"}`;
    document.getElementById("pdf-meta-hash").textContent = meta.hash_verified ? "Unmodified (SHA-256)" : "Check Required";
    document.getElementById("pdf-meta-hash").style.color = meta.hash_verified ? "var(--ok)" : "var(--danger)";
    document.getElementById("pdf-meta-sha").textContent = meta.sha256 || "";
    document.getElementById("raw-text-box").textContent = state.raw_text_preview || "(No selectable text extracted.)";
  } else {
    card.classList.add("hidden");
    pill.className = "tag tag-slate";
    pill.textContent = "No PDF";
  }

  const notes = state.extraction_notes || [];
  if (notes.length) {
    notesBox.classList.remove("hidden");
    notesBox.innerHTML = `<strong>Extraction Notes:</strong><ul>${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>`;
  } else {
    notesBox.classList.add("hidden");
  }
}

function renderProfileEditor(audit) {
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

  const stateHint = deriveStateHintFromUdyamPrefix(fields.udyam_registration_number?.value);
  const primaryBox = document.getElementById("profile-primary-sections");
  const secondaryBox = document.getElementById("profile-secondary-sections");
  primaryBox.innerHTML = "";
  secondaryBox.innerHTML = "";

  const buildFieldSection = (sec) => {
    const secFields = Object.values(fields).filter((f) => f.section === sec.key);
    if (!secFields.length) return null;

    const secEl = document.createElement("div");
    secEl.className = "field-section";
    secEl.innerHTML = `<h3>${escapeHtml(sec.title)}</h3>`;
    const grid = document.createElement("div");
    grid.className = "fields-grid";

    for (const f of secFields) {
      const def = defsByKey[f.key] || {};
      const val = f.value || "";
      const extVal = f.extracted_value || "";
      const isMissing = !val.trim();
      const isEdited = f.source === "edited";
      const isWide = f.key === "business_address" || f.key === "business_name" || f.key === "official_email" || f.key === "address_line";

      const item = document.createElement("div");
      item.id = `field-card-${f.key}`;
      item.className = "field-item" + (isMissing && f.required_for_meta ? " field-missing" : "") + (isEdited ? " field-edited" : "") + (isWide ? " field-wide" : "");

      let inputHtml = "";
      if (f.key === "business_address") {
        inputHtml = `<textarea id="input-${f.key}" data-field="${f.key}" rows="2">${escapeHtml(val)}</textarea>`;
      } else if (f.key === "state") {
        inputHtml = `<input id="input-${f.key}" data-field="${f.key}" type="text" list="indian-states-datalist" value="${escapeHtml(val)}" placeholder="Actual Indian State (e.g. UTTAR PRADESH)" />`;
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
        <div>${inputHtml}</div>
        ${isEdited && extVal ? `<div class="diff-hint"><strong>PDF:</strong> <code>${escapeHtml(extVal)}</code> — edited.</div>` : ""}
        ${showStateHint ? `<div class="field-desc" style="color:#1d4ed8">Udyam prefix hint: <strong>${escapeHtml(stateHint)}</strong> (verify on cert).</div>` : ""}
        ${issue ? `<div class="diff-hint" style="${errFields.has(f.key) ? "color:#991b1b" : ""}">${escapeHtml(issue.message)}</div>` : ""}
        <div class="field-actions">
          <button type="button" class="btn btn-sm btn-secondary btn-save-field" data-field="${f.key}">Save</button>
          ${val ? `<button type="button" class="btn-copy btn-copy-field" data-field="${f.key}">Copy</button>` : ""}
          ${showReset ? `<button type="button" class="btn btn-sm btn-ghost btn-reset-field" data-field="${f.key}">Reset PDF</button>` : ""}
        </div>
      `;
      grid.appendChild(item);
    }

    secEl.appendChild(grid);
    return secEl;
  };

  for (const sec of SECTION_METADATA) {
    const el = buildFieldSection(sec);
    if (!el) continue;
    if (PRIMARY_SECTIONS.has(sec.key)) primaryBox.appendChild(el);
    else secondaryBox.appendChild(el);
  }

  document.querySelectorAll(".btn-save-field").forEach((b) =>
    b.addEventListener("click", async () => {
      const k = b.dataset.field;
      const inp = document.getElementById(`input-${k}`);
      if (!inp) return;
      updateFieldInState(state, k, inp.value);
      await saveState(state);
      renderAll();
      showToast(`Saved ${k} & synced to BM Verify Autofill.`);
    })
  );
  document.querySelectorAll(".btn-copy-field").forEach((b) =>
    b.addEventListener("click", () => {
      const inp = document.getElementById(`input-${b.dataset.field}`);
      copyText(inp ? inp.value : "", b);
    })
  );
  document.querySelectorAll(".btn-reset-field").forEach((b) =>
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
      <div><strong>${escapeHtml(cf.label)}:</strong> <span>${escapeHtml(cf.value)}</span> <span class="tag tag-info">Manual</span></div>
      <div class="toolbar">
        <button type="button" class="btn btn-sm btn-outline btn-edit-cf" data-id="${escapeHtml(cf.id)}">Edit</button>
        <button type="button" class="btn btn-sm btn-danger btn-del-cf" data-id="${escapeHtml(cf.id)}">Remove</button>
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

function renderMetaMappingPanel() {
  const mapping = buildMetaMappingGuide(state);
  const checklist = state.checklist || {};
  const container = document.getElementById("mapping-cards");
  container.innerHTML = "";

  const renderCopyRows = (fields) =>
    `<div class="table-wrap"><table class="data-table compact-table"><tbody>
      ${fields
        .map(
          (f) => `
        <tr>
          <td style="width:36%"><strong>${escapeHtml(f.label)}</strong></td>
          <td>
            <div class="copy-cell">
              <span>${f.value ? `<code>${escapeHtml(f.value)}</code>` : '<span class="tag tag-danger">MISSING</span>'}</span>
              ${f.value ? `<button type="button" class="btn-copy btn-copy-map" data-val="${escapeHtml(f.value)}">Copy</button>` : ""}
            </div>
          </td>
        </tr>`
        )
        .join("")}
    </tbody></table></div>`;

  // STAGE 1: BUSINESS INFO PAGE
  const s1Checks = checklist.step2_portfolio || {};
  const box1 = document.createElement("div");
  box1.className = "meta-step-box stage1-box";
  box1.innerHTML = `
    <div class="meta-step-hdr">
      <div>
        <h3>1 · ${escapeHtml(mapping.step2_business_portfolio.title)}</h3>
        <span class="mapping-url">${escapeHtml(mapping.step2_business_portfolio.url)}</span>
      </div>
    </div>
    <div class="toolbar" style="margin-bottom:8px">
      <button type="button" class="btn btn-sm btn-primary btn-open-url" data-url="${STAGE1_URL}">Open Business Info Page</button>
      <button type="button" class="btn btn-sm btn-green btn-inject-now">Show Autofill Panel</button>
      <button type="button" class="btn btn-sm btn-outline btn-copy-all" data-stage="1">Copy All Stage 1</button>
    </div>
    ${renderCopyRows(mapping.step2_business_portfolio.fields)}
    <div class="step-checks">
      <label><input type="checkbox" class="checklist-chk" data-section="step2_portfolio" data-key="portfolio_selected" ${s1Checks.portfolio_selected ? "checked" : ""} /> Target Business Portfolio selected</label>
      <label><input type="checkbox" class="checklist-chk" data-section="step2_portfolio" data-key="info_saved_in_meta" ${s1Checks.info_saved_in_meta ? "checked" : ""} /> Saved Business Info in Meta (then proceed to Stage 2 BM Verify)</label>
    </div>
  `;
  container.appendChild(box1);

  // STAGE 2: BM VERIFY IN SECURITY CENTRE
  const s2Checks = checklist.step4_verification_info || {};
  const box2 = document.createElement("div");
  box2.className = "meta-step-box stage2-box";
  box2.innerHTML = `
    <div class="meta-step-hdr">
      <div>
        <h3>2 · ${escapeHtml(mapping.step4_security_centre.title)}</h3>
        <span class="mapping-url">${escapeHtml(mapping.step4_security_centre.url)}</span>
      </div>
    </div>
    <div class="toolbar" style="margin-bottom:8px">
      <button type="button" class="btn btn-sm btn-indigo btn-open-url" data-url="${STAGE2_URL}">Open BM Verify (Security)</button>
      <button type="button" class="btn btn-sm btn-green btn-inject-now">Inject BM Verify Panel</button>
      <button type="button" class="btn btn-sm btn-outline btn-copy-all" data-stage="2">Copy All BM Verify</button>
    </div>
    <ul class="instruction-list">${mapping.step4_security_centre.instructions.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>
    ${renderCopyRows(mapping.step4_security_centre.fields)}
    <div class="step-checks">
      <label><input type="checkbox" class="checklist-chk" data-section="step4_verification_info" data-key="inspected_registration_status_options" ${s2Checks.inspected_registration_status_options ? "checked" : ""} /> Selected 'Registered' (NOT 'Not yet registered')</label>
      <label><input type="checkbox" class="checklist-chk" data-section="step4_verification_info" data-key="business_details_entered" ${s2Checks.business_details_entered ? "checked" : ""} /> All Business Info details match BM Verify screen</label>
      <label><input type="checkbox" class="checklist-chk" data-section="step4_verification_info" data-key="phone_verification_completed_manually" ${s2Checks.phone_verification_completed_manually ? "checked" : ""} /> SMS/Text OTP completed manually (never bypassed)</label>
    </div>
  `;
  container.appendChild(box2);

  // STEP 5: DOCUMENT UPLOAD
  const doc = mapping.step5_document_upload.document || {};
  const s5 = checklist.step5_document_upload || {};
  const boxDoc = document.createElement("div");
  boxDoc.className = "meta-step-box docs-box";
  boxDoc.innerHTML = `
    <div class="meta-step-hdr">
      <h3>📎 ${escapeHtml(mapping.step5_document_upload.title)}</h3>
      <div class="toolbar">
        <button type="button" class="btn btn-sm btn-amber btn-attach-now">Attach Original PDF on Meta</button>
        ${doc.filename ? `<button type="button" class="btn-copy btn-copy-map" data-val="${escapeHtml(doc.filename)}">Copy PDF Name</button>` : ""}
      </div>
    </div>
    <div class="table-wrap">
      <table class="data-table compact-table">
        <tbody>
          <tr><td>Original PDF File</td><td>${doc.filename ? `<strong>${escapeHtml(doc.filename)}</strong>` : '<span class="tag tag-danger">No PDF uploaded</span>'}</td></tr>
          <tr><td>SHA-256 Unmodified</td><td>${doc.readable && doc.hash_verified ? '<span class="tag tag-ok">Verified</span>' : '<span class="tag tag-warn">Check Required</span>'}</td></tr>
          <tr><td>Name / Reg. No. Match PDF</td><td>${doc.current_name_matches_pdf && doc.current_reg_no_matches_pdf ? '<span class="tag tag-ok">Exact Match</span>' : '<span class="tag tag-warn">Verify Manually</span>'}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="step-checks">
      <label><input type="checkbox" class="checklist-chk" data-section="step5_document_upload" data-key="original_unmodified_pdf_selected_in_meta" ${s5.original_unmodified_pdf_selected_in_meta ? "checked" : ""} /> Original unmodified Udyam PDF attached in Meta (NOT a .jpg screenshot)</label>
    </div>
  `;
  container.appendChild(boxDoc);

  // WHATSAPP BUSINESS ACCOUNT (Compact)
  const boxWa = document.createElement("div");
  boxWa.className = "meta-step-box";
  boxWa.innerHTML = `
    <div class="meta-step-hdr">
      <h3>💬 ${escapeHtml(mapping.step3_whatsapp_account.title)}</h3>
      <button type="button" class="btn btn-sm btn-outline btn-open-url" data-url="${WHATSAPP_URL}">Open WhatsApp Accounts</button>
    </div>
    ${renderCopyRows(mapping.step3_whatsapp_account.fields)}
  `;
  container.appendChild(boxWa);

  // Wire buttons
  container.querySelectorAll(".btn-copy-map").forEach((b) => b.addEventListener("click", () => copyText(b.dataset.val, b)));
  container.querySelectorAll(".btn-open-url").forEach((b) =>
    b.addEventListener("click", () => openMetaUrlAndEnsurePanel(b.dataset.url))
  );
  container.querySelectorAll(".btn-inject-now").forEach((b) =>
    b.addEventListener("click", () => injectPanelOnActiveMetaTab())
  );
  container.querySelectorAll(".btn-attach-now").forEach((b) =>
    b.addEventListener("click", () => attachOriginalPdfOnMetaTab())
  );
  container.querySelectorAll(".btn-copy-all").forEach((b) =>
    b.addEventListener("click", () => {
      const stg = b.dataset.stage;
      const sec = stg === "1" ? mapping.step2_business_portfolio : mapping.step4_security_centre;
      const text = sec.fields.map((f) => `${f.label}: ${f.value || "(MISSING)"}`).join("\n");
      copyText(text, b);
    })
  );
  container.querySelectorAll(".checklist-chk").forEach((chk) =>
    chk.addEventListener("change", async () => {
      const sectionKey = chk.dataset.section;
      updateChecklistInState(state, { [sectionKey]: { [chk.dataset.key]: chk.checked } });
      if (sectionKey === "step2_portfolio" && chk.dataset.key === "info_saved_in_meta") {
        state.workflow_progress = { ...(state.workflow_progress || {}), stage1_business_info_saved: chk.checked };
      }
      await saveState(state);
      renderAll();
      showToast("Checklist saved.");
    })
  );
}

function renderAuditPanel(audit) {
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
      if (ext && cur === ext) st = '<span class="tag tag-ok">Exact</span>';
      else if (ext && cur !== ext) st = '<span class="tag tag-warn">Differs</span>';
      else if (!ext && cur) st = '<span class="tag tag-info">Manual</span>';
      else if (!ext && !cur && f.required_for_meta) st = '<span class="tag tag-danger">Missing</span>';
      return `<tr><td><strong>${escapeHtml(f.label)}</strong></td><td>${ext ? escapeHtml(ext) : '<span class="muted">—</span>'}</td><td>${cur ? escapeHtml(cur) : '<span class="muted">—</span>'}</td><td>${st}</td></tr>`;
    })
    .join("");
}

function renderGatePanel(audit) {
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
    pill.textContent = "AWAITING CONFIRMATION";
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
    ["Business name (Udyam)", fields.business_name?.value || "—", Boolean(fields.business_name?.value) && fields.business_name?.value === fields.business_name?.extracted_value],
    ["Udyam Registration Number", fields.udyam_registration_number?.value || "—", Boolean(fields.udyam_registration_number?.value) && fields.udyam_registration_number?.value === fields.udyam_registration_number?.extracted_value],
    ["Address, City, State, PIN", [fields.business_address?.value, fields.city_district?.value, fields.state?.value, fields.pin_code?.value].filter(Boolean).join(" · ") || "—", Boolean(fields.business_address?.value && fields.city_district?.value && fields.state?.value && fields.state.value.toLowerCase() !== "india" && /^[1-9]\d{5}$/.test(fields.pin_code?.value || ""))],
    ["Genuine Business Phone", fields.mobile_number?.value || "—", Boolean(fields.mobile_number?.value) && !audit.errors.some((e) => e.field === "mobile_number")],
    ["Genuine HTTPS Website", fields.website?.value || "—", Boolean(fields.website?.value?.startsWith("https://")) && !audit.errors.some((e) => e.field === "website")],
    ["Original Udyam PDF Unmodified", pdf ? `${pdf.filename} (${pdf.hash_verified ? "SHA-256 OK" : "Check"})` : "Not uploaded", Boolean(pdf && pdf.readable && pdf.hash_verified)],
  ];
  document.getElementById("final-summary-body").innerHTML = rows
    .map(([l, v, ok]) => `<tr><td><strong>${escapeHtml(l)}</strong></td><td>${escapeHtml(v)}</td><td>${ok ? '<span class="tag tag-ok">OK</span>' : '<span class="tag tag-danger">Check</span>'}</td></tr>`)
    .join("");

  const confirmDefs = [
    ["country_india_confirmed", "Country is India"],
    ["business_type_sole_proprietorship_confirmed", "Business type is Sole Proprietorship"],
    ["name_matches_udyam_certificate", "Business name matches Udyam PDF"],
    ["registration_number_accurate", "Udyam Registration No. accurate"],
    ["address_matches_certificate", "Address, City, State & PIN match PDF"],
    ["phone_number_genuine", "Business phone number is genuine"],
    ["website_genuine_https", "Website is genuine HTTPS (if required)"],
    ["original_udyam_uploaded", "Original unmodified Udyam PDF attached"],
    ["phone_verification_completed", "Phone OTP completed manually"],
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

function renderAll() {
  lastAudit = validateProfileState(state);
  document.getElementById("demo-banner").classList.toggle("hidden", !state.is_demo);
  renderAuditSummary(lastAudit);
  renderPdfMeta();
  renderProfileEditor(lastAudit);
  renderMetaMappingPanel();
  renderAuditPanel(lastAudit);
  renderGatePanel(lastAudit);
}

/* ---- Meta Autofill & Injection Action Handlers ---- */

async function refreshMetaTabStatus() {
  const pill = document.getElementById("meta-tab-status-pill");
  const res = await sendExtensionMessage({ type: "GET_META_TAB_STATUS" });
  if (res && res.preview_mode) {
    pill.className = "tag tag-info";
    pill.textContent = "Preview Mode";
    return;
  }
  if (res && res.ok && res.hasMetaTab) {
    const sec = /security/.test(res.url || "");
    pill.className = "tag tag-ok";
    pill.textContent = sec ? "Meta: Security Centre Open" : "Meta Tab Open";
  } else {
    pill.className = "tag tag-warn";
    pill.textContent = "No Meta Tab Open";
  }
}

async function injectPanelOnActiveMetaTab() {
  setBmFeedback("Injecting & opening BM Verify Autofill panel on Meta tab…", "ok");
  const res = await sendExtensionMessage({ type: "INJECT_OR_SHOW_PANEL_ACTIVE_TAB" });
  if (res && res.preview_mode) {
    setBmFeedback(res.error, "warn");
    showToast("Preview mode — install the v2.1 extension ZIP to inject directly into business.facebook.com.", "error");
    return;
  }
  if (res && res.ok) {
    setBmFeedback("✓ BM Verify Autofill panel is now active & expanded on your Meta tab! All BM Verify & Business Info buttons are visible there.", "ok");
    showToast("BM Verify Autofill panel opened on Meta tab!", "ok");
  } else if (res && res.not_meta_tab) {
    setBmFeedback(res.error, "warn");
  } else {
    setBmFeedback((res && res.error) || "Could not inject panel.", "err");
  }
  refreshMetaTabStatus();
}

async function openMetaUrlAndEnsurePanel(url) {
  if (hasChromeExtensionRuntime()) {
    // If a Meta tab is ALREADY open, navigate it or open new tab and ensure panel is ready
    const status = await sendExtensionMessage({ type: "GET_META_TAB_STATUS" });
    if (status && status.hasMetaTab) {
      await sendExtensionMessage({ type: "OPEN_META_BUSINESS_SUITE", url });
      setBmFeedback("Opened " + url + " — BM Verify Autofill panel will appear automatically at top-right!", "ok");
    } else {
      await sendExtensionMessage({ type: "OPEN_META_BUSINESS_SUITE", url });
      setBmFeedback("Opened " + url + " — log into Meta Business Suite if asked; BM Verify Autofill panel appears automatically.", "ok");
    }
    showToast("Opening Meta Business Suite…", "ok");
  } else {
    setBmFeedback("Opening " + url + " in a new tab (install the v2.1 Chrome extension to show the live autofill panel on Meta).", "warn");
    window.open(url, "_blank", "noopener");
  }
  setTimeout(refreshMetaTabStatus, 800);
}

async function runAutofillActiveTab() {
  document.querySelectorAll("[data-field]").forEach((inp) => updateFieldInState(state, inp.dataset.field, inp.value));
  await saveState(state);
  const res = await sendExtensionMessage({ type: "TRIGGER_AUTOFILL_ACTIVE_TAB" });
  if (res && res.preview_mode) {
    setBmFeedback(res.error, "warn");
  } else if (res && res.guardrail_stopped) {
    setBmFeedback(res.message, "err");
  } else if (res && res.ok) {
    setBmFeedback(res.message || "Autofill complete on active Meta page.", "ok");
  } else {
    setBmFeedback((res && res.error) || "Could not run autofill on active tab.", "warn");
  }
}

async function attachOriginalPdfOnMetaTab() {
  const res = await sendExtensionMessage({ type: "TRIGGER_ATTACH_PDF_ACTIVE_TAB" });
  if (res && res.preview_mode) {
    setBmFeedback(res.error, "warn");
  } else if (res && res.attached) {
    setBmFeedback(res.reason, "ok");
  } else {
    setBmFeedback((res && res.reason) || (res && res.error) || "Open BM Verify → Upload Documents first.", "warn");
  }
}

/* ---- Bootstrap & Event Listeners ---- */

async function init() {
  const dl = document.getElementById("indian-states-datalist");
  const indiaGeo = await import("./india_geo.js");
  for (const st of indiaGeo.INDIAN_STATES_AND_UTS) {
    const opt = document.createElement("option");
    opt.value = st;
    dl.appendChild(opt);
  }

  state = (await loadState()) || createBlankState();
  renderAll();
  refreshMetaTabStatus();

  if (!hasChromeExtensionRuntime()) {
    const dlBanner = document.getElementById("preview-download-banner");
    if (dlBanner) dlBanner.classList.remove("hidden");
  }

  // File inputs (top header + compact dropzone)
  document.getElementById("pdf-file-input").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handlePdfFileSelected(f);
    e.target.value = "";
  });
  document.getElementById("pdf-file-input-inline").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handlePdfFileSelected(f);
    e.target.value = "";
  });

  const dropzone = document.getElementById("dropzone");
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    const f = e.dataTransfer?.files?.[0];
    if (f) handlePdfFileSelected(f);
  });

  // Top header & BM Verify action buttons
  document.getElementById("btn-top-inject-panel").addEventListener("click", injectPanelOnActiveMetaTab);
  document.getElementById("btn-inject-panel-now").addEventListener("click", injectPanelOnActiveMetaTab);
  document.getElementById("btn-open-stage1").addEventListener("click", () => openMetaUrlAndEnsurePanel(STAGE1_URL));
  document.getElementById("btn-open-stage2").addEventListener("click", () => openMetaUrlAndEnsurePanel(STAGE2_URL));
  document.getElementById("btn-autofill-active-tab").addEventListener("click", runAutofillActiveTab);
  document.getElementById("btn-attach-pdf-tab").addEventListener("click", attachOriginalPdfOnMetaTab);
  document.getElementById("btn-refresh-meta-status").addEventListener("click", refreshMetaTabStatus);

  document.getElementById("btn-start-blank").addEventListener("click", async () => {
    state = createBlankState();
    await saveState(state);
    renderAll();
    showToast("Started blank manual profile.");
  });
  document.getElementById("btn-load-demo").addEventListener("click", async () => {
    state = createDemoState();
    await saveState(state);
    renderAll();
    showToast("Loaded fictional demo preview data.", "ok");
  });
  document.getElementById("btn-clear-demo").addEventListener("click", async () => {
    state = createBlankState();
    await saveState(state);
    renderAll();
    showToast("Cleared demo data.");
  });

  document.getElementById("btn-export-json").addEventListener("click", (e) => {
    e.preventDefault();
    downloadTextFile("business_profile.json", JSON.stringify(buildJsonExport(state, lastAudit), null, 2), "application/json");
  });
  document.getElementById("btn-export-md").addEventListener("click", (e) => {
    e.preventDefault();
    downloadTextFile("meta_verification_checklist.md", buildMarkdownExport(state, lastAudit), "text/markdown");
  });

  document.getElementById("btn-reverify-pdf").addEventListener("click", handleReverifyPdf);
  document.getElementById("btn-toggle-rawtext").addEventListener("click", () => {
    document.getElementById("raw-text-box").classList.toggle("hidden");
  });
  document.getElementById("btn-toggle-other-fields").addEventListener("click", () => {
    otherFieldsExpanded = !otherFieldsExpanded;
    const box = document.getElementById("profile-secondary-sections");
    box.classList.toggle("hidden", !otherFieldsExpanded);
    document.getElementById("btn-toggle-other-fields").textContent = otherFieldsExpanded
      ? "▾ Hide Extra Certificate Registration Details"
      : "▸ Show All Certificate Details (Enterprise Type, Major Activity, NIC Codes, Dates, DIC, MSME-DFO)";
  });

  document.getElementById("btn-save-all").addEventListener("click", saveAllVisibleEdits);
  document.getElementById("btn-reset-all").addEventListener("click", async () => {
    for (const def of FIELD_DEFINITIONS) {
      if (state.fields?.[def.key]?.extracted_value) resetFieldToPdf(state, def.key);
    }
    await saveState(state);
    renderAll();
    showToast("Reset all extracted fields back to original PDF values.");
  });
  document.getElementById("btn-sync-whatsapp").addEventListener("click", async () => {
    updateFieldInState(state, "whatsapp_account_name", state.fields?.business_name?.value || "");
    updateFieldInState(state, "whatsapp_display_name", state.fields?.business_name?.value || "");
    await saveState(state);
    renderAll();
    showToast("Synced WhatsApp account & display name from Business Name.");
  });

  document.getElementById("custom-field-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      addCustomFieldToState(
        state,
        document.getElementById("custom-field-label").value,
        document.getElementById("custom-field-value").value
      );
      document.getElementById("custom-field-label").value = "";
      document.getElementById("custom-field-value").value = "";
      await saveState(state);
      renderAll();
      showToast("Added custom field.");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("btn-refresh-audit").addEventListener("click", () => {
    renderAll();
    showToast("Re-ran consistency & PDF audit.");
  });

  document.getElementById("btn-check-all-gate").addEventListener("click", async () => {
    const updates = {};
    document.querySelectorAll(".step6-chk").forEach((c) => { updates[c.dataset.key] = true; });
    updates.ready_for_manual_meta_submit = true;
    updateChecklistInState(state, { step6_final_gate: updates });
    await saveState(state);
    renderAll();
    showToast("Marked all Step 6 manual confirmations.");
  });
  document.getElementById("btn-clear-all-gate").addEventListener("click", async () => {
    const updates = {};
    document.querySelectorAll(".step6-chk").forEach((c) => { updates[c.dataset.key] = false; });
    updates.ready_for_manual_meta_submit = false;
    updateChecklistInState(state, { step6_final_gate: updates });
    await saveState(state);
    renderAll();
    showToast("Cleared Step 6 confirmations.");
  });
  document.getElementById("chk-ready-submit").addEventListener("change", async (e) => {
    updateChecklistInState(state, { step6_final_gate: { ready_for_manual_meta_submit: e.target.checked } });
    await saveState(state);
    renderAll();
  });
  document.getElementById("btn-save-post-status").addEventListener("click", async () => {
    updateChecklistInState(state, {
      step6_final_gate: {
        post_submission_meta_status: document.getElementById("post-meta-status").value,
        post_submission_notes: document.getElementById("post-meta-notes").value,
      },
    });
    await saveState(state);
    showToast("Saved post-submission status log.");
  });
  document.getElementById("btn-toggle-md-preview").addEventListener("click", () => {
    const pre = document.getElementById("markdown-preview");
    if (pre.classList.contains("hidden")) {
      pre.textContent = buildMarkdownExport(state, lastAudit);
      pre.classList.remove("hidden");
    } else {
      pre.classList.add("hidden");
    }
  });

  // Live sync if edited from the Meta floating panel!
  if (hasChromeExtensionRuntime() && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.bm_verify_extension_state_v1 && changes.bm_verify_extension_state_v1.newValue) {
        state = changes.bm_verify_extension_state_v1.newValue;
        renderAll();
      }
    });
  }
}

init();
