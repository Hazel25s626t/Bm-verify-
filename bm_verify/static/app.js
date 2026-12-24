(function () {
  "use strict";

  let appData = null;
  const pendingEdits = {};

  // ---------- Utilities ----------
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
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.classList.add("hidden");
    }, 3400);
  }

  async function apiJson(url, options = {}) {
    const resp = await fetch(url, options);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  async function copyText(text, btnEl) {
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
      const orig = btnEl ? btnEl.textContent : "";
      if (btnEl) btnEl.textContent = "Copied!";
      showToast("Copied exact value to clipboard.");
      if (btnEl) {
        setTimeout(() => {
          btnEl.textContent = orig;
        }, 1200);
      }
    } catch (_err) {
      showToast("Could not copy to clipboard automatically.", "error");
    }
  }

  function sourceBadgeHtml(source, hasExtracted) {
    const map = {
      pdf: ['<span class="tag tag-ok">From PDF</span>'],
      edited: ['<span class="tag tag-warn">Edited (Differs from PDF)</span>'],
      manual_added: ['<span class="tag tag-info">Manually Added</span>'],
      fixed_rule: ['<span class="tag tag-slate">Fixed Selection</span>'],
      derived: ['<span class="tag tag-purple">Synced</span>'],
      missing: [
        hasExtracted
          ? '<span class="tag tag-warn">Cleared (Was in PDF)</span>'
          : '<span class="tag tag-danger">Missing — Add Manually</span>',
      ],
    };
    return (map[source] || ['<span class="tag tag-slate">Unknown</span>'])[0];
  }

  // ---------- Smooth Section Scroll (All-in-One View) ----------
  function switchTab(tabName) {
    const target = document.getElementById(`panel-${tabName}`);
    if (target && target.scrollIntoView) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if (tabName === "export") {
      refreshMarkdownPreview();
    }
  }

  // ---------- Render Root ----------
  function applyData(data) {
    appData = data;
    Object.keys(pendingEdits).forEach((k) => delete pendingEdits[k]);
    renderAll();
  }

  function renderAll() {
    if (!appData) return;
    renderDatalist();
    renderDemoBanner();
    renderAuditBanner();
    renderPdfMetadata();
    renderProfileEditor();
    renderAuditTab();
    renderMappingTab();
    renderGateTab();
  }

  function renderDatalist() {
    const dl = document.getElementById("indian-states-datalist");
    dl.innerHTML = (appData.indian_states || [])
      .map((s) => `<option value="${escapeHtml(s)}"></option>`)
      .join("");
  }

  function renderDemoBanner() {
    const banner = document.getElementById("demo-banner");
    banner.classList.toggle("hidden", !appData.state.is_demo);
  }

  function renderAuditBanner() {
    const audit = appData.audit;
    const badge = document.getElementById("audit-status-badge");
    const headline = document.getElementById("audit-headline");
    const subline = document.getElementById("audit-subline");
    const chips = document.getElementById("missing-chips");
    const tabBadge = document.getElementById("tab-audit-badge");

    if (audit.is_demo) {
      badge.className = "status-badge status-warn";
      badge.textContent = "DEMO PREVIEW";
      headline.textContent = "Fictional demo data loaded";
      subline.textContent = "Upload your genuine original MSME/Udyam certificate PDF to begin verification preparation.";
    } else if (audit.error_count > 0) {
      badge.className = "status-badge status-danger";
      badge.textContent = "ACTION REQUIRED";
      headline.textContent = `${audit.error_count} blocker(s) and ${audit.warning_count} warning(s) detected`;
      subline.textContent = "Resolve missing genuine details or errors below. Never fabricate missing information.";
    } else if (audit.warning_count > 0) {
      badge.className = "status-badge status-warn";
      badge.textContent = "REVIEW WARNINGS";
      headline.textContent = `All required fields present (${audit.warning_count} warning(s) to verify)`;
      subline.textContent = "Verify any manually edited or added details character-for-character against your original Udyam PDF.";
    } else {
      badge.className = "status-badge status-ok";
      badge.textContent = "CHECKS PASSED";
      headline.textContent = "All business profile checks passed";
      subline.textContent = "Follow Steps 2–5 manually in your browser, then complete Step 6 final gate before clicking Submit in Meta.";
    }

    if (audit.error_count > 0) {
      tabBadge.textContent = String(audit.error_count);
      tabBadge.classList.remove("hidden");
    } else {
      tabBadge.classList.add("hidden");
    }

    const missing = audit.missing_essential_fields || [];
    chips.innerHTML = "";
    if (missing.length > 0) {
      missing.forEach((lbl) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "missing-chip";
        btn.textContent = `+ Add ${lbl}`;
        btn.addEventListener("click", () => {
          switchTab("extract");
          const firstErr = (audit.errors || [])[0];
          if (firstErr && firstErr.field) {
            const input = document.getElementById(`input-${firstErr.field}`);
            if (input) {
              input.scrollIntoView({ behavior: "smooth", block: "center" });
              input.focus();
            }
          }
        });
        chips.appendChild(btn);
      });
    }
  }

  function renderPdfMetadata() {
    const pdfMeta = appData.state.original_pdf;
    const metaCard = document.getElementById("pdf-meta-card");
    const notesBox = document.getElementById("extraction-notes-box");

    if (pdfMeta) {
      metaCard.classList.remove("hidden");
      document.getElementById("pdf-meta-filename").textContent = pdfMeta.filename || "—";
      const kb = pdfMeta.size_bytes ? `${(pdfMeta.size_bytes / 1024).toFixed(1)} KB` : "—";
      document.getElementById("pdf-meta-pagesize").textContent = `${pdfMeta.page_count || 1} page(s) · ${kb}`;
      document.getElementById("pdf-meta-engine").textContent = pdfMeta.engine_used || "local";
      const hashOk = Boolean(pdfMeta.hash_verified);
      document.getElementById("pdf-meta-hash").textContent = hashOk ? "Verified Unmodified" : "Hash Check Failed";
      document.getElementById("pdf-meta-hash").style.color = hashOk ? "var(--ok)" : "var(--danger)";
      document.getElementById("pdf-meta-sha").textContent = pdfMeta.sha256 || "";
      document.getElementById("raw-text-box").textContent =
        appData.state.raw_text_preview || "(No selectable text extracted.)";
    } else {
      metaCard.classList.add("hidden");
    }

    const notes = appData.state.extraction_notes || [];
    if (notes.length > 0) {
      notesBox.classList.remove("hidden");
      notesBox.innerHTML =
        `<strong>Extraction Notes:</strong><ul>` +
        notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("") +
        `</ul>`;
    } else {
      notesBox.classList.add("hidden");
    }
  }

  function renderProfileEditor() {
    const fields = appData.state.fields || {};
    const sections = appData.sections || [];
    const defsByKey = {};
    (appData.field_definitions || []).forEach((d) => {
      defsByKey[d.key] = d;
    });
    const errFields = new Set((appData.audit.errors || []).map((e) => e.field));
    const warnFields = new Set((appData.audit.warnings || []).map((w) => w.field));

    // Provenance summary pills
    const counts = appData.audit.field_counts || {};
    document.getElementById("provenance-summary").innerHTML = [
      `<span class="prov-pill" style="border-color:#a7f3d0;background:#ecfdf5;color:#0f766e">From PDF: ${counts.pdf || 0}</span>`,
      `<span class="prov-pill" style="border-color:#bfdbfe;background:#eff6ff;color:#1d4ed8">Manually Added / Edited: ${(counts.manual_added || 0) + (counts.edited || 0)}</span>`,
      `<span class="prov-pill" style="border-color:#ddd6fe;background:#f5f3ff;color:#6d28d9">Fixed / Synced: ${(counts.fixed_rule || 0) + (counts.derived || 0)}</span>`,
      `<span class="prov-pill" style="border-color:#fecaca;background:#fef2f2;color:#b91c1c">Missing: ${counts.missing || 0}</span>`,
    ].join("");

    const container = document.getElementById("profile-sections");
    container.innerHTML = "";

    sections.forEach((sec) => {
      const secFields = Object.values(fields).filter((f) => f.section === sec.key);
      if (secFields.length === 0) return;

      const secEl = document.createElement("div");
      secEl.className = "field-section";
      secEl.innerHTML = `
        <div class="field-section-header">
          <h3>${escapeHtml(sec.title)}</h3>
          <p class="muted">${escapeHtml(sec.subtitle)}</p>
        </div>
      `;

      const grid = document.createElement("div");
      grid.className = "fields-grid";

      secFields.forEach((f) => {
        const def = defsByKey[f.key] || {};
        const val = f.value || "";
        const extVal = f.extracted_value || "";
        const isMissing = !val.trim();
        const isEdited = f.source === "edited";
        const isWide = f.key === "business_address" || f.key === "business_name" || f.key === "business_activity";

        const item = document.createElement("div");
        item.className = "field-item" + (isMissing && f.required_for_meta ? " field-missing" : "") + (isEdited ? " field-edited" : "") + (isWide ? " field-wide" : "");
        item.id = `field-card-${f.key}`;

        let inputHtml = "";
        if (f.key === "business_address") {
          inputHtml = `<textarea id="input-${f.key}" data-field="${f.key}" rows="2" placeholder="${escapeHtml(def.description || "")}">${escapeHtml(val)}</textarea>`;
        } else if (f.key === "state") {
          inputHtml = `<input id="input-${f.key}" data-field="${f.key}" type="text" list="indian-states-datalist" value="${escapeHtml(val)}" placeholder="Exact State from certificate (e.g. Bihar)" />`;
        } else if (f.key === "website") {
          inputHtml = `<input id="input-${f.key}" data-field="${f.key}" type="url" value="${escapeHtml(val)}" placeholder="https://your-real-business.in (never use a fake website)" />`;
        } else {
          inputHtml = `<input id="input-${f.key}" data-field="${f.key}" type="text" value="${escapeHtml(val)}" placeholder="${escapeHtml(def.description || "")}" />`;
        }

        const showResetBtn = Boolean(extVal) || def.extracted_from_pdf;
        const issueNote = (appData.audit.errors.find((e) => e.field === f.key) || appData.audit.warnings.find((w) => w.field === f.key));

        item.innerHTML = `
          <div class="field-top">
            <label class="field-label" for="input-${f.key}">
              ${escapeHtml(f.label)}${f.required_for_meta ? '<span class="req-star" title="Required for Meta">*</span>' : ""}
            </label>
            ${sourceBadgeHtml(f.source, Boolean(extVal))}
          </div>
          <p class="field-desc">${escapeHtml(f.description || "")}</p>
          <div class="field-controls">
            ${inputHtml}
          </div>
          ${
            isEdited && extVal
              ? `<div class="diff-hint"><strong>Original PDF value:</strong> <code>${escapeHtml(extVal)}</code> — edited value differs from original certificate.</div>`
              : ""
          }
          ${
            issueNote
              ? `<div class="${errFields.has(f.key) ? "diff-hint" : "field-desc"}" style="${errFields.has(f.key) ? "color:#991b1b" : "color:#b45309"}">${escapeHtml(issueNote.message)}</div>`
              : ""
          }
          <div class="field-actions">
            <button type="button" class="btn btn-sm btn-secondary btn-save-field" data-field="${f.key}">Save Field</button>
            ${val ? `<button type="button" class="btn-copy btn-copy-field" data-field="${f.key}">Copy</button>` : ""}
            ${
              showResetBtn
                ? `<button type="button" class="btn btn-sm btn-ghost btn-reset-field" data-field="${f.key}">Reset to PDF</button>`
                : ""
            }
          </div>
        `;

        grid.appendChild(item);
      });

      secEl.appendChild(grid);
      container.appendChild(secEl);
    });

    // Bind inline edit tracking
    container.querySelectorAll("[data-field]").forEach((inp) => {
      if (inp.tagName === "INPUT" || inp.tagName === "TEXTAREA") {
        inp.addEventListener("input", () => {
          pendingEdits[inp.dataset.field] = inp.value;
        });
      }
    });

    // Bind per-field buttons
    container.querySelectorAll(".btn-save-field").forEach((btn) => {
      btn.addEventListener("click", () => saveSingleField(btn.dataset.field));
    });
    container.querySelectorAll(".btn-copy-field").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.field;
        const inp = document.getElementById(`input-${key}`);
        copyText(inp ? inp.value : "", btn);
      });
    });
    container.querySelectorAll(".btn-reset-field").forEach((btn) => {
      btn.addEventListener("click", () => resetSingleField(btn.dataset.field));
    });

    renderCustomFields();
  }

  function renderCustomFields() {
    const list = appData.state.custom_fields || [];
    const box = document.getElementById("custom-fields-list");
    if (list.length === 0) {
      box.innerHTML = `<p class="muted">No custom fields added yet. Use the form above to manually add extra registration details if needed.</p>`;
      return;
    }
    box.innerHTML = "";
    list.forEach((cf) => {
      const row = document.createElement("div");
      row.className = "custom-field-row";
      row.innerHTML = `
        <div>
          <strong>${escapeHtml(cf.label)}:</strong>
          <span>${escapeHtml(cf.value)}</span>
          <span class="tag tag-info" style="margin-left:6px">Manually Added</span>
        </div>
        <div class="editor-toolbar">
          <button type="button" class="btn btn-sm btn-outline btn-edit-cf" data-id="${cf.id}">Edit</button>
          <button type="button" class="btn btn-sm btn-danger btn-del-cf" data-id="${cf.id}">Remove</button>
        </div>
      `;
      box.appendChild(row);
    });

    box.querySelectorAll(".btn-edit-cf").forEach((btn) => {
      btn.addEventListener("click", () => startEditCustomField(btn.dataset.id));
    });
    box.querySelectorAll(".btn-del-cf").forEach((btn) => {
      btn.addEventListener("click", () => deleteCustomField(btn.dataset.id));
    });
  }

  function startEditCustomField(fieldId) {
    const cf = (appData.state.custom_fields || []).find((c) => c.id === fieldId);
    if (!cf) return;
    const box = document.getElementById("custom-fields-list");
    box.innerHTML = "";
    (appData.state.custom_fields || []).forEach((item) => {
      const row = document.createElement("div");
      if (item.id === fieldId) {
        row.className = "custom-field-row editing";
        row.innerHTML = `
          <div class="custom-field-form" style="margin:0;flex:1">
            <input id="edit-cf-label" type="text" value="${escapeHtml(item.label)}" />
            <input id="edit-cf-value" type="text" value="${escapeHtml(item.value)}" />
            <div class="editor-toolbar">
              <button type="button" class="btn btn-sm btn-primary" id="btn-save-cf">Save</button>
              <button type="button" class="btn btn-sm btn-outline" id="btn-cancel-cf">Cancel</button>
            </div>
          </div>
        `;
        box.appendChild(row);
        document.getElementById("btn-save-cf").addEventListener("click", async () => {
          try {
            const res = await apiJson(`/api/profile/custom-field/${fieldId}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                label: document.getElementById("edit-cf-label").value,
                value: document.getElementById("edit-cf-value").value,
              }),
            });
            applyData(res.data);
            showToast("Custom field updated.");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
        document.getElementById("btn-cancel-cf").addEventListener("click", renderCustomFields);
      } else {
        row.className = "custom-field-row";
        row.innerHTML = `
          <div><strong>${escapeHtml(item.label)}:</strong> <span>${escapeHtml(item.value)}</span></div>
        `;
        box.appendChild(row);
      }
    });
  }

  async function deleteCustomField(fieldId) {
    try {
      const res = await apiJson(`/api/profile/custom-field/${fieldId}`, { method: "DELETE" });
      applyData(res.data);
      showToast("Custom field removed.");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderAuditTab() {
    const audit = appData.audit;
    document.getElementById("count-errors").textContent = audit.error_count;
    document.getElementById("count-warnings").textContent = audit.warning_count;
    document.getElementById("count-passed").textContent = audit.passed_count;

    const renderList = (elId, items, cls, emptyText) => {
      const el = document.getElementById(elId);
      if (!items || items.length === 0) {
        el.innerHTML = `<div class="audit-item">${escapeHtml(emptyText)}</div>`;
        return;
      }
      el.innerHTML = items
        .map(
          (it) => `
          <div class="audit-item ${cls}">
            <strong>${escapeHtml(it.field)}:</strong> ${escapeHtml(it.message)}
          </div>`
        )
        .join("");
    };

    renderList("audit-errors", audit.errors, "audit-item-err", "No blockers detected.");
    renderList("audit-warnings", audit.warnings, "audit-item-warn", "No warnings detected.");
    renderList("audit-passed", audit.passed, "audit-item-ok", "No passed checks yet.");

    // Diff table: Original PDF vs Current Profile
    const fields = appData.state.fields || {};
    const tbody = document.getElementById("diff-table-body");
    const rows = Object.values(fields).filter(
      (f) => f.extracted_from_pdf || f.required_for_meta || (f.value && f.value.trim())
    );
    tbody.innerHTML = rows
      .map((f) => {
        const cur = (f.value || "").trim();
        const ext = (f.extracted_value || "").trim();
        let statusHtml = '<span class="tag tag-slate">Not on PDF</span>';
        if (ext && cur === ext) statusHtml = '<span class="tag tag-ok">Exact Match</span>';
        else if (ext && cur !== ext) statusHtml = '<span class="tag tag-warn">Differs from PDF</span>';
        else if (!ext && cur) statusHtml = '<span class="tag tag-info">Manually Added</span>';
        else if (!ext && !cur && f.required_for_meta) statusHtml = '<span class="tag tag-danger">Missing Required</span>';

        return `
          <tr>
            <td><strong>${escapeHtml(f.label)}</strong></td>
            <td>${ext ? escapeHtml(ext) : '<span class="muted">— (not extracted)</span>'}</td>
            <td>${cur ? escapeHtml(cur) : '<span class="muted">— (empty)</span>'}</td>
            <td>${statusHtml}</td>
          </tr>
        `;
      })
      .join("");
  }

  function renderMappingTab() {
    const mapping = appData.mapping;
    const checklist = appData.state.checklist || {};
    const container = document.getElementById("mapping-cards");
    container.innerHTML = "";

    const renderMappingCard = (stepKey, sectionObj, checksMeta) => {
      const card = document.createElement("div");
      card.className = "card";

      const rowsHtml = sectionObj.fields
        .map((f) => {
          const val = f.value || "";
          const valDisplay = val
            ? `<code>${escapeHtml(val)}</code>`
            : `<span class="tag tag-danger">MISSING — enter genuine value in Step 1</span>`;
          return `
            <tr>
              <td><strong>${escapeHtml(f.label)}</strong></td>
              <td><div class="copy-cell"><span>${valDisplay}</span>${val ? `<button type="button" class="btn-copy btn-copy-map" data-val="${escapeHtml(val)}">Copy</button>` : ""}</div></td>
              <td>${escapeHtml(f.expected)}</td>
            </tr>
          `;
        })
        .join("");

      const instrHtml = (sectionObj.instructions || []).map((i) => `<li>${escapeHtml(i)}</li>`).join("");
      const curChecks = checklist[checksMeta.sectionKey] || {};
      const checksHtml = checksMeta.items
        .map(
          (it) => `
          <label>
            <input type="checkbox" class="checklist-chk" data-section="${checksMeta.sectionKey}" data-key="${it.key}" ${curChecks[it.key] ? "checked" : ""} />
            ${escapeHtml(it.label)}
          </label>`
        )
        .join("");

      const directBtns =
        sectionObj && sectionObj.url && sectionObj.url.startsWith("https://business.facebook.com/")
          ? `<div class="mapping-actions">
              <a href="${escapeHtml(sectionObj.url)}" target="_blank" rel="noopener" class="btn btn-sm btn-primary">Open ${escapeHtml(sectionObj.title)} in Meta</a>
            </div>`
          : "";

      card.innerHTML = `
        <div class="card-header">
          <div>
            <h2>${escapeHtml(sectionObj.title)}</h2>
            <span class="mapping-url">${escapeHtml(sectionObj.url)}</span>
          </div>
          <span class="tag tag-info">Manual Browser Step</span>
        </div>
        ${directBtns}
        <ul class="instruction-list">${instrHtml}</ul>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Meta Field</th><th>Exact Value to Enter</th><th>Rule / Expected</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <div class="step-checks">${checksHtml}</div>
      `;
      container.appendChild(card);
    };

    renderMappingCard("step2", mapping.step2_business_portfolio, {
      sectionKey: "step2_portfolio",
      items: [
        { key: "portfolio_selected", label: "Correct Business Portfolio selected" },
        { key: "info_saved_in_meta", label: "Business Portfolio information saved in Meta" },
        { key: "screenshot_taken", label: "Screenshot captured after saving" },
      ],
    });

    renderMappingCard("step3", mapping.step3_whatsapp_account, {
      sectionKey: "step3_whatsapp",
      items: [
        { key: "checked_no_duplicate_account", label: "Verified no duplicate WhatsApp account exists" },
        { key: "reviewed_details_before_submit", label: "Reviewed details (CAPTCHA solved manually if shown)" },
        { key: "account_created_in_meta", label: "WhatsApp Business Account created manually" },
        { key: "screenshot_taken", label: "Screenshot captured after creation" },
      ],
    });

    renderMappingCard("step4", mapping.step4_security_centre, {
      sectionKey: "step4_verification_info",
      items: [
        { key: "inspected_registration_status_options", label: "Inspected Meta registration status options" },
        { key: "business_details_entered", label: "Business details entered consistently" },
        { key: "address_entered_and_verified", label: "Address, city, state, PIN verified" },
        { key: "selected_my_business_isnt_listed_if_needed", label: "Selected 'My business isn't listed' if not found" },
        { key: "phone_verification_completed_manually", label: "SMS/Text OTP verification completed manually" },
      ],
    });

    // Step 5 Document Upload Card
    const step5 = mapping.step5_document_upload;
    const doc = step5.document || {};
    const s5Checks = checklist.step5_document_upload || {};
    const card5 = document.createElement("div");
    card5.className = "card";
    card5.innerHTML = `
      <div class="card-header">
        <div>
          <h2>${escapeHtml(step5.title)}</h2>
          <p class="muted">Original Udyam/MSME certificate PDF upload check</p>
        </div>
        <button id="btn-step5-reverify" class="btn btn-sm btn-secondary" type="button">Re-verify Original PDF Integrity</button>
      </div>
      <ul class="instruction-list">${(step5.instructions || []).map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Document Check</th><th>Value / Status</th></tr></thead>
          <tbody>
            <tr><td>Original Certificate Filename</td><td>${doc.filename ? `<strong>${escapeHtml(doc.filename)}</strong>` : '<span class="tag tag-danger">No PDF uploaded</span>'}</td></tr>
            <tr><td>Readable &amp; Unmodified (SHA-256)</td><td>${doc.readable && doc.hash_verified ? '<span class="tag tag-ok">Verified Readable &amp; Unchanged</span>' : '<span class="tag tag-warn">Upload / Re-verify original PDF</span>'}</td></tr>
            <tr><td>Entered Business Name Matches Original PDF</td><td>${doc.current_name_matches_pdf ? '<span class="tag tag-ok">Exact Match</span>' : '<span class="tag tag-warn">Check / verify manually</span>'}</td></tr>
            <tr><td>Entered Udyam Reg. No. Matches Original PDF</td><td>${doc.current_reg_no_matches_pdf ? '<span class="tag tag-ok">Exact Match</span>' : '<span class="tag tag-warn">Check / verify manually</span>'}</td></tr>
            <tr><td>Meta Document Category Selected</td><td>${doc.entered_document_type ? escapeHtml(doc.entered_document_type) : '<span class="muted">Enter in Step 1B after inspecting Meta options</span>'}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="step-checks">
        <label><input type="checkbox" class="checklist-chk" data-section="step5_document_upload" data-key="original_pdf_readable_checked" ${s5Checks.original_pdf_readable_checked ? "checked" : ""} /> Document is readable &amp; clear</label>
        <label><input type="checkbox" class="checklist-chk" data-section="step5_document_upload" data-key="name_and_regno_match_checked" ${s5Checks.name_and_regno_match_checked ? "checked" : ""} /> Name &amp; registration number match entered fields</label>
        <label><input type="checkbox" class="checklist-chk" data-section="step5_document_upload" data-key="original_unmodified_pdf_selected_in_meta" ${s5Checks.original_unmodified_pdf_selected_in_meta ? "checked" : ""} /> Original unmodified Udyam PDF selected in Meta</label>
      </div>
    `;
    container.appendChild(card5);

    // Bind copy & checklist buttons
    container.querySelectorAll(".btn-copy-map").forEach((btn) => {
      btn.addEventListener("click", () => copyText(btn.dataset.val, btn));
    });
    container.querySelectorAll(".checklist-chk").forEach((chk) => {
      chk.addEventListener("change", () => saveChecklistCheckbox(chk.dataset.section, chk.dataset.key, chk.checked));
    });
    const reverifyBtn = document.getElementById("btn-step5-reverify");
    if (reverifyBtn) reverifyBtn.addEventListener("click", reverifyPdf);
  }

  function renderGateTab() {
    const audit = appData.audit;
    const fg = audit.final_gate;
    const fields = appData.state.fields || {};
    const pdf = appData.state.original_pdf;
    const s6 = (appData.state.checklist && appData.state.checklist.step6_final_gate) || {};

    const pill = document.getElementById("gate-status-pill");
    const msgBox = document.getElementById("gate-message-box");
    if (fg.ready_for_manual_submission) {
      pill.className = "status-badge status-ok";
      pill.textContent = "READY FOR MANUAL META SUBMISSION";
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
      ["Udyam Registration Number", fields.udyam_registration_number?.value || "—", Boolean(fields.udyam_registration_number?.value) && (fields.udyam_registration_number?.value === fields.udyam_registration_number?.extracted_value)],
      ["Business Address, City, State, PIN", [fields.business_address?.value, fields.city_district?.value, fields.state?.value, fields.pin_code?.value].filter(Boolean).join(" · ") || "—", Boolean(fields.business_address?.value && fields.city_district?.value && fields.state?.value && /^[1-9]\d{5}$/.test(fields.pin_code?.value || ""))],
      ["Genuine Business Phone Number", fields.mobile_number?.value || "—", Boolean(fields.mobile_number?.value) && !audit.errors.some((e) => e.field === "mobile_number")],
      ["Genuine HTTPS Business Website", fields.website?.value || "—", Boolean(fields.website?.value && fields.website.value.startsWith("https://")) && !audit.errors.some((e) => e.field === "website")],
      ["Original Udyam Certificate Uploaded & Unchanged", pdf ? `${pdf.filename} (SHA-256 ${pdf.hash_verified ? "verified" : "FAILED"})` : "Not uploaded", Boolean(pdf && pdf.readable && pdf.hash_verified)],
    ];

    document.getElementById("final-summary-body").innerHTML = rows
      .map(
        ([label, val, ok]) => `
        <tr>
          <td><strong>${escapeHtml(label)}</strong></td>
          <td>${escapeHtml(val)}</td>
          <td>${ok ? '<span class="tag tag-ok">Verified</span>' : '<span class="tag tag-danger">Check Required</span>'}</td>
        </tr>`
      )
      .join("");

    const confirmDefs = [
      ["country_india_confirmed", "Country is India"],
      ["business_type_sole_proprietorship_confirmed", "Business type is Sole Proprietorship"],
      ["name_matches_udyam_certificate", "Business name matches Udyam certificate exactly"],
      ["registration_number_accurate", "Registration number is accurate"],
      ["address_matches_certificate", "Business address, city, state, and PIN match certificate"],
      ["phone_number_genuine", "Phone number is genuine"],
      ["website_genuine_https", "Website is genuine HTTPS (if required)"],
      ["original_udyam_uploaded", "Original unmodified Udyam certificate is uploaded in Meta"],
      ["phone_verification_completed", "Phone verification (SMS/OTP) is completed manually"],
    ];

    const stack = document.getElementById("step6-checks");
    stack.innerHTML = confirmDefs
      .map(
        ([key, label]) => `
        <label>
          <input type="checkbox" class="step6-chk" data-key="${key}" ${s6[key] ? "checked" : ""} />
          ${escapeHtml(label)}
        </label>`
      )
      .join("");

    stack.querySelectorAll(".step6-chk").forEach((chk) => {
      chk.addEventListener("change", () => saveChecklistCheckbox("step6_final_gate", chk.dataset.key, chk.checked));
    });

    const readyChk = document.getElementById("chk-ready-submit");
    readyChk.checked = Boolean(s6.ready_for_manual_meta_submit);
    document.getElementById("post-meta-status").value = s6.post_submission_meta_status || "";
    document.getElementById("post-meta-notes").value = s6.post_submission_notes || "";
  }

  // ---------- API Mutations ----------
  async function loadProfile() {
    try {
      const data = await apiJson("/api/profile");
      applyData(data);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function uploadPdfFile(file) {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    const preserve = document.getElementById("preserve-manual-toggle").checked;
    fd.append("preserve_manual_contact", preserve ? "true" : "false");
    try {
      showToast("Reading PDF locally (read-only)...");
      const data = await apiJson("/api/pdf/upload", { method: "POST", body: fd });
      applyData(data);
      showToast(`Extracted details from ${file.name}. Original PDF untouched.`);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function loadLocalPdfPath(path) {
    const preserve = document.getElementById("preserve-manual-toggle").checked;
    try {
      const data = await apiJson("/api/pdf/load-local", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, preserve_manual_contact: preserve }),
      });
      applyData(data);
      showToast("Loaded and extracted PDF (original file untouched).");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function reverifyPdf() {
    try {
      const res = await apiJson("/api/pdf/reverify", { method: "POST" });
      applyData(res.data);
      showToast(res.reverify.reason, res.reverify.verified ? "ok" : "error");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function saveSingleField(fieldKey) {
    const inp = document.getElementById(`input-${fieldKey}`);
    if (!inp) return;
    try {
      const data = await apiJson("/api/profile/field", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field_key: fieldKey, value: inp.value }),
      });
      applyData(data);
      showToast(`Saved ${fieldKey}.`);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function saveAllEdits() {
    const updates = {};
    document.querySelectorAll("#profile-sections input[data-field], #profile-sections textarea[data-field]").forEach((el) => {
      updates[el.dataset.field] = el.value;
    });
    try {
      const res = await apiJson("/api/profile/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      applyData(res.data);
      showToast("All manual edits saved and audited.");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function resetSingleField(fieldKey) {
    try {
      const data = await apiJson(`/api/profile/reset-field/${fieldKey}`, { method: "POST" });
      applyData(data);
      showToast(`Reset ${fieldKey} back to original PDF value.`);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function resetAllToPdf() {
    try {
      const data = await apiJson("/api/profile/reset-all", { method: "POST" });
      applyData(data);
      showToast("Reset all fields to original PDF extraction.");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function syncWhatsapp() {
    try {
      const data = await apiJson("/api/profile/sync-whatsapp", { method: "POST" });
      applyData(data);
      showToast("Synced WhatsApp Account Name & Display Name from exact Business Name.");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function saveChecklistCheckbox(sectionKey, fieldKey, value) {
    try {
      const payload = { [sectionKey]: { [fieldKey]: value } };
      const data = await apiJson("/api/checklist", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      applyData(data);
      showToast("Checklist updated.");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function savePostStatus() {
    try {
      const payload = {
        step6_final_gate: {
          ready_for_manual_meta_submit: document.getElementById("chk-ready-submit").checked,
          post_submission_meta_status: document.getElementById("post-meta-status").value,
          post_submission_notes: document.getElementById("post-meta-notes").value,
        },
      };
      const data = await apiJson("/api/checklist", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      applyData(data);
      showToast("Saved Step 6 checklist and status notes.");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function refreshMarkdownPreview() {
    const box = document.getElementById("markdown-preview");
    try {
      const resp = await fetch("/api/export/markdown");
      const txt = await resp.text();
      box.textContent = txt;
    } catch (err) {
      box.textContent = "Could not load preview: " + err.message;
    }
  }

  // ---------- Event Listeners ----------
  function bindEvents() {
    document.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("pdf-file-input");
    const fileInputTop = document.getElementById("pdf-file-input-top");
    fileInput.addEventListener("change", () => {
      if (fileInput.files && fileInput.files[0]) {
        uploadPdfFile(fileInput.files[0]);
        fileInput.value = "";
      }
    });
    if (fileInputTop) {
      fileInputTop.addEventListener("change", () => {
        if (fileInputTop.files && fileInputTop.files[0]) {
          uploadPdfFile(fileInputTop.files[0]);
          fileInputTop.value = "";
        }
      });
    }

    ["dragenter", "dragover"].forEach((ev) => {
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach((ev) => {
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
      });
    });
    dropzone.addEventListener("drop", (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files[0]) uploadPdfFile(files[0]);
    });

    document.getElementById("local-path-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const p = document.getElementById("local-pdf-path").value.trim();
      if (p) loadLocalPdfPath(p);
    });

    document.getElementById("btn-reverify-pdf").addEventListener("click", reverifyPdf);
    document.getElementById("btn-toggle-rawtext").addEventListener("click", () => {
      const box = document.getElementById("raw-text-box");
      const btn = document.getElementById("btn-toggle-rawtext");
      const hidden = box.classList.toggle("hidden");
      btn.textContent = hidden ? "Show Raw Extracted PDF Text" : "Hide Raw Extracted PDF Text";
    });

    document.getElementById("btn-save-all").addEventListener("click", saveAllEdits);
    document.getElementById("btn-reset-all").addEventListener("click", resetAllToPdf);
    document.getElementById("btn-sync-whatsapp").addEventListener("click", syncWhatsapp);

    document.getElementById("custom-field-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const labelEl = document.getElementById("custom-field-label");
      const valEl = document.getElementById("custom-field-value");
      try {
        const res = await apiJson("/api/profile/custom-field", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label: labelEl.value, value: valEl.value }),
        });
        labelEl.value = "";
        valEl.value = "";
        applyData(res.data);
        showToast("Added custom field.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.getElementById("btn-start-blank").addEventListener("click", async () => {
      try {
        const data = await apiJson("/api/profile/start-blank", { method: "POST" });
        applyData(data);
        switchTab("extract");
        showToast("Started blank manual profile.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.getElementById("btn-load-demo").addEventListener("click", async () => {
      try {
        const data = await apiJson("/api/profile/load-demo", { method: "POST" });
        applyData(data);
        switchTab("extract");
        showToast("Loaded fictional demo preview (do not submit to Meta).");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.getElementById("btn-clear-demo").addEventListener("click", async () => {
      try {
        const data = await apiJson("/api/profile/start-blank", { method: "POST" });
        applyData(data);
        showToast("Cleared demo data. Ready for your real Udyam PDF or manual entry.");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.getElementById("btn-refresh-audit").addEventListener("click", loadProfile);
    document.getElementById("chk-ready-submit").addEventListener("change", (e) => {
      saveChecklistCheckbox("step6_final_gate", "ready_for_manual_meta_submit", e.target.checked);
    });
    document.getElementById("btn-save-post-status").addEventListener("click", savePostStatus);
    document.getElementById("btn-refresh-md").addEventListener("click", refreshMarkdownPreview);
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    loadProfile().then(() => refreshMarkdownPreview());
  });
})();
