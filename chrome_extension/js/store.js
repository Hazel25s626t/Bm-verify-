/**
 * Local-only Profile Store for the Chrome Extension.
 * Persists state in chrome.storage.local (or localStorage fallback when opened
 * in a standard browser tab for preview). Original PDF bytes are also stored
 * locally in IndexedDB (never uploaded anywhere) so SHA-256 integrity can be
 * re-verified at any time.
 */

import { FIELD_DEF_BY_KEY, FIELD_DEFINITIONS } from "./models.js";
import { formatIndiaPhoneIntl } from "./india_geo.js";
import { computeSha256, extractUdyamFromPdfFile, extractUdyamFromPastedText } from "./extractor.js";

const STORAGE_KEY = "bm_verify_extension_state_v1";
const PDF_B64_KEY = "bm_verify_original_pdf_b64";
const IDB_NAME = "bm_verify_local_pdfs";
const IDB_STORE = "original_pdf_blobs";

export const DEMO_MARKER = "DEMO SAMPLE DATA (FICTIONAL - DO NOT SUBMIT TO META)";

function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function defaultChecklistState() {
  return {
    step2_portfolio: {
      portfolio_selected: false,
      info_saved_in_meta: false,
      screenshot_taken: false,
      notes: "",
    },
    step3_whatsapp: {
      checked_no_duplicate_account: false,
      reviewed_details_before_submit: false,
      account_created_in_meta: false,
      screenshot_taken: false,
      notes: "",
    },
    step4_verification_info: {
      inspected_registration_status_options: false,
      business_details_entered: false,
      address_entered_and_verified: false,
      selected_my_business_isnt_listed_if_needed: false,
      phone_verification_completed_manually: false,
      notes: "",
    },
    step5_document_upload: {
      original_pdf_readable_checked: false,
      name_and_regno_match_checked: false,
      original_unmodified_pdf_selected_in_meta: false,
      notes: "",
    },
    step6_final_gate: {
      country_india_confirmed: false,
      business_type_sole_proprietorship_confirmed: false,
      name_matches_udyam_certificate: false,
      registration_number_accurate: false,
      address_matches_certificate: false,
      phone_number_genuine: false,
      website_genuine_https: false,
      original_udyam_uploaded: false,
      phone_verification_completed: false,
      ready_for_manual_meta_submit: false,
      post_submission_meta_status: "",
      post_submission_notes: "",
    },
  };
}

export function buildBlankFields() {
  const fields = {};
  for (const defn of FIELD_DEFINITIONS) {
    const hasDefault = Boolean(defn.default_value);
    fields[defn.key] = {
      key: defn.key,
      label: defn.label,
      section: defn.section,
      required_for_meta: defn.required_for_meta,
      extracted_from_pdf: defn.extracted_from_pdf,
      description: defn.description,
      value: defn.default_value,
      extracted_value: "",
      source: hasDefault ? "fixed_rule" : "missing",
      updated_at: null,
    };
  }
  return fields;
}

export const PERMANENT_DEFAULTS_VERSION = 3;

export function defaultPilotConfig() {
  return {
    country: "India",
    business_type: "Sole Proprietorship",
    auto_advance_steps: true,
    auto_navigate_stage2: true,
    // User workflow: after Stage 1 Business Info, create the WhatsApp Business
    // account first (business name = account/display name, Professional
    // Services, Display name only; code/CAPTCHA stays manual), then BM Verify.
    create_whatsapp_before_verify: true,
    overwrite_mismatched_values: true,
    // Dashboard Step 2 choice (screenshot 01-33-54): default "Registered" so the
    // form matches the uploaded Udyam/MSME certificate (verification-approval
    // friendly — helps the WhatsApp 2,000 messaging limit). Switchable anytime
    // in the dashboard; "Not yet registered" restores the previous path.
    registration_status_choice: "Registered",
    verification_method_choice: "Text message (SMS)",
    expected_portfolio_name: "",
    permanent_defaults_version: PERMANENT_DEFAULTS_VERSION,
  };
}

/**
 * Merge a stored pilot_config with current defaults. Profiles saved before
 * v3.2.24 (permanent_defaults_version < 3, defaulted to "Not yet registered")
 * are migrated once to "Registered" so the BM-verification form matches the
 * uploaded Udyam certificate. An explicit choice passed in the same save
 * (opts.explicitRegistrationChoice — e.g. the dashboard select) is respected.
 */
export function normalizePilotConfig(rawPilot, opts = {}) {
  const merged = { ...defaultPilotConfig(), ...(rawPilot || {}) };
  // Version must be read from the STORED config, not the merged defaults
  // (defaults already carry the current version, which would skip migration).
  const ver = Number((rawPilot && rawPilot.permanent_defaults_version) || 0);
  if (ver < PERMANENT_DEFAULTS_VERSION && !opts.explicitRegistrationChoice) {
    merged.registration_status_choice = "Registered";
  }
  merged.permanent_defaults_version = PERMANENT_DEFAULTS_VERSION;
  return merged;
}

export function buildInitialState() {
  const ts = nowIso();
  return {
    schema_version: 1,
    mode: "blank",
    is_demo: false,
    created_at: ts,
    updated_at: ts,
    original_pdf: null,
    original_extracted: {},
    extraction_notes: [],
    raw_text_preview: "",
    fields: buildBlankFields(),
    custom_fields: [],
    checklist: defaultChecklistState(),
    pilot_config: defaultPilotConfig(),
    workflow_progress: {
      stage1_business_info_saved: false,
      stage1_saved_at: null,
      stage2_started_at: null,
    },
  };
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOriginalPdfBlob(blob) {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(blob, "original_pdf");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getOriginalPdfBlob() {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get("original_pdf");
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function loadState() {
  let raw = null;
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    raw = await new Promise((resolve) => {
      chrome.storage.local.get([STORAGE_KEY], (res) => resolve(res[STORAGE_KEY] || null));
    });
  } else if (typeof localStorage !== "undefined") {
    try {
      raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    } catch (_err) {
      raw = null;
    }
  }

  if (raw && typeof raw === "object" && raw.schema_version === 1) {
    const base = buildBlankFields();
    const saved = raw.fields || {};
    for (const k of Object.keys(base)) {
      if (saved[k] && typeof saved[k] === "object") {
        base[k] = { ...base[k], ...saved[k] };
      }
    }
    return {
      ...buildInitialState(),
      ...raw,
      fields: base,
      custom_fields: Array.isArray(raw.custom_fields) ? raw.custom_fields : [],
      checklist: { ...defaultChecklistState(), ...(raw.checklist || {}) },
      pilot_config: normalizePilotConfig(raw.pilot_config),
      workflow_progress: {
        stage1_business_info_saved: false,
        stage1_saved_at: null,
        stage2_started_at: null,
        ...(raw.workflow_progress || {}),
      },
    };
  }

  const init = buildInitialState();
  await saveState(init);
  return init;
}

export async function saveState(state) {
  state.updated_at = nowIso();
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    await new Promise((resolve) => {
      chrome.storage.local.set({ [STORAGE_KEY]: state }, () => resolve());
    });
  } else if (typeof localStorage !== "undefined") {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
}

export async function ingestPdfFile(state, fileOrExtracted, opts = {}) {
  const preserveManualContact = opts.preserveManualContact !== false;
  const isFileLike = Boolean(fileOrExtracted && typeof fileOrExtracted.arrayBuffer === "function");
  const parsed = isFileLike ? await extractUdyamFromPdfFile(fileOrExtracted) : fileOrExtracted;
  const now = nowIso();

  const prevFields = state.fields || {};
  const prevWebsite = preserveManualContact ? (prevFields.website?.value || "") : "";
  const prevWebsiteSrc = prevFields.website?.source || "missing";
  const prevRegStatus = prevFields.meta_registration_status?.value || "";
  const prevDocType = prevFields.meta_document_type?.value || "";
  const prevPortfolioName = prevFields.business_portfolio_name?.value || "";
  const prevCustom = preserveManualContact ? [...(state.custom_fields || [])] : [];
  const prevChecklist = preserveManualContact ? { ...defaultChecklistState(), ...(state.checklist || {}) } : defaultChecklistState();

  const newFields = buildBlankFields();
  const extractedClean = {};
  const rawExtFields = parsed.extracted_fields || parsed.fields || {};
  for (const [k, v] of Object.entries(rawExtFields)) {
    const valStr = typeof v === "object" && v !== null ? String(v.value || v.extracted_value || "") : String(v || "");
    extractedClean[k] = valStr.trim();
  }

  for (const defn of FIELD_DEFINITIONS) {
    const key = defn.key;
    if (defn.extracted_from_pdf) {
      const extVal = extractedClean[key] || "";
      newFields[key].extracted_value = extVal;
      if (extVal) {
        newFields[key].value = extVal;
        newFields[key].source = "pdf";
        newFields[key].updated_at = now;
      } else {
        newFields[key].value = "";
        newFields[key].source = "missing";
      }
    } else if (key === "country" || key === "business_type" || key === "whatsapp_category") {
      newFields[key].value = defn.default_value;
      newFields[key].source = "fixed_rule";
    } else if (key === "whatsapp_account_name" || key === "whatsapp_display_name") {
      const extBiz = extractedClean.business_name || "";
      if (extBiz) {
        newFields[key].value = extBiz;
        newFields[key].source = "derived";
        newFields[key].updated_at = now;
      } else {
        newFields[key].value = "";
        newFields[key].source = "missing";
      }
    }
  }

  if (prevWebsite && !extractedClean.website) {
    newFields.website.value = prevWebsite;
    newFields.website.source = prevWebsiteSrc !== "missing" ? prevWebsiteSrc : "manual_added";
  }
  for (const [k, v] of [
    ["meta_registration_status", prevRegStatus],
    ["meta_document_type", prevDocType],
    ["business_portfolio_name", prevPortfolioName],
  ]) {
    if (v) {
      newFields[k].value = v;
      newFields[k].source = "manual_added";
    }
  }

  // Keep untouched original PDF blob locally in IndexedDB AND base64 in chrome.storage.local
  let b64 = opts.base64 || "";
  try {
    if (isFileLike) {
      const pdfBuf = await fileOrExtracted.arrayBuffer();
      await saveOriginalPdfBlob(new Blob([pdfBuf], { type: "application/pdf" }));
      const bytes = new Uint8Array(pdfBuf);
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      b64 = btoa(bin);
    } else if (opts.blob) {
      await saveOriginalPdfBlob(opts.blob);
    }
    if (b64 && typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      await new Promise((resolve) => {
        chrome.storage.local.set({ [PDF_B64_KEY]: b64 }, () => resolve());
      });
    }
  } catch (_err) {}

  const baseMeta = (parsed && parsed.metadata) || (parsed && parsed.original_pdf) || {};
  const mergedPdfMeta = {
    filename: opts.filename || baseMeta.filename || "udyam_certificate.pdf",
    size_bytes: opts.size_bytes || baseMeta.size_bytes || 0,
    sha256: opts.sha256 || baseMeta.sha256 || "",
    pages: opts.pages || baseMeta.page_count || baseMeta.pages || 1,
    page_count: opts.pages || baseMeta.page_count || baseMeta.pages || 1,
    readable: true,
    hash_verified: Boolean(opts.sha256 || baseMeta.sha256),
    uploaded_at: now,
    last_verified_at: now,
    is_scanned_or_image_only: Boolean(baseMeta.is_scanned_or_image_only),
    doc_format: baseMeta.doc_format || "",
    engine_used: baseMeta.engine_used || "",
    extracted_count: Object.values(extractedClean).filter((v) => Boolean(v)).length,
  };

  const next = {
    ...state,
    mode: "pdf",
    is_demo: false,
    original_pdf: mergedPdfMeta,
    original_extracted: extractedClean,
    extraction_notes: parsed.notes || (parsed.metadata && parsed.metadata.extraction_notes) || parsed.extraction_notes || [],
    raw_text_preview: parsed.raw_text || parsed.raw_text_preview || "",
    fields: newFields,
    custom_fields: prevCustom,
    checklist: prevChecklist,
    pilot_config: { ...defaultPilotConfig(), ...(state.pilot_config || {}) },
    workflow_progress: {
      stage1_business_info_saved: false,
      stage1_saved_at: null,
      stage2_started_at: null,
    },
  };
  await saveState(next);
  return next;
}

export async function reverifyStoredPdf(state) {
  const pdfMeta = state.original_pdf;
  if (!pdfMeta || !pdfMeta.sha256) {
    return {
      verified: false,
      hash_matches: false,
      readable: false,
      details_match: {},
      reason: "No original Udyam certificate PDF has been uploaded yet.",
    };
  }
  const blob = await getOriginalPdfBlob();
  if (!blob) {
    return {
      verified: false,
      hash_matches: false,
      readable: false,
      details_match: {},
      reason: "Stored original PDF blob not found locally. Please re-upload your unmodified original PDF.",
    };
  }

  try {
    const file = new File([blob], pdfMeta.filename || "certificate.pdf", { type: "application/pdf" });
    const fresh = await extractUdyamFromPdfFile(file);
    const hashMatches = fresh.metadata.sha256 === pdfMeta.sha256;
    const fields = state.fields || {};
    const detailsMatch = {};
    const origBiz = (fresh.extracted_fields.business_name || "").trim();
    const origReg = (fresh.extracted_fields.udyam_registration_number || "").trim();
    if (origBiz) detailsMatch.business_name = (fields.business_name?.value || "").trim() === origBiz;
    if (origReg) detailsMatch.udyam_registration_number = (fields.udyam_registration_number?.value || "").trim().toUpperCase() === origReg.toUpperCase();

    const allMatch = Object.values(detailsMatch).every(Boolean);
    const verified = hashMatches && fresh.metadata.readable && allMatch;
    let reason = "Original PDF is readable, unmodified (SHA-256 verified), and matches entered key fields.";
    if (!hashMatches) reason = "Original PDF SHA-256 hash changed since upload. Do not modify the certificate.";
    else if (!allMatch) reason = "Entered Business Name or Udyam Registration Number does not match the original PDF.";

    pdfMeta.hash_verified = hashMatches;
    pdfMeta.readable = fresh.metadata.readable;
    pdfMeta.last_verified_at = nowIso();
    await saveState(state);

    return {
      verified,
      hash_matches: hashMatches,
      readable: fresh.metadata.readable,
      details_match: detailsMatch,
      sha256: fresh.metadata.sha256,
      verified_at: pdfMeta.last_verified_at,
      reason,
    };
  } catch (err) {
    return {
      verified: false,
      hash_matches: false,
      readable: false,
      details_match: {},
      reason: `Could not re-read stored PDF: ${err.message}`,
    };
  }
}

export function updateFieldInState(state, fieldKey, value) {
  if (!state.fields || !state.fields[fieldKey]) throw new Error(`Unknown field: ${fieldKey}`);
  const cleaned = String(value ?? "").trim();
  const field = state.fields[fieldKey];
  const defn = FIELD_DEF_BY_KEY[fieldKey];
  const prevExt = (field.extracted_value || "").trim();
  const defaultVal = (defn.default_value || "").trim();

  field.value = cleaned;
  field.updated_at = nowIso();

  if (!cleaned) {
    field.source = "missing";
  } else if (prevExt) {
    field.source = cleaned === prevExt ? "pdf" : "edited";
  } else if (defn.extracted_from_pdf) {
    field.source = "manual_added";
  } else if (defaultVal && cleaned === defaultVal) {
    field.source = "fixed_rule";
  } else if ((fieldKey === "whatsapp_account_name" || fieldKey === "whatsapp_display_name") && cleaned === (state.fields.business_name?.value || "").trim() && cleaned) {
    field.source = "derived";
  } else {
    field.source = "manual_added";
  }

  if (state.mode === "blank" && cleaned) state.mode = "manual";
  return state;
}

export function resetFieldToPdf(state, fieldKey) {
  const field = state.fields[fieldKey];
  const defn = FIELD_DEF_BY_KEY[fieldKey];
  const prevExt = (field.extracted_value || "").trim();
  if (defn.extracted_from_pdf) {
    field.value = prevExt;
    field.source = prevExt ? "pdf" : "missing";
  } else {
    field.value = defn.default_value;
    field.source = defn.default_value ? "fixed_rule" : "missing";
  }
  field.updated_at = nowIso();
  return state;
}

export function resetAllToPdf(state) {
  for (const defn of FIELD_DEFINITIONS) {
    resetFieldToPdf(state, defn.key);
  }
  return state;
}

export function syncWhatsappFromBusinessName(state) {
  const biz = (state.fields.business_name?.value || "").trim();
  if (!biz) throw new Error("Business name is empty. Extract from PDF or enter Business Name first.");
  const ts = nowIso();
  for (const key of ["whatsapp_account_name", "whatsapp_display_name"]) {
    state.fields[key].value = biz;
    state.fields[key].source = "derived";
    state.fields[key].updated_at = ts;
  }
  return state;
}

export function addCustomFieldToState(state, label, value) {
  const cleanLabel = String(label || "").trim();
  const cleanVal = String(value || "").trim();
  if (!cleanLabel || !cleanVal) throw new Error("Both custom field label and value are required.");
  const ts = nowIso();
  const id = `cf_${Math.random().toString(16).slice(2, 10)}`;
  const item = { id, label: cleanLabel, value: cleanVal, source: "manual_added", created_at: ts, updated_at: ts };
  state.custom_fields.push(item);
  if (state.mode === "blank") state.mode = "manual";
  return item;
}

export function updateCustomFieldInState(state, id, label, value) {
  const item = (state.custom_fields || []).find((c) => c.id === id);
  if (!item) throw new Error("Custom field not found.");
  const cl = String(label ?? "").trim();
  const cv = String(value ?? "").trim();
  if (!cl || !cv) throw new Error("Label and value cannot be empty.");
  item.label = cl;
  item.value = cv;
  item.updated_at = nowIso();
  return item;
}

export function deleteCustomFieldFromState(state, id) {
  state.custom_fields = (state.custom_fields || []).filter((c) => c.id !== id);
}

export function updateChecklistInState(state, partial) {
  for (const sec of ["step2_portfolio", "step3_whatsapp", "step4_verification_info", "step5_document_upload", "step6_final_gate"]) {
    const inc = partial && partial[sec];
    if (inc && typeof inc === "object") {
      for (const [k, v] of Object.entries(inc)) {
        if (k in state.checklist[sec]) {
          state.checklist[sec][k] = typeof state.checklist[sec][k] === "boolean" ? Boolean(v) : String(v ?? "");
        }
      }
    }
  }
  return state;
}

export async function clearStoredOriginalPdfBase64() {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    await new Promise((resolve) => {
      chrome.storage.local.remove([PDF_B64_KEY], () => resolve());
    });
  }
}

export async function startBlankState() {
  const blank = buildInitialState();
  blank.mode = "manual";
  await clearStoredOriginalPdfBase64();
  await saveState(blank);
  return blank;
}

export async function loadDemoState() {
  const blank = buildInitialState();
  blank.mode = "demo";
  blank.is_demo = true;
  await clearStoredOriginalPdfBase64();
  const demoVals = {
    business_name: "SAMPLE ENTERPRISES (DEMO ONLY)",
    udyam_registration_number: "UDYAM-XX-00-0000000",
    proprietor_name: "SAMPLE PROPRIETOR (DEMO)",
    business_activity: "Services (Demo Example)",
    business_address: "Sample Address Line (DEMO), Sample City, Bihar - 800001",
    address_line: "Sample Address Line (DEMO)",
    city_district: "Sample City",
    state: "Bihar",
    pin_code: "800001",
    mobile_number: "",
    website: "",
    country: "India",
    business_type: "Sole Proprietorship",
    whatsapp_account_name: "SAMPLE ENTERPRISES (DEMO ONLY)",
    whatsapp_display_name: "SAMPLE ENTERPRISES (DEMO ONLY)",
    whatsapp_category: "Professional Services",
    enterprise_type: "MICRO",
    constitution: "Proprietary (Demo)",
    major_activity: "SERVICES",
  };
  const ts = nowIso();
  for (const [k, val] of Object.entries(demoVals)) {
    if (blank.fields[k]) {
      blank.fields[k].value = val;
      blank.fields[k].extracted_value = FIELD_DEF_BY_KEY[k].extracted_from_pdf ? val : "";
      blank.fields[k].source =
        k === "country" || k === "business_type" || k === "whatsapp_category"
          ? "fixed_rule"
          : k === "whatsapp_account_name" || k === "whatsapp_display_name"
          ? "derived"
          : val
          ? "pdf"
          : "missing";
      blank.fields[k].updated_at = ts;
    }
  }
  blank.original_extracted = Object.fromEntries(
    Object.entries(blank.fields).filter(([, v]) => v.extracted_value).map(([k, v]) => [k, v.extracted_value])
  );
  blank.extraction_notes = [
    DEMO_MARKER,
    "This is fictional preview data to demonstrate extraction and manual editing. Upload your real original Udyam/MSME certificate PDF before using for Meta verification.",
  ];
  blank.raw_text_preview =
    "GOVERNMENT OF INDIA (FICTIONAL DEMO PREVIEW)\nUDYAM REGISTRATION CERTIFICATE - DEMO SAMPLE ONLY\nUDYAM REGISTRATION NUMBER: UDYAM-XX-00-0000000\nNAME OF ENTERPRISE: SAMPLE ENTERPRISES (DEMO ONLY)\nNAME OF PROPRIETOR: SAMPLE PROPRIETOR (DEMO)\nOFFICIAL ADDRESS OF ENTERPRISE: Sample Address Line (DEMO), Sample City, Bihar - 800001\nMAJOR ACTIVITY: SERVICES";
  await saveState(blank);
  return blank;
}

export function toProfileDict(state) {
  const st = state || buildInitialState();
  const out = {
    is_demo: Boolean(st.is_demo || st.mode === "demo"),
    mode: st.mode || "blank",
    pilot_config: normalizePilotConfig(st.pilot_config),
    workflow_progress: {
      stage1_business_info_saved: false,
      stage1_saved_at: null,
      stage2_started_at: null,
      ...(st.workflow_progress || {}),
    },
    original_pdf: st.original_pdf || null,
    original_pdf_filename: (st.original_pdf && st.original_pdf.filename) || "",
    original_pdf_sha256: (st.original_pdf && st.original_pdf.sha256) || "",
    original_extracted: st.original_extracted || {},
    custom_fields: st.custom_fields || [],
    checklist: st.checklist || defaultChecklistState(),
  };
  for (const defn of FIELD_DEFINITIONS) {
    const key = defn.key;
    out[key] = String(st.fields?.[key]?.value ?? "").trim();
  }
  out.phone_intl = formatIndiaPhoneIntl(out.mobile_number);
  return out;
}

export async function savePilotConfig(state, partial) {
  state.pilot_config = normalizePilotConfig(
    { ...(state.pilot_config || {}), ...(partial || {}) },
    { explicitRegistrationChoice: Boolean(partial && partial.registration_status_choice !== undefined) }
  );
  if (partial && partial.expected_portfolio_name !== undefined && state.fields && state.fields.business_portfolio_name) {
    state.fields.business_portfolio_name.value = String(partial.expected_portfolio_name || "").trim();
    if (state.fields.business_portfolio_name.value) state.fields.business_portfolio_name.source = "manual_added";
  }
  await saveState(state);
  return state;
}

export async function updateFieldValue(state, fieldKey, value) {
  updateFieldInState(state, fieldKey, value);
  await saveState(state);
  return state;
}

export async function resetAllFieldsToExtracted(state) {
  resetAllToPdf(state);
  await saveState(state);
  return state;
}

export function buildFormattedCopyPack(state) {
  const p = toProfileDict(state);
  return [
    "=== BM VERIFY UDYAM PROFILE (GENUINE DETAILS) ===",
    `Legal Business Name: ${p.business_name}`,
    `Udyam Registration / Tax ID: ${p.udyam_registration_number}`,
    `Business Type: ${p.pilot_config.business_type || "Sole Proprietorship"}`,
    `Country: ${p.pilot_config.country || "India"}`,
    `Registration Status: ${p.pilot_config.registration_status_choice || "Registered"}`,
    `Street Address: ${p.address_line || p.business_address}`,
    `Full Registered Address: ${p.business_address}`,
    `City / District: ${p.city_district}`,
    `State: ${p.state}`,
    `PIN Code: ${p.pin_code}`,
    `Phone (+91): ${p.phone_intl || p.mobile_number}`,
    `Website (HTTPS): ${p.website || "(none provided)"}`,
    `Official Email (PDF): ${p.official_email || "(none)"}`,
    `Original Unmodified PDF: ${p.original_pdf_filename || "(not uploaded)"}`,
  ].join("\n");
}

export { computeSha256 };
