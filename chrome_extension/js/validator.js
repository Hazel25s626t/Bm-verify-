/**
 * Consistency & Pre-Submission Audit Engine (Client-Side Chrome Extension).
 * Enforces strict authenticity, PDF matching, HTTPS website checks, and Step 6 gate.
 */

import { normalizeStateLookup } from "./india_geo.js";
import { FIELD_DEF_BY_KEY } from "./models.js";

const UDYAM_STRICT_RE = /^UDYAM-([A-Z]{2})-(\d{2})-(\d{7})$/i;
const PIN_CODE_RE = /^[1-9]\d{5}$/;
const INDIAN_MOBILE_RE = /^(?:\+?91)?([6-9]\d{9})$/;

const PLACEHOLDER_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "yourwebsite.com",
  "yourdomain.com",
  "yourbusiness.com",
  "mysite.com",
  "website.com",
  "domain.com",
  "placeholder.com",
  "localhost",
  "127.0.0.1",
  "yopmail.com",
  "mailinator.com",
  "tempmail.com",
  "guerrillamail.com",
  "10minutemail.com",
]);

const DISPOSABLE_EMAIL_DOMAINS = new Set(["yopmail.com", "mailinator.com", "tempmail.com", "guerrillamail.com", "sharklasers.com", "10minutemail.com"]);

const PLACEHOLDER_STRINGS = new Set([
  "todo",
  "tbd",
  "n/a",
  "na",
  "none",
  "dummy",
  "fake",
  "placeholder",
  "your business",
  "your business name",
  "your name",
  "abc company",
  "test business",
  "sample",
  "demo",
  "lorem ipsum",
]);

const PLACEHOLDER_PHONES = new Set(["1234567890", "9876543210", "0123456789", "0000000000", "9999999999", "8888888888", "7777777777", "6666666666"]);
const PLACEHOLDER_PINS = new Set(["000000", "111111", "123456", "999999", "654321"]);

function isPlaceholderText(val) {
  const low = String(val || "").trim().toLowerCase();
  if (!low) return false;
  if (PLACEHOLDER_STRINGS.has(low)) return true;
  return /demo only|fictional|sample enterprises|sample proprietor|do not submit/.test(low);
}

function checkHttpsWebsite(rawUrl) {
  const cleaned = String(rawUrl || "").trim();
  if (!cleaned) {
    return [false, "Business website is missing. Provide your genuine live https:// business website (never use a fake or webmail domain)."];
  }
  if (/\s/.test(cleaned)) return [false, "Website URL should not contain spaces."];
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch (_err) {
    return [false, "Website URL must start with https:// (e.g., https://yourrealbusiness.in)."];
  }
  if (parsed.protocol.toLowerCase() !== "https:") {
    return [false, "Meta requires a secure HTTPS website (https://). Please use your genuine https:// URL."];
  }
  const host = (parsed.hostname || "").toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!host || !host.includes(".") || PLACEHOLDER_DOMAINS.has(host)) {
    return [false, `'${cleaned}' is not a valid genuine business website (placeholder, local, or disposable webmail domains like yopmail.com are rejected).`];
  }
  return [true, ""];
}

function checkIndianMobile(rawPhone) {
  const cleaned = String(rawPhone || "").trim();
  if (!cleaned) return [false, "Business phone / mobile number is missing. Enter your genuine Indian business number."];
  const compact = cleaned.replace(/[\s\-()]+/g, "");
  const m = compact.match(INDIAN_MOBILE_RE);
  if (!m) {
    if (/^0[1-9]\d{9}$/.test(compact) && !PLACEHOLDER_PHONES.has(compact)) {
      return [true, "Valid Indian STD phone format."];
    }
    return [false, "Phone number must be a valid 10-digit Indian mobile number (starting 6–9, optional +91) or STD landline."];
  }
  const digits = m[1];
  if (PLACEHOLDER_PHONES.has(digits) || new Set(digits).size === 1) {
    return [false, "Phone number appears to be a placeholder/dummy number. Enter your genuine business phone number."];
  }
  return [true, ""];
}

export function validateProfile(state, pdfReverify = null) {
  const fields = state.fields || {};
  const isDemo = Boolean(state.is_demo);
  const origExtracted = state.original_extracted || {};
  const originalPdf = state.original_pdf;

  const errors = [];
  const warnings = [];
  const passed = [];

  const addErr = (code, field, message) => errors.push({ code, field, message });
  const addWarn = (code, field, message) => warnings.push({ code, field, message });
  const addOk = (code, field, message) => passed.push({ code, field, message });

  if (isDemo) {
    addErr(
      "demo_data_active",
      "profile",
      "Currently showing FICTIONAL DEMO DATA. Do not submit demo data to Meta. Upload your genuine original Udyam/MSME certificate PDF or clear demo mode."
    );
  }

  const val = (k) => String(fields[k]?.value ?? "").trim();

  // 1. Original PDF
  if (!originalPdf) {
    addErr("missing_original_pdf", "original_pdf", "Original MSME/Udyam certificate PDF has not been uploaded.");
  } else {
    if (originalPdf.is_scanned_or_image_only) {
      addWarn("scanned_pdf", "original_pdf", "Uploaded PDF appears scanned/image-only. Verify every field manually against the visible certificate.");
    }
    if (!originalPdf.readable) {
      addErr("unreadable_pdf", "original_pdf", "Uploaded certificate PDF could not be verified as readable.");
    } else if (pdfReverify) {
      if (!pdfReverify.hash_matches) addErr("pdf_modified", "original_pdf", "Original PDF SHA-256 hash no longer matches the uploaded original.");
      else if (!pdfReverify.verified) addWarn("pdf_reverify_warning", "original_pdf", pdfReverify.reason || "PDF verification needs attention.");
      else addOk("original_pdf_verified", "original_pdf", "Original Udyam PDF is readable, unmodified (SHA-256 verified), and consistent.");
    } else if (originalPdf.hash_verified) {
      addOk("original_pdf_present", "original_pdf", `Original PDF uploaded (${originalPdf.filename}) and SHA-256 recorded.`);
    } else {
      addErr("pdf_hash_unverified", "original_pdf", "Original PDF integrity hash has not been verified.");
    }
  }

  // 2. Fixed selections
  const country = val("country");
  if (country.toLowerCase() !== "india") addErr("country_not_india", "country", `Country is '${country || "empty"}'. Fixed selection requires 'India'.`);
  else addOk("country_india", "country", "Country is set to India.");

  const businessType = val("business_type");
  if (!["sole proprietorship", "sole proprietor", "sole proprietary", "proprietorship", "proprietary"].includes(businessType.toLowerCase())) {
    addErr("business_type_invalid", "business_type", `Business type is '${businessType || "empty"}'. Fixed selection requires 'Sole Proprietorship'.`);
  } else {
    addOk("business_type_sole_proprietorship", "business_type", "Business type is set to Sole Proprietorship.");
  }

  // Warn if business name says LTD/LLP/PVT while business_type is Sole Proprietorship
  const bizName = val("business_name");
  if (bizName && /\b(ltd|limited|pvt|private limited|llp)\b/i.test(bizName) && businessType.toLowerCase().includes("proprietor")) {
    addWarn(
      "name_vs_type_check",
      "business_name",
      `Business name '${bizName}' contains 'LTD/Limited/PVT', which usually indicates a registered company rather than a Sole Proprietorship. Verify exact constitution on your certificate!`
    );
  }

  const constitution = val("constitution");
  if (constitution && /private limited|pvt|llp|limited liability|partnership firm/i.test(constitution) && !/proprietor|proprietary/i.test(constitution)) {
    addWarn("constitution_mismatch", "constitution", `Certificate constitution reads '${constitution}', which may differ from 'Sole Proprietorship'. Verify accurate option in Meta.`);
  }

  // 3. Business name & Udyam number
  if (!bizName) addErr("missing_business_name", "business_name", "Business Name is missing. Enter exact name printed on your Udyam certificate.");
  else if (isPlaceholderText(bizName)) addErr("placeholder_business_name", "business_name", "Business Name contains placeholder/demo text.");
  else addOk("business_name_present", "business_name", `Business Name present: ${bizName}`);

  const udyamNo = val("udyam_registration_number");
  if (!udyamNo) addErr("missing_udyam_number", "udyam_registration_number", "Udyam Registration Number is missing.");
  else if (udyamNo.toUpperCase() === "UDYAM-XX-00-0000000") addErr("placeholder_udyam_number", "udyam_registration_number", "UDYAM-XX-00-0000000 is a sample placeholder, not genuine.");
  else if (!UDYAM_STRICT_RE.test(udyamNo)) addWarn("udyam_format_nonstandard", "udyam_registration_number", `Udyam Number '${udyamNo}' does not match standard UDYAM-XX-00-0000000 format. Verify against certificate.`);
  else addOk("udyam_number_valid", "udyam_registration_number", `Udyam Registration Number format valid: ${udyamNo}`);

  // 4. Address components
  const bizAddr = val("business_address");
  const city = val("city_district");
  const stateVal = val("state");
  const pin = val("pin_code");

  if (!bizAddr) addErr("missing_address", "business_address", "Full official business address is missing.");
  else if (isPlaceholderText(bizAddr)) addErr("placeholder_address", "business_address", "Business address contains placeholder/demo text.");
  else addOk("business_address_present", "business_address", "Official business address is present.");

  if (!city) addErr("missing_city", "city_district", "City / District is missing.");
  else if (isPlaceholderText(city)) addErr("placeholder_city", "city_district", "City / District appears to be a placeholder value.");
  else addOk("city_present", "city_district", `City / District present: ${city}`);

  if (!stateVal) {
    addErr("missing_state", "state", "State is missing.");
  } else if (stateVal.toLowerCase() === "india") {
    addErr("invalid_state_india", "state", "State cannot be 'INDIA' — enter the actual Indian State or Union Territory (e.g. Bihar, Uttar Pradesh, Delhi) matching your certificate.");
  } else {
    const canonical = normalizeStateLookup(stateVal);
    if (canonical) addOk("state_valid", "state", `State recognized: ${stateVal} (official: ${canonical}).`);
    else addWarn("state_unrecognized", "state", `State '${stateVal}' does not match a standard Indian State/UT name. Verify against your certificate.`);
  }

  if (!pin) addErr("missing_pin", "pin_code", "6-digit Indian PIN code is missing.");
  else if (!PIN_CODE_RE.test(pin)) addErr("invalid_pin", "pin_code", `PIN code '${pin}' must be a valid 6-digit Indian PIN code (first digit 1–9).`);
  else if (PLACEHOLDER_PINS.has(pin)) addErr("placeholder_pin", "pin_code", `PIN code '${pin}' appears to be a placeholder.`);
  else {
    addOk("pin_valid", "pin_code", `PIN code valid: ${pin}`);
    if (bizAddr && !bizAddr.includes(pin)) {
      addWarn("pin_not_in_full_address", "business_address", `PIN code '${pin}' does not appear inside Full Official Business Address. Ensure consistency.`);
    }
  }

  // 5. Mobile & Website & Email
  const [okPhone, phoneMsg] = checkIndianMobile(val("mobile_number"));
  if (!okPhone) addErr("invalid_or_missing_phone", "mobile_number", phoneMsg);
  else addOk("phone_valid", "mobile_number", `Business phone number valid: ${val("mobile_number")}`);

  const [okWeb, webMsg] = checkHttpsWebsite(val("website"));
  if (!okWeb) addErr("invalid_or_missing_website", "website", webMsg);
  else addOk("website_valid", "website", `Genuine HTTPS website valid: ${val("website")}`);

  const emailVal = val("official_email");
  if (emailVal && emailVal.includes("@")) {
    const dom = emailVal.split("@").pop().toLowerCase().trim();
    if (DISPOSABLE_EMAIL_DOMAINS.has(dom)) {
      addErr("disposable_email", "official_email", `Email domain '@${dom}' is a disposable webmail domain (rejected by Meta). Use a genuine business email.`);
    } else if (dom === "gmal.com") {
      addWarn("email_typo_on_pdf", "official_email", `Certificate prints '${emailVal}' ('@gmal.com' typo on PDF). Verify your genuine email if Meta asks.`);
    }
  }

  // 6. Exact PDF vs Current consistency
  const pdfSensitiveKeys = ["business_name", "udyam_registration_number", "proprietor_name", "business_address", "address_line", "city_district", "state", "pin_code"];
  let pdfMismatchCount = 0;
  for (const key of pdfSensitiveKeys) {
    const origVal = String(origExtracted[key] || "").trim();
    const currVal = val(key);
    const label = FIELD_DEF_BY_KEY[key].label;
    if (origVal && currVal && currVal !== origVal) {
      pdfMismatchCount++;
      addWarn(`pdf_mismatch_${key}`, key, `${label} was manually edited and differs from original PDF (PDF: '${origVal}' vs Current: '${currVal}'). Meta requires exact match.`);
    } else if (origVal && !currVal) {
      pdfMismatchCount++;
      addWarn(`pdf_cleared_${key}`, key, `${label} was extracted from PDF as '${origVal}' but is currently empty.`);
    } else if (!origVal && currVal && originalPdf) {
      addWarn(`manual_entry_verify_${key}`, key, `${label} ('${currVal}') was added manually. Double-check character-for-character against your original certificate.`);
    }
  }
  if (originalPdf && Object.keys(origExtracted).length > 0 && pdfMismatchCount === 0) {
    addOk("pdf_consistency_ok", "profile", "All extracted certificate fields match the original Udyam PDF exactly.");
  }

  // 7. WhatsApp consistency
  const waAcct = val("whatsapp_account_name");
  const waDisp = val("whatsapp_display_name");
  if (bizName && waAcct) {
    if (waAcct === bizName) addOk("whatsapp_account_matches", "whatsapp_account_name", "WhatsApp Account Name matches exact Udyam Business Name.");
    else addWarn("whatsapp_account_differs", "whatsapp_account_name", `WhatsApp Account Name ('${waAcct}') differs from exact Udyam Business Name ('${bizName}').`);
  } else if (!waAcct) {
    addWarn("whatsapp_account_empty", "whatsapp_account_name", "WhatsApp Account Name is empty (needed for Step 3).");
  }
  if (bizName && waDisp) {
    if (waDisp.toLowerCase() === bizName.toLowerCase()) addOk("whatsapp_display_consistent", "whatsapp_display_name", "WhatsApp Display Name is consistent with Business Name.");
    else addWarn("whatsapp_display_check", "whatsapp_display_name", `WhatsApp Display Name ('${waDisp}') differs from Business Name ('${bizName}').`);
  }

  if (val("whatsapp_category").toLowerCase() !== "professional services") {
    addWarn("whatsapp_category_changed", "whatsapp_category", `WhatsApp Category is '${val("whatsapp_category")}' (prompt default is 'Professional Services').`);
  }

  if (!val("meta_registration_status")) {
    addWarn("meta_reg_status_unset", "meta_registration_status", "Meta Registration Status not recorded yet. Permanent workflow selection is 'Not yet registered' in Meta Security Centre (Udyam certificate is uploaded in the document step).");
  } else if (val("meta_registration_status").toLowerCase().includes("not yet")) {
    addOk("meta_reg_status_recorded", "meta_registration_status", "Registration status = 'Not yet registered' (permanent workflow selection for a Sole Proprietorship represented by an individual; genuine Udyam certificate is uploaded in Meta's document step).");
  } else {
    addOk("meta_reg_status_recorded", "meta_registration_status", `Recorded Meta registration status selection: ${val("meta_registration_status")}`);
  }

  // 8. Provenance counts
  const fieldCounts = { pdf: 0, edited: 0, manual_added: 0, fixed_rule: 0, derived: 0, missing: 0 };
  for (const f of Object.values(fields)) {
    const s = f.source || "missing";
    fieldCounts[s] = (fieldCounts[s] || 0) + 1;
  }

  // 9. Step 6 Final Gate
  const s6 = state.checklist?.step6_final_gate || {};
  const reqConf = [
    "country_india_confirmed",
    "business_type_sole_proprietorship_confirmed",
    "name_matches_udyam_certificate",
    "registration_number_accurate",
    "address_matches_certificate",
    "phone_number_genuine",
    "website_genuine_https",
    "original_udyam_uploaded",
    "phone_verification_completed",
  ];
  const missingConfirmations = reqConf.filter((c) => !s6[c]);
  const humanReady = Boolean(s6.ready_for_manual_meta_submit);

  let readyForManualSubmit = false;
  let gateStatus = "awaiting_manual_confirmation";
  let gateMessage = "";

  if (!missingConfirmations.length && humanReady && !errors.length && !isDemo) {
    readyForManualSubmit = true;
    gateStatus = "ready_for_manual_submission";
    gateMessage = "All automated checks and manual confirmations are complete. This extension NEVER submits to Meta — review the complete screen in Meta Security Centre and click Submit manually only when you approve.";
  } else if (isDemo) {
    gateStatus = "demo_blocked";
    gateMessage = "Demo mode is active. Upload your genuine original Udyam/MSME certificate PDF first.";
  } else if (errors.length) {
    gateStatus = "action_required";
    gateMessage = `${errors.length} required item(s) need attention before final review.`;
  } else {
    const rem = missingConfirmations.length + (humanReady ? 0 : 1);
    gateMessage = `Automated checks passed. Complete the ${rem} remaining Step 6 manual confirmation checkbox(es) before manually submitting in Meta.`;
  }

  return {
    is_demo: isDemo,
    is_valid: errors.length === 0 && !isDemo,
    error_count: errors.length,
    warning_count: warnings.length,
    passed_count: passed.length,
    errors,
    warnings,
    passed,
    field_counts: fieldCounts,
    missing_essential_fields: Object.values(fields)
      .filter((f) => f.required_for_meta && !String(f.value || "").trim())
      .map((f) => f.label),
    pdf_mismatch_count: pdfMismatchCount,
    final_gate: {
      status: gateStatus,
      ready_for_manual_submission: readyForManualSubmit,
      missing_confirmations: missingConfirmations,
      human_approval_checked: humanReady,
      message: gateMessage,
    },
  };
}
