/**
 * Meta Business Suite (business.facebook.com) Form Matching & Autofill Engine (v2.1.0).
 *
 * Fixes & enhancements for BM Verify (Security Centre) & Business Info:
 *  - Never falsely blocks Security Centre on generic 'Security' sidebar text; detects real
 *    visible OTP inputs / CAPTCHA widgets strictly.
 *  - Finds Meta modals even when Meta omits role="dialog".
 *  - Walks up to 4 parent wrapper levels + aria-labelledby + sibling text so inputs
 *    with empty id/name/placeholder match accurately.
 *  - Supports <input>, <textarea>, <select>, and contenteditable / role="textbox".
 *  - Finds hidden <input type="file"> inside Meta's styled Upload buttons, or highlights
 *    Meta's visible Upload button directly on screen.
 *  - Detects and highlights visible Meta action buttons (Start Verification, Edit,
 *    Continue, Next, Upload, Save) — NEVER auto-clicks final Submit.
 *  - Audits visible page text against extracted Udyam PDF to flag live mismatches.
 *
 * Safety & transparency guarantees:
 *  - Human-triggered ONLY (runs strictly on explicit user click).
 *  - Zero stealth, zero anti-detection, zero CAPTCHA/OTP bypass, zero auto-submit.
 */

(function (root) {
  "use strict";

  const ASSISTANT_HOST_ID = "bm-verify-autofill-assistant-v2";
  const STAGE1_BUSINESS_INFO_URL = "https://business.facebook.com/latest/settings/business_info";
  const STAGE2_SECURITY_CENTER_URL = "https://business.facebook.com/latest/settings/security_center";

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

  function isInsideAssistant(el) {
    if (!el || typeof el.closest !== "function") return false;
    return Boolean(el.closest(`#${ASSISTANT_HOST_ID}`));
  }

  function isSkippableInputDescriptor(desc) {
    const combined = [
      desc.label,
      desc.placeholder,
      desc.ariaLabel,
      desc.name,
      desc.id,
      desc.nearbyText,
      desc.autocomplete,
      desc.type,
    ]
      .filter(Boolean)
      .join(" ");
    if (!combined) return false;
    if (desc.type === "password" || desc.type === "hidden") return true;
    if (desc.autocomplete === "one-time-code") return true;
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

  /**
   * Find the active visible scope on Meta Business Suite (dialog/overlay if open, else body).
   */
  function getActiveFormScope(doc) {
    if (!doc) return null;
    if (typeof doc.querySelectorAll === "function") {
      const dialogs = Array.from(doc.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter((el) => {
        if (isInsideAssistant(el)) return false;
        return isElementVisible(el);
      });
      if (dialogs.length) {
        // Pick topmost (highest z-index or last in DOM) visible dialog
        return dialogs[dialogs.length - 1];
      }
    }
    return doc.body || doc;
  }

  /**
   * Detect real visible OTP or CAPTCHA widget strictly — NEVER falsely triggers on
   * generic 'Security Centre' or 'Security Check' headings in Meta's sidebar!
   */
  function detectLiveOtpOrCaptcha(doc) {
    if (!doc || typeof doc.querySelector !== "function") return null;
    // 1. Real visible CAPTCHA iframe
    const captchaIframe = doc.querySelector(
      'iframe[src*="captcha" i], iframe[src*="recaptcha" i], iframe[title*="captcha" i], [id*="recaptcha" i]'
    );
    if (captchaIframe && isElementVisible(captchaIframe) && !isInsideAssistant(captchaIframe)) {
      return "captcha";
    }
    // 2. Real visible OTP input (autocomplete="one-time-code" or short numeric code input inside visible dialog)
    const otpInput = doc.querySelector('input[autocomplete="one-time-code"], input[name*="confirmation_code" i], input[name*="otp" i]');
    if (otpInput && isElementVisible(otpInput) && !isInsideAssistant(otpInput)) {
      return "otp";
    }
    return null;
  }

  /**
   * Detect which Meta Business Suite modal or settings page the user is currently on.
   * Mapped explicitly to Stage 1 (Business Info) -> Stage 2 (BM Verify in Security Centre).
   */
  function detectMetaPageContext(pageText, url, doc) {
    const text = normalizeText(pageText).toLowerCase();
    const lowUrl = String(url || "").toLowerCase();
    const liveBlock = doc ? detectLiveOtpOrCaptcha(doc) : null;

    if (liveBlock === "otp" || (
      /enter\s+(the\s+)?confirmation\s+code|enter\s+verification\s+code|enter\s+security\s+code/.test(text)
      && /(we\s+sent\s+a\s+code|sent\s+a\s+\d?[-\s]?digit\s+code|resend\s+code|didn'?t\s+receive\s+a\s+code)/.test(text)
    )) {
      return {
        stage: 2,
        type: "otp_verification",
        title: "Stage 2 (Security Centre) — Phone OTP Detected",
        must_stop_manual: true,
        can_autofill: false,
        guide: "Meta is actively waiting for an OTP / confirmation code. Autofill is paused — enter the code manually.",
      };
    }

    if (liveBlock === "captcha" || /solve\s+this\s+captcha|verify\s+(that\s+)?you(\s+are|'re)\s+human|i'?m\s+not\s+a\s+robot/.test(text)) {
      return {
        stage: 2,
        type: "captcha_detected",
        title: "Stage 2 (Security Centre) — CAPTCHA Detected",
        must_stop_manual: true,
        can_autofill: false,
        guide: "Meta displayed an active CAPTCHA challenge. Please complete it manually — never bypassed.",
      };
    }

    if (/upload\s+documents|verify\s+legal\s+business\s+name|select\s+a\s+document\s+type|registration\s+certificate|proof\s+of\s+registration/.test(text)) {
      const hasImageWarning = /\.(jpg|jpeg|png)\b/.test(text);
      return {
        stage: 2,
        type: "document_upload",
        title: "Stage 2 (BM Verify) — Upload Documents",
        must_stop_manual: false,
        can_autofill: true,
        can_attach_pdf: true,
        has_screenshot_warning: hasImageWarning,
        guide: hasImageWarning
          ? "A .jpg/.png screenshot appears attached — Meta requires your original PDF! Remove the screenshot and click 'Attach Original Udyam PDF'."
          : "Select 'UDYAM Registration Certificate (MSME)' for Legal Business Name and click 'Attach Original Udyam PDF'.",
      };
    }

    if (/not\s+yet\s+registered/.test(text) && /\bregistered\b/.test(text)) {
      return {
        stage: 2,
        type: "verification_status",
        title: "Stage 2 (BM Verify) — Registration Status",
        must_stop_manual: false,
        can_autofill: true,
        can_guide_options: true,
        guide: "Select 'Registered' (NOT 'Not yet registered'), then click Next.",
      };
    }

    if (/registered\s+address\s+and\s+phone\s+number/.test(text) && /sole\s+proprietorship|public\s+company|private\s+company/.test(text)) {
      return {
        stage: 2,
        type: "verification_country_type",
        title: "Stage 2 (BM Verify) — Country & Business Type",
        must_stop_manual: false,
        can_autofill: true,
        can_guide_options: true,
        guide: "Select Country = 'India' and Business Type = 'Sole Proprietorship', then click Next.",
      };
    }

    if (/my\s+business\s+isn'?t\s+listed|which\s+of\s+these\s+businesses/.test(text)) {
      return {
        stage: 2,
        type: "verification_business_picker",
        title: "Stage 2 (BM Verify) — Business List Check",
        must_stop_manual: false,
        can_autofill: true,
        can_guide_options: true,
        guide: "If the listed portfolio does not match your Udyam certificate, select 'My business isn't listed' to enter exact certificate details.",
      };
    }

    if (/business_info/.test(lowUrl) && !/security_center/.test(lowUrl)) {
      return {
        stage: 1,
        type: "business_portfolio_info",
        title: "Stage 1 — Business Info Page (Selected Portfolio)",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Confirm your target Business Portfolio is selected in Meta, click '1-Click Fill Business Info Page', review & Save in Meta, then click 'Proceed to BM Verify'.",
      };
    }

    if (
      /business\s+tax\s*id|registration\s+number|legal\s+business\s+name|business\s+legal\s+name/.test(text)
      && /(street\s+address|pin\s*code|town\s*\/\s*city|state\s*\/\s*province|phone\s+number|website)/.test(text)
    ) {
      const readyToSubmit = /submit\s+verification|submit\s+for\s+review/.test(text);
      return {
        stage: 2,
        type: readyToSubmit ? "final_submit_review" : "verification_details",
        title: readyToSubmit
          ? "Stage 2 (BM Verify) — Review Before Submit"
          : "Stage 2 (BM Verify) — Business Details & Address",
        must_stop_manual: false,
        can_autofill: true,
        must_confirm_manual_submit: readyToSubmit,
        guide: readyToSubmit
          ? "Click '1-Click Autofill BM Verify Form' for any remaining fields, verify every value against your Udyam PDF, then click Submit manually."
          : "Click '1-Click Autofill BM Verify Form' to fill all visible fields from your Udyam PDF.",
      };
    }

    if (/security\s*cent(er|re)/.test(lowUrl) || /business\s+verification|verification\s+ineligible|start\s+verification/.test(text)) {
      return {
        stage: 2,
        type: "security_center",
        title: "Stage 2 — BM Verify (Security Centre)",
        must_stop_manual: false,
        can_autofill: true,
        guide: "You are in Security Centre (BM Verify). Click 'Find & Click Start / Continue' to open the verification steps, then use '1-Click Autofill BM Verify Form' on every step.",
      };
    }

    if (/whatsapp\s+business/.test(text) && /(display\s+name|account\s+name|category)/.test(text)) {
      return {
        stage: 1,
        type: "whatsapp_creation",
        title: "WhatsApp Business Account Setup",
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
        guide: "Confirm your target Business Portfolio is selected in Meta, click '1-Click Fill Business Info Page', review & Save in Meta, then click 'Proceed to BM Verify'.",
      };
    }

    return {
      stage: /security|verif/.test(lowUrl) ? 2 : 1,
      type: "general_meta",
      title: /security|verif/.test(lowUrl) ? "Stage 2 — BM Verify (Security Centre)" : "Meta Business Suite",
      must_stop_manual: false,
      can_autofill: true,
      guide: "All BM Verify & Business Info buttons below are active. Click '1-Click Autofill' or 'Find Meta Step Button' to proceed.",
    };
  }

  /**
   * Match a visible form field descriptor to the exact genuine value from the profile.
   */
  function matchProfileValueForFieldDescriptor(desc, profile) {
    if (!desc || !profile) return null;
    if (isSkippableInputDescriptor(desc)) {
      return {
        skipped_sensitive: true,
        label: desc.label || desc.placeholder || desc.ariaLabel || desc.name || "Protected field",
      };
    }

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

    // 2. State / Province / Region (NEVER 'INDIA')
    if (/\bstate\b|\bprovince\b|\bregion\b/.test(combined) && !/union\s*territory/.test(combined)) {
      const st = profile.state && profile.state.toLowerCase() !== "india" ? profile.state : "";
      return st
        ? { key: "state", label: "State", value: st }
        : { missing_key: "state", label: "State (actual Indian State — not INDIA)" };
    }

    // 3. PIN / Postal / ZIP code
    if (/pin\s*code|postal\s*code|\bzip\b/.test(combined)) {
      return profile.pin_code
        ? { key: "pin_code", label: "PIN Code", value: profile.pin_code }
        : { missing_key: "pin_code", label: "PIN Code" };
    }

    // 4. Town / City / District
    if (/town\s*\/\s*city|\btown\b|\bcity\b|\bdistrict\b/.test(combined)) {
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

    // 6. Street address 2 / Locality
    if (/street\s*address\s*2|address\s*line\s*2|locality|suite|apartment|unit\s*number/.test(combined)) {
      return { skip_optional_line2: true, label: "Address Line 2 (Optional)" };
    }

    // 7. Street address / Address line 1 / Full address
    if (/street\s*address|address\s*line\s*1|street\s*line|^\s*address\b|business\s*address|registered\s*address/.test(combined)) {
      const streetVal = profile.address_line || profile.business_address;
      return streetVal
        ? { key: "address_line", label: "Street Address", value: streetVal }
        : { missing_key: "address_line", label: "Street Address" };
    }

    // 8. Website (ONLY genuine HTTPS website)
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
        : { missing_key: "proprietor_name", label: "Proprietor / Owner Name (not on Udyam PDF — add manually if required)" };
    }

    // 12. Legal Business Name / Business Name
    if (/legal\s*business\s*name|business\s*legal\s*name|registered\s*business\s*name|business\s*name|legal\s*entity\s*name|company\s*name/.test(combined)) {
      return profile.business_name
        ? { key: "business_name", label: "Business Name", value: profile.business_name }
        : { missing_key: "business_name", label: "Business Name" };
    }

    // 13. Alternative business name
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
      if (tag === "SELECT") {
        const opts = Array.from(el.options || []);
        const lowVal = String(value || "").toLowerCase();
        const matched = opts.find(
          (o) => String(o.text || "").trim().toLowerCase() === lowVal || String(o.value || "").trim().toLowerCase() === lowVal
        ) || opts.find(
          (o) => String(o.text || "").trim().toLowerCase().includes(lowVal)
        );
        if (!matched) return false;
        el.value = matched.value;
      } else if (tag === "INPUT") {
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
      } else if (el.isContentEditable) {
        el.textContent = value;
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
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect && rect.width === 0 && rect.height === 0) {
        if (typeof window !== "undefined" && window.getComputedStyle) {
          const style = window.getComputedStyle(el);
          if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) return false;
        }
      }
    }
    return true;
  }

  /**
   * Deep field descriptor extraction: checks label[for], aria-label, aria-labelledby
   * resolved text, previous sibling text, and up to 4 parent levels!
   */
  function getFieldDescriptor(el, doc) {
    let labelText = "";
    if (el.id && doc && typeof doc.querySelector === "function") {
      try {
        const lbl = doc.querySelector(`label[for="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(el.id) : el.id}"]`);
        if (lbl) labelText = normalizeText(lbl.textContent);
      } catch (_e) {}
    }

    let ariaLabel = (el.getAttribute && el.getAttribute("aria-label")) || "";
    const ariaLabelledBy = (el.getAttribute && el.getAttribute("aria-labelledby")) || "";
    if (!ariaLabel && ariaLabelledBy && doc && typeof doc.getElementById === "function") {
      const ids = ariaLabelledBy.split(/\s+/);
      const parts = ids.map((id) => {
        const target = doc.getElementById(id);
        return target ? normalizeText(target.textContent) : "";
      }).filter(Boolean);
      if (parts.length) ariaLabel = parts.join(" ");
    }

    // Check previousElementSibling text directly above the input
    let siblingLabel = "";
    if (el.previousElementSibling && el.previousElementSibling.textContent) {
      const t = normalizeText(el.previousElementSibling.textContent);
      if (t && t.length <= 80) siblingLabel = t;
    }

    // Walk up to 4 parent wrapper levels to find Meta's field label & +91 dial prefix
    let nearbyText = "";
    let hasAdjacentCountryCode91 = false;
    if (typeof el.closest === "function") {
      let cur = el.parentElement;
      let bestLabel = "";
      for (let depth = 0; depth < 4 && cur; depth++) {
        const txt = normalizeText(cur.textContent);
        if (/\+91\b/.test(txt)) hasAdjacentCountryCode91 = true;
        if (!nearbyText && txt.length <= 220) nearbyText = txt;
        if (!bestLabel) {
          const lblEl = cur.querySelector && cur.querySelector("label");
          if (lblEl && normalizeText(lblEl.textContent)) {
            bestLabel = normalizeText(lblEl.textContent);
          } else {
            const firstLeaf = cur.querySelector && cur.querySelector("span, div");
            if (firstLeaf && firstLeaf !== el && !firstLeaf.contains(el)) {
              const lt = normalizeText(firstLeaf.textContent);
              if (lt && lt.length <= 80) bestLabel = lt;
            }
          }
        }
        cur = cur.parentElement;
      }
      if (!labelText) labelText = bestLabel;
    }

    return {
      id: el.id || "",
      name: el.name || "",
      type: el.type || (el.tagName === "TEXTAREA" ? "textarea" : el.tagName === "SELECT" ? "select" : "text"),
      placeholder: el.placeholder || "",
      ariaLabel: ariaLabel || ariaLabelledBy,
      label: labelText || siblingLabel,
      nearbyText,
      autocomplete: (el.getAttribute && el.getAttribute("autocomplete")) || "",
      hasAdjacentCountryCode91,
    };
  }

  /**
   * Collect all editable visible form controls (excluding our assistant panel and sensitive inputs).
   */
  function collectEditableControls(doc) {
    const scope = getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return [];
    const raw = Array.from(
      scope.querySelectorAll('input, textarea, select, [contenteditable="true"], [role="textbox"]')
    );
    const seen = new Set();
    const controls = [];
    for (const el of raw) {
      if (seen.has(el) || isInsideAssistant(el)) continue;
      const tag = String(el.tagName || "").toUpperCase();
      const t = String(el.type || "text").toLowerCase();
      if (tag === "INPUT" && (t === "file" || t === "checkbox" || t === "radio" || t === "submit" || t === "button" || t === "image")) continue;
      if (!isElementVisible(el)) continue;
      seen.add(el);
      controls.push(el);
    }
    return controls;
  }

  /**
   * Autofill all visible eligible form inputs on the currently open Meta modal/page
   * (works on BOTH Stage 1 Business Info AND Stage 2 BM Verify Security Centre).
   */
  function autofillVisibleFormFields(doc, state) {
    const profile = flattenProfileForAutofill(state);
    const scope = getActiveFormScope(doc);
    const pageText = (scope && scope.innerText) || (doc && doc.body && doc.body.innerText) || "";
    const url = (doc && doc.location && doc.location.href) || "";
    const context = detectMetaPageContext(pageText, url, doc);

    if (context.must_stop_manual) {
      return {
        ok: false,
        guardrail_stopped: true,
        context,
        filled: [],
        missing_in_profile: [],
        skipped: [],
        unmatchedEmptyFields: [],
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
        unmatchedEmptyFields: [],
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
        unmatchedEmptyFields: [],
        message: "Demo sample data is loaded! Do NOT autofill fictional demo data into Meta. Upload your real Udyam PDF first.",
      };
    }

    const controls = collectEditableControls(doc);
    const filled = [];
    const missingMap = new Map();
    const skipped = [];
    const unmatchedEmptyFields = [];

    for (let idx = 0; idx < controls.length; idx++) {
      const el = controls[idx];
      const desc = getFieldDescriptor(el, doc);
      const match = matchProfileValueForFieldDescriptor(desc, profile);
      if (!match) {
        // Record visible empty inputs so the user can assign & fill them in 1 click if Meta hid the label!
        const curVal = normalizeText(el.isContentEditable ? el.textContent : el.value);
        if (!curVal && !isSkippableInputDescriptor(desc)) {
          unmatchedEmptyFields.push({
            index: idx,
            descriptor: desc.label || desc.placeholder || desc.ariaLabel || `Input #${unmatchedEmptyFields.length + 1}`,
          });
        }
        continue;
      }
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

    let message;
    if (filled.length) {
      message = `Autofilled ${filled.length} field(s) from your Udyam PDF. Review every green-highlighted field before clicking Next / Save / Submit.`;
    } else if (unmatchedEmptyFields.length) {
      message = `Found ${unmatchedEmptyFields.length} empty input(s) whose labels Meta hid from the DOM. Use 'Manual Fill Any Input' below to fill them in 1 click!`;
    } else {
      message = "No empty text inputs visible right now. If Security Centre shows 'Start Verification' or radio options (India / Sole Proprietorship / Registered), click the BM Verify action buttons below.";
    }

    return {
      ok: true,
      guardrail_stopped: false,
      context,
      filled,
      missing_in_profile: Array.from(missingMap.values()),
      skipped,
      unmatchedEmptyFields,
      message,
    };
  }

  /**
   * Fill a specific visible input by index with a chosen profile key (for Meta inputs whose labels are hidden).
   */
  function fillInputByIndexWithFieldKey(doc, inputIndex, fieldKey, state) {
    const profile = flattenProfileForAutofill(state);
    const val = profile[fieldKey];
    if (!val) return { ok: false, message: `No value saved for ${fieldKey}.` };
    const controls = collectEditableControls(doc);
    const el = controls[inputIndex];
    if (!el) return { ok: false, message: "Selected input is no longer visible." };
    const ok = setReactInputValue(el, val);
    return ok
      ? { ok: true, message: `Filled ${fieldKey} = ${val} into selected input.` }
      : { ok: false, message: "Could not write to selected input." };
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
   * Attach the user's unmodified original Udyam PDF to Meta's file input (including hidden
   * <input type="file"> styled inside Meta's Upload button!), or highlight Meta's visible Upload button.
   */
  function attachOriginalPdfToVisibleInput(doc, pdfPayload) {
    const scope = getActiveFormScope(doc);
    // IMPORTANT: Meta hides <input type="file"> inside styled Upload buttons (opacity:0 / display:none)!
    // So do NOT filter out visually hidden file inputs — just ignore our own assistant host.
    const allFileInputs = scope && typeof scope.querySelectorAll === "function"
      ? Array.from(scope.querySelectorAll('input[type="file"]')).filter((el) => !isInsideAssistant(el))
      : [];
    const pageText = normalizeText((scope && scope.innerText) || "").toLowerCase();
    const hasScreenshotWarning = /\.(jpg|jpeg|png)\b/.test(pageText);

    if (!pdfPayload || !pdfPayload.base64) {
      return {
        attached: false,
        has_screenshot_warning: hasScreenshotWarning,
        reason: "No original Udyam PDF is stored in the extension yet. Upload your original .pdf in the extension workspace first.",
      };
    }

    const filename = pdfPayload.filename || "udyam_certificate.pdf";

    // Highlight any visible Upload / Add document button on screen as a helpful guide
    const uploadBtns = findVisibleMetaButtons(doc).filter((b) => /upload|add\s+document|choose\s+file|select\s+file/i.test(b.text));
    uploadBtns.forEach((b) => {
      if (b.element && b.element.style) {
        b.element.style.outline = "3px solid #2563eb";
        b.element.style.boxShadow = "0 0 0 4px rgba(37,99,235,0.25)";
      }
    });

    if (!allFileInputs.length) {
      return {
        attached: false,
        has_screenshot_warning: hasScreenshotWarning,
        filename,
        highlighted_upload_buttons: uploadBtns.map((b) => b.text),
        reason: uploadBtns.length
          ? `Highlighted Meta's '${uploadBtns[0].text}' button in blue! Click it in Meta and choose your original unmodified PDF: ${filename}`
          : `No file input found on this screen yet. Open BM Verify → Upload Documents, click 'Upload' in Meta, and choose your original unmodified PDF: ${filename}`,
      };
    }

    try {
      const bytes = base64ToUint8Array(pdfPayload.base64);
      const file = new File([bytes], filename, { type: "application/pdf", lastModified: Date.now() });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = allFileInputs[0];
      input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return {
        attached: true,
        has_screenshot_warning: hasScreenshotWarning,
        filename,
        sha256: pdfPayload.sha256 || "",
        reason: `Attached your original unmodified PDF (${filename}) to Meta's file input! Confirm the preview shows '${filename}' (NOT a .jpg screenshot).`,
      };
    } catch (_err) {
      return {
        attached: false,
        has_screenshot_warning: hasScreenshotWarning,
        filename,
        reason: `Meta requires clicking its Upload button manually. Select your original unmodified PDF: ${filename}`,
      };
    }
  }

  /**
   * Find visible action buttons in Meta Business Suite / Security Centre / BM Verify.
   * Explicitly flags is_final_submit: true for Submit buttons so we NEVER auto-click Submit!
   */
  function findVisibleMetaButtons(doc) {
    const scope = getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return [];
    const els = Array.from(scope.querySelectorAll('button, [role="button"], a[role="button"]'));
    const results = [];
    for (const el of els) {
      if (isInsideAssistant(el) || !isElementVisible(el)) continue;
      const txt = normalizeText(el.innerText || el.textContent || el.getAttribute("aria-label") || "");
      if (!txt || txt.length > 60) continue;
      const isSubmit = /^submit(\s|$)/i.test(txt);
      if (
        isSubmit
        || /start\s+verification|verify\s+business|get\s+started|continue|next|edit\b|upload|my\s+business\s+isn'?t\s+listed|save\b|confirm\b/i.test(txt)
      ) {
        results.push({ text: txt, is_final_submit: isSubmit, element: el });
      }
    }
    return results;
  }

  /**
   * Highlight safe option labels visible on the current Meta screen (Country = India,
   * Business Type = Sole Proprietorship, Registered, My business isn't listed).
   * Optional autoClickOnlySafe: clicks safe radio/option labels ONLY (NEVER clicks Submit!).
   */
  function highlightSafeChoices(doc, state, opts = {}) {
    const autoClick = Boolean(opts.autoClick);
    const profile = flattenProfileForAutofill(state);
    const scope = getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return [];
    const candidates = Array.from(scope.querySelectorAll('label, [role="radio"], [role="option"], [role="menuitemradio"], span, div'));
    const targets = [];

    const pageText = normalizeText((scope && scope.innerText) || "").toLowerCase();
    if (/not\s+yet\s+registered/.test(pageText)) {
      targets.push({ pattern: /^registered$/i, label: "Registered (matches Udyam registration!)" });
    }
    if (/sole\s+proprietorship/.test(pageText)) {
      targets.push({ pattern: /^sole\s+proprietorship$/i, label: "Sole Proprietorship" });
    }
    if (/my\s+business\s+isn'?t\s+listed/.test(pageText)) {
      targets.push({ pattern: /my\s+business\s+isn'?t\s+listed/i, label: "My business isn't listed" });
    }
    if (/country/.test(pageText) && profile.country) {
      targets.push({ pattern: new RegExp(`^${profile.country}$`, "i"), label: profile.country });
    }

    const highlighted = [];
    for (const target of targets) {
      for (const el of candidates) {
        if (isInsideAssistant(el) || !isElementVisible(el)) continue;
        if (el.children && el.children.length > 2) continue;
        const txt = normalizeText(el.textContent);
        if (txt && target.pattern.test(txt)) {
          if (el.style) {
            el.style.outline = "3px solid #f59e0b";
            el.style.backgroundColor = "rgba(245, 158, 11, 0.18)";
            el.style.borderRadius = "6px";
          }
          if (el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
          let clicked = false;
          if (autoClick && typeof el.click === "function") {
            try {
              el.click();
              clicked = true;
            } catch (_e) {}
          }
          highlighted.push({ label: target.label, clicked, element: el });
          break;
        }
      }
    }
    return highlighted;
  }

  /**
   * Audit visible page text on Meta Business Info / BM Verify against the extracted Udyam PDF.
   */
  function auditVisiblePageAgainstProfile(doc, state) {
    const profile = flattenProfileForAutofill(state);
    const scope = getActiveFormScope(doc);
    const pageText = normalizeText((scope && scope.innerText) || "");
    const low = pageText.toLowerCase();
    const findings = [];

    if (!profile.business_name && !profile.udyam_registration_number) {
      return { ok: false, findings: ["Upload your original Udyam PDF first before running a page audit."] };
    }

    if (profile.business_name && !low.includes(profile.business_name.toLowerCase())) {
      findings.push(`Business name '${profile.business_name}' not spotted on this view — click '1-Click Autofill' or check if a different Business Portfolio (e.g. PAINT & PINOT LTD) is selected!`);
    } else if (profile.business_name) {
      findings.push(`✓ Business name '${profile.business_name}' appears on screen.`);
    }

    if (/\bstate\b/.test(low) && /\bindia\b/.test(low) && profile.state && !low.includes(profile.state.toLowerCase())) {
      findings.push(`⚠️ WARNING: State looks like 'INDIA' instead of '${profile.state}' — Meta rejects State='INDIA'! Click 1-Click Autofill to fix.`);
    }

    if (/\.(jpg|jpeg|png)\b/.test(low)) {
      findings.push("⚠️ WARNING: A .jpg/.png screenshot appears on the Upload screen — remove it and attach your original .pdf!");
    }

    if (profile.udyam_registration_number && low.includes(profile.udyam_registration_number.toLowerCase())) {
      findings.push(`✓ Udyam Registration Number '${profile.udyam_registration_number}' appears on screen.`);
    }

    const visibleInputs = collectEditableControls(doc);
    const visibleButtons = findVisibleMetaButtons(doc);
    const visibleFileInputs = scope && scope.querySelectorAll ? scope.querySelectorAll('input[type="file"]').length : 0;
    findings.push(`Detected on screen: ${visibleInputs.length} editable input(s), ${visibleButtons.length} action button(s), ${visibleFileInputs} file upload slot(s).`);

    return { ok: true, findings };
  }

  const api = {
    ASSISTANT_HOST_ID,
    STAGE1_BUSINESS_INFO_URL,
    STAGE2_SECURITY_CENTER_URL,
    SKIP_INPUT_PATTERNS,
    isSkippableInputDescriptor,
    flattenProfileForAutofill,
    getActiveFormScope,
    detectLiveOtpOrCaptcha,
    detectMetaPageContext,
    matchProfileValueForFieldDescriptor,
    setReactInputValue,
    collectEditableControls,
    autofillVisibleFormFields,
    fillInputByIndexWithFieldKey,
    attachOriginalPdfToVisibleInput,
    findVisibleMetaButtons,
    highlightSafeChoices,
    auditVisiblePageAgainstProfile,
  };

  root.BmVerifyAutofillEngine = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
