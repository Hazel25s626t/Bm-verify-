/**
 * Meta Business Suite (business.facebook.com) Form Matching & Autofill Engine.
 *
 * Safety & design principles:
 *  - Human-triggered ONLY (runs when user explicitly clicks Autofill in the visible floating panel).
 *  - Uses ONLY genuine extracted Udyam/MSME PDF details and user-added genuine details.
 *  - Zero stealth, zero anti-detection, zero fingerprint spoofing.
 *  - NEVER fills or bypasses OTP / confirmation code / password / CAPTCHA inputs.
 *  - NEVER clicks final Submit / Confirm / Verify button automatically.
 *  - Highlights every filled field visually in green so the user reviews before proceeding.
 */

(function (root) {
  "use strict";

  const SKIP_INPUT_PATTERNS = [
    /\botp\b/i,
    /confirmation\s*code/i,
    /verification\s*code/i,
    /security\s*code/i,
    /authentication\s*code/i,
    /two[-\s]?factor/i,
    /\b2fa\b/i,
    /\bcaptcha\b/i,
    /enter\s*code/i,
    /sms\s*code/i,
    /6[-\s]?digit\s*code/i,
    /password/i,
    /passcode/i,
    /credit\s*card/i,
    /cvv/i,
    /one[-\s]?time\s*code/i,
  ];

  function normalizeText(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function isSkippableInputDescriptor(desc) {
    const combined = [
      desc.label,
      desc.placeholder,
      desc.ariaLabel,
      desc.name,
      desc.id,
      desc.nearbyText,
      desc.type,
    ]
      .filter(Boolean)
      .join(" ");
    if (!combined) return false;
    if (desc.type === "password" || desc.type === "hidden") return true;
    return SKIP_INPUT_PATTERNS.some((re) => re.test(combined));
  }

  function flattenProfileForAutofill(state) {
    const f = (state && state.fields) || {};
    const val = (k) => normalizeText(f[k] && f[k].value);
    const businessName = val("business_name");
    const rawMobile = val("mobile_number");
    const digitsOnlyPhone = rawMobile.replace(/\D/g, "");
    const tenDigitMobile = digitsOnlyPhone.length === 12 && digitsOnlyPhone.startsWith("91")
      ? digitsOnlyPhone.slice(2)
      : digitsOnlyPhone.length === 11 && digitsOnlyPhone.startsWith("0")
        ? digitsOnlyPhone.slice(1)
        : rawMobile;
    const intlPhone = digitsOnlyPhone.length === 10 && /^[6-9]\d{9}$/.test(digitsOnlyPhone)
      ? `+91 ${digitsOnlyPhone}`
      : rawMobile;

    return {
      is_demo: Boolean(state && state.is_demo),
      mode: (state && state.mode) || "blank",
      business_name: businessName,
      udyam_registration_number: val("udyam_registration_number"),
      proprietor_name: val("proprietor_name"),
      business_activity: val("business_activity"),
      business_address: val("business_address"),
      address_line: val("address_line"),
      city_district: val("city_district"),
      state: val("state"),
      pin_code: val("pin_code"),
      mobile_number: rawMobile,
      phone_10digit: tenDigitMobile,
      phone_intl: intlPhone,
      website: val("website"),
      official_email: val("official_email"),
      country: val("country") || "India",
      business_type: val("business_type") || "Sole Proprietorship",
      whatsapp_account_name: val("whatsapp_account_name") || businessName,
      whatsapp_display_name: val("whatsapp_display_name") || businessName,
      whatsapp_category: val("whatsapp_category") || "Professional Services",
      enterprise_type: val("enterprise_type"),
      major_activity: val("major_activity"),
      original_pdf_filename: (state && state.original_pdf && state.original_pdf.filename) || "",
      has_original_pdf: Boolean(state && state.original_pdf && state.original_pdf.sha256),
      original_pdf_sha256: (state && state.original_pdf && state.original_pdf.sha256) || "",
    };
  }

  const STAGE1_BUSINESS_INFO_URL = "https://business.facebook.com/latest/settings/business_info";
  const STAGE2_SECURITY_CENTER_URL = "https://business.facebook.com/latest/settings/security_center";

  /**
   * Detect which Meta Business Suite modal or settings page the user is currently on,
   * mapped explicitly to the 2-stage workflow:
   *   Stage 1: Business Info page in the selected Business Portfolio (/latest/settings/business_info)
   *   Stage 2: Business Verification in Security Centre (/latest/settings/security_center) using the exact same saved details.
   * Always prioritizes OTP / CAPTCHA detection first as a hard stop for manual action.
   */
  function detectMetaPageContext(pageText, url) {
    const text = normalizeText(pageText).toLowerCase();
    const lowUrl = String(url || "").toLowerCase();

    if (
      /enter\s+(the\s+)?confirmation\s+code|confirm\s+phone\s+number|enter\s+verification\s+code|enter\s+security\s+code/.test(text)
      && /(sent\s+to|code\s+was\s+sent|sms|whatsapp|6[-\s]?digit|resend\s+code)/.test(text)
    ) {
      return {
        stage: 2,
        type: "otp_verification",
        title: "Stage 2 (Security Centre) — Phone OTP Detected",
        must_stop_manual: true,
        can_autofill: false,
        guide: "Meta is asking for an OTP / confirmation code. Autofill is paused — please enter the code manually.",
      };
    }

    if (/captcha|security\s+check|verify\s+(that\s+)?you(\s+are|'re)\s+human|recaptcha/.test(text)) {
      return {
        stage: 2,
        type: "captcha_detected",
        title: "Stage 2 (Security Centre) — CAPTCHA Detected",
        must_stop_manual: true,
        can_autofill: false,
        guide: "Meta displayed a CAPTCHA / security check. Please complete it manually — never bypassed.",
      };
    }

    if (/upload\s+documents|verify\s+legal\s+business\s+name|select\s+a\s+document\s+type|registration\s+certificate/.test(text)) {
      const hasImageWarning = /\.(jpg|jpeg|png)\b/.test(text);
      return {
        stage: 2,
        type: "document_upload",
        title: "Stage 2 (Security Centre) — Upload Documents",
        must_stop_manual: false,
        can_autofill: false,
        can_attach_pdf: true,
        has_screenshot_warning: hasImageWarning,
        guide: hasImageWarning
          ? "A .jpg/.png screenshot appears attached — Meta requires your original PDF! Click 'Attach Original Udyam PDF' or remove the screenshot and upload the original .pdf."
          : "Select 'UDYAM Registration Certificate (MSME)' for Legal Business Name and attach your original unmodified Udyam PDF.",
      };
    }

    if (/not\s+yet\s+registered/.test(text) && /registered/.test(text)) {
      return {
        stage: 2,
        type: "verification_status",
        title: "Stage 2 (Security Centre) — Registration Status",
        must_stop_manual: false,
        can_autofill: false,
        can_guide_options: true,
        guide: "Using your Udyam Registration Number, select 'Registered' (NOT 'Not yet registered'), then click Next.",
      };
    }

    if (/registered\s+address\s+and\s+phone\s+number/.test(text) && /sole\s+proprietorship|public\s+company|private\s+company/.test(text)) {
      return {
        stage: 2,
        type: "verification_country_type",
        title: "Stage 2 (Security Centre) — Country & Business Type",
        must_stop_manual: false,
        can_autofill: false,
        can_guide_options: true,
        guide: "Select Country = 'India' and Business Type = 'Sole Proprietorship', then review and click Next.",
      };
    }

    if (/my\s+business\s+isn'?t\s+listed|which\s+of\s+these\s+businesses/.test(text)) {
      return {
        stage: 2,
        type: "verification_business_picker",
        title: "Stage 2 (Security Centre) — Business List Check",
        must_stop_manual: false,
        can_autofill: false,
        can_guide_options: true,
        guide: "Verify this matches the Business Portfolio you updated in Stage 1. If not, click 'My business isn't listed' to enter exact certificate details.",
      };
    }

    if (
      /business\s+tax\s*id|registration\s+number/.test(text)
      && /(street\s+address|pin\s*code|town\s*\/\s*city|business\s+legal\s+name|legal\s+business\s+name)/.test(text)
    ) {
      const readyToSubmit = /submit\s+verification|submit\s+for\s+review/.test(text);
      return {
        stage: 2,
        type: readyToSubmit ? "final_submit_review" : "verification_details",
        title: readyToSubmit
          ? "Stage 2 (Security Centre) — Review Before Submit"
          : "Stage 2 (Security Centre) — Business Details & Address",
        must_stop_manual: false,
        can_autofill: true,
        must_confirm_manual_submit: readyToSubmit,
        guide: readyToSubmit
          ? "Verify every field matches your Business Info (Stage 1) and original Udyam PDF, then click Submit manually when 100% sure."
          : "Click '1-Click Autofill Verification Form' to fill the exact same Udyam business, registration, address, and contact details into BM Verify.",
      };
    }

    if (/security\s*cent(er|re)/.test(lowUrl) || /business\s+verification|verification\s+ineligible|start\s+verification/.test(text)) {
      return {
        stage: 2,
        type: "security_center",
        title: "Stage 2 — Security Centre (BM Verify)",
        must_stop_manual: false,
        can_autofill: true,
        guide: "You are in Security Centre. Click 'Start Verification' (if shown) — your autofill assistant will fill the exact same Business Info + Udyam details into every BM Verify modal.",
      };
    }

    if (/whatsapp\s+business/.test(text) && /(display\s+name|account\s+name|category)/.test(text)) {
      return {
        stage: 1,
        type: "whatsapp_creation",
        title: "Stage 1 — WhatsApp Business Account Setup",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Click '1-Click Autofill This Screen' to fill your exact certificate business name and category ('Professional Services').",
      };
    }

    if (/business\s+portfolio\s+info|business\s+info/.test(text) || /business_info/.test(lowUrl)) {
      return {
        stage: 1,
        type: "business_portfolio_info",
        title: "Stage 1 — Business Info Page (Selected Portfolio)",
        must_stop_manual: false,
        can_autofill: true,
        guide: "First confirm your target Business Portfolio is selected in Meta's top-left dropdown, then click '1-Click Fill Business Info Page'. Review and click Save in Meta, then proceed to Stage 2 (Security Centre).",
      };
    }

    return {
      stage: /security/.test(lowUrl) ? 2 : 1,
      type: "general_meta",
      title: "Meta Business Suite",
      must_stop_manual: false,
      can_autofill: true,
      guide: "Select your target Business Portfolio in Meta. Complete Stage 1 (Business Info page) first, then click Stage 2 (Security Centre → BM Verify) using the exact same details.",
    };
  }

  /**
   * Match a visible form field descriptor (label/placeholder/aria-label/name/id)
   * to the exact genuine value from the extracted Udyam + user-edited profile.
   * Returns { key, label, value } or { missing_key, label } or null.
   */
  function matchProfileValueForFieldDescriptor(desc, profile) {
    if (!desc || !profile) return null;
    if (isSkippableInputDescriptor(desc)) return { skipped_sensitive: true, label: desc.label || desc.placeholder || desc.ariaLabel || desc.name || "Protected field" };

    const combined = normalizeText(
      [desc.label, desc.placeholder, desc.ariaLabel, desc.name, desc.id, desc.nearbyText]
        .filter(Boolean)
        .join(" ")
    ).toLowerCase();

    if (!combined) return null;

    const inputType = String(desc.type || "text").toLowerCase();
    if (inputType === "email") {
      return profile.official_email
        ? { key: "official_email", label: "Business Email", value: profile.official_email }
        : { missing_key: "official_email", label: "Business Email" };
    }

    // 1. Registration / Tax ID
    if (/tax\s*id|registration\s*number|udyam|gstin|business\s*reg|cin\b|tin\b/.test(combined)) {
      return profile.udyam_registration_number
        ? { key: "udyam_registration_number", label: "Udyam Registration Number", value: profile.udyam_registration_number }
        : { missing_key: "udyam_registration_number", label: "Udyam Registration Number" };
    }

    // 2. State / Province / Region (MUST NEVER fill 'INDIA')
    if (/\bstate\b|\bprovince\b|\bregion\b/.test(combined) && !/union\s*territory/.test(combined)) {
      const st = profile.state && profile.state.toLowerCase() !== "india" ? profile.state : "";
      return st
        ? { key: "state", label: "State", value: st }
        : { missing_key: "state", label: "State (must be Indian State, not INDIA)" };
    }

    // 3. PIN / Postal / ZIP code
    if (/pin\s*code|postal\s*code|\bzip\b/.test(combined)) {
      return profile.pin_code
        ? { key: "pin_code", label: "PIN Code", value: profile.pin_code }
        : { missing_key: "pin_code", label: "PIN Code" };
    }

    // 4. Town / City / District
    if (/town\s*\/\s*city|\bcity\b|\btown\b|\bdistrict\b/.test(combined)) {
      return profile.city_district
        ? { key: "city_district", label: "City / District", value: profile.city_district }
        : { missing_key: "city_district", label: "City / District" };
    }

    // 5. Country
    if (/\bcountry\b/.test(combined) && !/country\s*code|dial/.test(combined)) {
      return profile.country
        ? { key: "country", label: "Country", value: profile.country }
        : { key: "country", label: "Country", value: "India" };
    }

    // 6. Street address 2 / Locality (only if explicitly line 2 or locality)
    if (/street\s*address\s*2|address\s*line\s*2|locality|suite|apartment|unit\s*number/.test(combined)) {
      // Use locality/block portion if available from business_address and distinct from address_line
      return { skip_optional_line2: true, label: "Address Line 2 (Optional)" };
    }

    // 7. Street address / Address line 1 / Full address
    if (/street\s*address|address\s*line\s*1|street\s*line|^\s*address\b|business\s*address|registered\s*address/.test(combined)) {
      const streetVal = profile.address_line || profile.business_address;
      return streetVal
        ? { key: "address_line", label: "Street Address", value: streetVal }
        : { missing_key: "address_line", label: "Street Address" };
    }

    // 8. Website (ONLY genuine HTTPS website — never fabricated!)
    if (/\bwebsite\b|\bweb\s*site\b/.test(combined)) {
      const w = profile.website;
      if (w && /^https:\/\//i.test(w)) {
        return { key: "website", label: "Business Website (HTTPS)", value: w };
      }
      return { missing_key: "website", label: "Genuine HTTPS Business Website" };
    }

    // 9. Phone / Mobile number (smart +91 detection)
    if (/phone|mobile|contact\s*number|telephone/.test(combined) && !/country\s*code|verification|code|otp/.test(combined)) {
      const phoneVal = desc.hasAdjacentCountryCode91
        ? profile.phone_10digit
        : profile.phone_intl;
      return phoneVal
        ? { key: "mobile_number", label: "Business Phone Number", value: phoneVal }
        : { missing_key: "mobile_number", label: "Business Phone Number" };
    }

    // 10. WhatsApp Business Account / Display Name
    if (/whatsapp.*(display\s*name|account\s*name)|^display\s*name$|^account\s*name$/.test(combined)) {
      const waVal = /display\s*name/.test(combined)
        ? (profile.whatsapp_display_name || profile.business_name)
        : (profile.whatsapp_account_name || profile.business_name);
      return waVal
        ? { key: "whatsapp_account_name", label: "WhatsApp Account Name", value: waVal }
        : { missing_key: "business_name", label: "WhatsApp Account Name" };
    }

    // 11. Proprietor / Owner / Full legal person name
    if (/proprietor|owner'?s?\s*name|your\s*(full\s*)?legal\s*name|first\s*name\s*(&|and)\s*surname|full\s*legal\s*name|authorized\s*representative/.test(combined)) {
      return profile.proprietor_name
        ? { key: "proprietor_name", label: "Proprietor / Owner Name", value: profile.proprietor_name }
        : { missing_key: "proprietor_name", label: "Proprietor / Owner Name (not printed on Udyam PDF — add manually if asked)" };
    }

    // 12. Legal Business Name / Business Name (avoid overwriting unrelated portfolio name unless matching business info)
    if (/legal\s*business\s*name|business\s*legal\s*name|registered\s*business\s*name|business\s*name|legal\s*entity\s*name|company\s*name/.test(combined)) {
      return profile.business_name
        ? { key: "business_name", label: "Business Name", value: profile.business_name }
        : { missing_key: "business_name", label: "Business Name" };
    }

    // 13. Alternative business name (Meta Verification Step 2)
    if (/alternative\s*business\s*name|trading\s*name/.test(combined)) {
      return profile.business_name
        ? { key: "business_name", label: "Alternative Business Name", value: profile.business_name }
        : null;
    }

    // 14. Email
    if (/\be-?mail\b/.test(combined)) {
      return profile.official_email
        ? { key: "official_email", label: "Official Email", value: profile.official_email }
        : { missing_key: "official_email", label: "Official Email" };
    }

    return null;
  }

  function setReactInputValue(el, value) {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    try {
      el.focus();
      if (tag === "INPUT") {
        const proto = typeof HTMLInputElement !== "undefined" ? HTMLInputElement.prototype : Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, "value");
        if (setter && typeof setter.set === "function") {
          setter.set.call(el, value);
        } else {
          el.value = value;
        }
      } else if (tag === "TEXTAREA") {
        const proto = typeof HTMLTextAreaElement !== "undefined" ? HTMLTextAreaElement.prototype : Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, "value");
        if (setter && typeof setter.set === "function") {
          setter.set.call(el, value);
        } else {
          el.value = value;
        }
      } else {
        el.value = value;
      }

      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "End" }));
      el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "End" }));

      if (el.style) {
        el.style.outline = "2px solid #10b981";
        el.style.backgroundColor = "rgba(16, 185, 129, 0.08)";
        el.setAttribute("data-bm-autofilled", "true");
      }
      return true;
    } catch (_err) {
      return false;
    }
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.disabled || el.readOnly) return false;
    if (el.type === "hidden") return false;
    const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : { width: 10, height: 10 };
    if (rect && rect.width === 0 && rect.height === 0 && typeof window !== "undefined" && window.getComputedStyle) {
      const style = window.getComputedStyle(el);
      if (style && (style.display === "none" || style.visibility === "hidden")) return false;
    }
    return true;
  }

  function getFieldDescriptor(el, doc) {
    let labelText = "";
    if (el.id && doc && typeof doc.querySelector === "function") {
      try {
        const lbl = doc.querySelector(`label[for="${CSS && CSS.escape ? CSS.escape(el.id) : el.id}"]`);
        if (lbl) labelText = normalizeText(lbl.textContent);
      } catch (_e) {}
    }
    if (!labelText && typeof el.closest === "function") {
      const parent = el.closest("div, span, label");
      if (parent) {
        const lbl = parent.querySelector && parent.querySelector("label");
        if (lbl) labelText = normalizeText(lbl.textContent);
        else {
          const prev = el.parentElement && el.parentElement.querySelector && el.parentElement.querySelector("span, div");
          if (prev && prev !== el) labelText = normalizeText(prev.textContent).slice(0, 120);
        }
      }
    }

    let nearbyText = "";
    let hasAdjacentCountryCode91 = false;
    if (typeof el.closest === "function") {
      const container = el.closest("div");
      if (container && container.parentElement) {
        nearbyText = normalizeText(container.parentElement.textContent).slice(0, 200);
        if (/\+91\b/.test(nearbyText)) {
          hasAdjacentCountryCode91 = true;
        }
      }
    }

    return {
      id: el.id || "",
      name: el.name || "",
      type: el.type || "text",
      placeholder: el.placeholder || "",
      ariaLabel: (el.getAttribute && (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby"))) || "",
      label: labelText,
      nearbyText,
      hasAdjacentCountryCode91,
    };
  }

  /**
   * Autofill all visible eligible form inputs on the currently open Meta modal/page.
   */
  function autofillVisibleFormFields(doc, state) {
    const profile = flattenProfileForAutofill(state);
    const rootScope = (doc.querySelector && doc.querySelector('div[role="dialog"]')) || doc.body || doc;
    const pageText = (rootScope && rootScope.innerText) || (doc.body && doc.body.innerText) || "";
    const url = (doc && doc.location && doc.location.href) || "";
    const context = detectMetaPageContext(pageText, url);

    if (context.must_stop_manual) {
      return {
        ok: false,
        guardrail_stopped: true,
        context,
        filled: [],
        missing_in_profile: [],
        skipped: [],
        message: context.guide,
      };
    }

    if (!profile.business_name && !profile.udyam_registration_number) {
      return {
        ok: false,
        guardrail_stopped: false,
        context,
        filled: [],
        missing_in_profile: [],
        skipped: [],
        message: "No MSME/Udyam details loaded yet. Open the extension workspace to upload your original Udyam PDF first.",
      };
    }

    if (profile.is_demo) {
      return {
        ok: false,
        guardrail_stopped: true,
        context,
        filled: [],
        missing_in_profile: [],
        skipped: [],
        message: "Demo sample data is loaded! Do NOT autofill fictional demo data into Meta. Upload your real Udyam PDF first.",
      };
    }

    const inputs = Array.from(rootScope.querySelectorAll("input, textarea")).filter((el) => {
      const t = String(el.type || "text").toLowerCase();
      return t !== "file" && t !== "checkbox" && t !== "radio" && t !== "submit" && t !== "button" && isElementVisible(el);
    });

    const filled = [];
    const missingMap = new Map();
    const skipped = [];

    for (const el of inputs) {
      const desc = getFieldDescriptor(el, doc);
      const match = matchProfileValueForFieldDescriptor(desc, profile);
      if (!match) continue;
      if (match.skipped_sensitive) {
        skipped.push(match.label);
        continue;
      }
      if (match.skip_optional_line2) {
        skipped.push(match.label);
        continue;
      }
      if (match.missing_key) {
        if (!missingMap.has(match.missing_key)) {
          missingMap.set(match.missing_key, { key: match.missing_key, label: match.label });
        }
        continue;
      }
      if (match.value) {
        const okSet = setReactInputValue(el, match.value);
        if (okSet) {
          filled.push({ key: match.key, label: match.label, value: match.value });
        }
      }
    }

    return {
      ok: true,
      guardrail_stopped: false,
      context,
      filled,
      missing_in_profile: Array.from(missingMap.values()),
      skipped,
      message: filled.length
        ? `Autofilled ${filled.length} field(s) from your Udyam PDF. Please review every green-highlighted field before clicking Next / Submit.`
        : "No matching visible text inputs were found on this screen. If this is a radio/dropdown/upload screen, use the guided options below.",
    };
  }

  function base64ToUint8Array(base64) {
    const clean = String(base64 || "").replace(/^data:.*?;base64,/, "");
    const binStr = atob(clean);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  }

  /**
   * Explicit user-click helper to attach the user's unmodified original Udyam PDF
   * to a visible <input type="file"> on Meta's Upload Documents screen.
   */
  function attachOriginalPdfToVisibleInput(doc, pdfPayload) {
    const rootScope = (doc.querySelector && doc.querySelector('div[role="dialog"]')) || doc.body || doc;
    const fileInputs = Array.from(rootScope.querySelectorAll('input[type="file"]')).filter(isElementVisible);
    const pageText = normalizeText((rootScope && rootScope.innerText) || "").toLowerCase();
    const hasScreenshotWarning = /\.(jpg|jpeg|png)\b/.test(pageText);

    if (!pdfPayload || !pdfPayload.base64) {
      return {
        attached: false,
        has_screenshot_warning: hasScreenshotWarning,
        reason: "No original Udyam PDF is stored in the extension yet. Upload your original .pdf in the extension workspace first.",
      };
    }

    const filename = pdfPayload.filename || "udyam_certificate.pdf";
    if (!fileInputs.length) {
      return {
        attached: false,
        has_screenshot_warning: hasScreenshotWarning,
        filename,
        reason: `No visible file upload input found right now. Click 'Upload' in Meta's document box and choose your original unmodified PDF: ${filename}`,
      };
    }

    try {
      const bytes = base64ToUint8Array(pdfPayload.base64);
      const file = new File([bytes], filename, { type: "application/pdf", lastModified: Date.now() });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = fileInputs[0];
      input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return {
        attached: true,
        has_screenshot_warning: hasScreenshotWarning,
        filename,
        sha256: pdfPayload.sha256 || "",
        reason: `Attached your original unmodified PDF (${filename}). Verify the file preview shows '${filename}' (NOT a .jpg screenshot) before continuing.`,
      };
    } catch (err) {
      return {
        attached: false,
        has_screenshot_warning: hasScreenshotWarning,
        filename,
        reason: `Meta's uploader requires a manual file dialog click. Click 'Upload' in Meta and select your original unmodified PDF: ${filename}`,
      };
    }
  }

  /**
   * Highlight safe option labels visible on the current Meta screen (Country = India,
   * Business Type = Sole Proprietorship, Registered, My business isn't listed).
   */
  function highlightSafeChoices(doc, state) {
    const profile = flattenProfileForAutofill(state);
    const rootScope = (doc.querySelector && doc.querySelector('div[role="dialog"]')) || doc.body || doc;
    const candidates = Array.from(rootScope.querySelectorAll('label, [role="radio"], [role="option"], [role="menuitemradio"], span, div'));
    const targets = [];

    const pageText = normalizeText((rootScope && rootScope.innerText) || "").toLowerCase();
    if (/not\s+yet\s+registered/.test(pageText)) {
      targets.push({ pattern: /^registered$/i, label: "Registered (matches your Udyam registration!)" });
    } else if (/sole\s+proprietorship/.test(pageText)) {
      targets.push({ pattern: /sole\s+proprietorship/i, label: "Sole Proprietorship" });
    } else if (/my\s+business\s+isn'?t\s+listed/.test(pageText)) {
      targets.push({ pattern: /my\s+business\s+isn'?t\s+listed/i, label: "My business isn't listed" });
    } else if (/country/.test(pageText) && profile.country) {
      targets.push({ pattern: new RegExp(`^${profile.country}$`, "i"), label: profile.country });
    }

    const highlighted = [];
    for (const target of targets) {
      for (const el of candidates) {
        if (el.children && el.children.length > 2) continue;
        const txt = normalizeText(el.textContent);
        if (txt && target.pattern.test(txt)) {
          if (el.style) {
            el.style.outline = "3px solid #f59e0b";
            el.style.backgroundColor = "rgba(245, 158, 11, 0.16)";
            el.style.borderRadius = "6px";
          }
          if (el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
          highlighted.push({ label: target.label, element: el });
          break;
        }
      }
    }
    return highlighted;
  }

  const api = {
    STAGE1_BUSINESS_INFO_URL,
    STAGE2_SECURITY_CENTER_URL,
    SKIP_INPUT_PATTERNS,
    isSkippableInputDescriptor,
    flattenProfileForAutofill,
    detectMetaPageContext,
    matchProfileValueForFieldDescriptor,
    setReactInputValue,
    autofillVisibleFormFields,
    attachOriginalPdfToVisibleInput,
    highlightSafeChoices,
  };

  root.BmVerifyAutofillEngine = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
