/**
 * Meta Business Suite (business.facebook.com) Real-World DOM Engine (v3.2.29).
 *
 * Calibrated directly to Meta Business Suite Business Info & Security Centre BM Verify modals:
 *  - Detects Meta centered white modal cards even when Meta omits role="dialog".
 *  - Locates exact "Business details -> Edit" button (avoiding Portfolio Name "Edit").
 *  - Detects active Business Portfolio name to warn if wrong portfolio is selected.
 *  - Overwrites stale/wrong existing values (e.g. State="INDIA", website="yopmail.com", old name/address).
 *  - Handles floating-label Meta inputs, country-code (+91) phone fields, custom dropdown menus
 *    (Country=India, Document type=UDYAM Registration Certificate (MSME), State/City autocomplete),
 *    and custom radio rows (Sole Proprietorship, Registered, My business isn't listed, Text message SMS).
 *  - Attaches unmodified original Udyam .pdf to visually hidden <input type="file"> elements.
 *  - Hard-blocks OTP/CAPTCHA auto-fill and final Submit auto-click at the helper level.
 */

(function (root) {
  "use strict";

  const ASSISTANT_HOST_ID = "bm-verify-autopilot-assistant-v3";
  const STAGE1_BUSINESS_INFO_URL = "https://business.facebook.com/latest/settings/business_info";
  const STAGE2_SECURITY_CENTER_URL = "https://business.facebook.com/latest/settings/security_center";
  const WHATSAPP_ACCOUNTS_URL = "https://business.facebook.com/latest/settings/whatsapp_accounts";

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
    /\bcvv\b/i,
    /one[-\s]?time\s*code/i,
  ];

  function normalizeText(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isInsideAssistant(el) {
    if (!el || typeof el.closest !== "function") return false;
    return Boolean(el.closest(`#${ASSISTANT_HOST_ID}`));
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.disabled || el.readOnly) return false;
    if (el.type === "hidden") return false;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
    if (typeof window !== "undefined" && window.getComputedStyle) {
      try {
        const st = window.getComputedStyle(el);
        if (st && (st.display === "none" || st.visibility === "hidden")) return false;
        if (st && st.opacity === "0") return false;
      } catch (_e) {}
    }
    if (typeof el.getBoundingClientRect === "function") {
      try {
        const rect = el.getBoundingClientRect();
        if (rect && rect.width === 0 && rect.height === 0) return false;
      } catch (_e) {}
    }
    return true;
  }

  function isFinalSubmitButtonText(txt) {
    const t = normalizeText(txt).toLowerCase();
    if (!t) return false;
    return /^(submit\b|submit\s+verification|submit\s+for\s+review|confirm\s+&\s+submit)/i.test(t);
  }

  function isSkippableInputDescriptor(desc) {
    if (!desc) return false;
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
    const tenDigitMobile =
      digitsOnlyPhone.length === 12 && digitsOnlyPhone.startsWith("91")
        ? digitsOnlyPhone.slice(2)
        : digitsOnlyPhone.length === 11 && digitsOnlyPhone.startsWith("0")
          ? digitsOnlyPhone.slice(1)
          : rawMobile;
    const intlPhone =
      digitsOnlyPhone.length === 10 && /^[6-9]\d{9}$/.test(digitsOnlyPhone)
        ? `+91 ${digitsOnlyPhone}`
        : rawMobile;

    const cfg = (state && state.pilot_config) || {};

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
      pilot_config: {
        auto_advance_steps: cfg.auto_advance_steps !== false,
        auto_navigate_stage2: cfg.auto_navigate_stage2 !== false,
        create_whatsapp_before_verify: cfg.create_whatsapp_before_verify !== false,
        overwrite_mismatched_values: cfg.overwrite_mismatched_values !== false,
        registration_status_choice: cfg.registration_status_choice || "Registered",
        verification_method_choice: cfg.verification_method_choice || "Text message (SMS)",
        expected_portfolio_name: normalizeText(cfg.expected_portfolio_name || val("business_portfolio_name")),
      },
    };
  }

  /**
   * Detect the currently open Meta Business Suite modal container, even if Meta omits role="dialog".
   */
  function findActiveMetaModal(doc) {
    if (!doc) return null;
    if (typeof doc.querySelectorAll === "function") {
      const dialogs = Array.from(doc.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter(
        (el) => !isInsideAssistant(el) && isElementVisible(el)
      );
      if (dialogs.length) return dialogs[dialogs.length - 1];
    }
    if (!doc.body || typeof doc.body.querySelectorAll !== "function") return null;

    // Look for visible confirmation code input -> return its modal ancestor
    const inputs = Array.from(doc.body.querySelectorAll("input")).filter(
      (el) => !isInsideAssistant(el) && isElementVisible(el)
    );
    for (const inp of inputs) {
      const ph = normalizeText((inp.placeholder || "") + " " + (inp.getAttribute?.("aria-label") || ""));
      if (/confirmation\s*code|enter\s*code/i.test(ph)) {
        let cur = inp.parentElement;
        for (let i = 0; i < 6 && cur && cur !== doc.body; i++) {
          const txt = normalizeText(cur.innerText || cur.textContent);
          if (/enter\s+the\s+code|confirmation\s+code|resend\s+code/i.test(txt) && txt.length < 700) {
            return cur;
          }
          cur = cur.parentElement;
        }
      }
    }

    // Look for visible modal footer buttons ("Get started", "Next", "Save", "Send text", "Upload")
    const btns = Array.from(doc.body.querySelectorAll('button, [role="button"]')).filter((b) => {
      if (isInsideAssistant(b) || !isElementVisible(b)) return false;
      const t = normalizeText(b.innerText || b.textContent || b.getAttribute?.("aria-label") || "");
      return /^(get\s+started|next|save|save\s+changes|send\s+text|upload|continue)$/i.test(t);
    });

    for (const btn of btns.reverse()) {
      // Walk up to find the compact centered modal container (has heading + button + optional Back)
      let cur = btn.parentElement;
      for (let i = 0; i < 7 && cur && cur !== doc.body; i++) {
        const txt = normalizeText(cur.innerText || cur.textContent);
        if (txt.length >= 15 && txt.length <= 1400) {
          const isBodyWhole = txt.includes("Action needed") && txt.includes("Two-Factor Authentication");
          if (!isBodyWhole && (typeof cur.getBoundingClientRect !== "function" || isElementVisible(cur))) {
            const hasModalSignals =
              /get\s+started|select\s+a\s+country|select\s+your\s+business\s+type|add\s+business\s+details|select\s+your\s+business|verify\s+with\s+a\s+document|upload\s+documents|confirm\s+phone\s+number|enter\s+confirmation\s+code|business\s+details/i.test(
                txt
              );
            if (hasModalSignals) return cur;
          }
        }
        cur = cur.parentElement;
      }
    }

    // Check Upload documents modal even while Next is disabled!
    const allTextEls = Array.from(doc.body.querySelectorAll("h1, h2, h3, h4, span, div")).filter((el) => {
      if (isInsideAssistant(el) || !isElementVisible(el)) return false;
      const t = normalizeText(el.innerText || el.textContent);
      return t === "Upload documents" || t === "Add business details" || t === "Select your business" || t === "Confirm phone number" || t === "Enter confirmation code";
    });
    for (const h of allTextEls) {
      let cur = h.parentElement;
      for (let i = 0; i < 6 && cur && cur !== doc.body; i++) {
        const txt = normalizeText(cur.innerText || cur.textContent);
        if (txt.length >= 30 && txt.length <= 1600 && /back|next|upload|send\s+text/i.test(txt)) {
          return cur;
        }
        cur = cur.parentElement;
      }
    }

    return null;
  }

  function getActiveFormScope(doc) {
    return findBusinessDetailsEditScope(doc) || findActiveMetaModal(doc) || (doc && doc.body) || doc;
  }

  /**
   * Detect active visible OTP or CAPTCHA strictly (ZERO false positives on Security Centre).
   */
  function detectLiveOtpOrCaptcha(doc) {
    if (!doc || typeof doc.querySelector !== "function") return null;
    const captchaIframe = doc.querySelector(
      'iframe[src*="captcha" i], iframe[src*="recaptcha" i], iframe[title*="captcha" i], [id*="recaptcha" i]'
    );
    if (captchaIframe && isElementVisible(captchaIframe) && !isInsideAssistant(captchaIframe)) {
      return "captcha";
    }
    const otpInput = doc.querySelector(
      'input[autocomplete="one-time-code"], input[name*="confirmation_code" i], input[name*="otp" i]'
    );
    if (otpInput && isElementVisible(otpInput) && !isInsideAssistant(otpInput)) {
      return "otp";
    }
    const bodyInputs = doc.body && typeof doc.body.querySelectorAll === "function" ? doc.body.querySelectorAll("input") : [];
    for (const inp of bodyInputs) {
      if (isInsideAssistant(inp) || !isElementVisible(inp)) continue;
      const desc = getFieldDescriptor(inp, doc);
      if (/confirmation\s*code/i.test([desc.label, desc.placeholder, desc.ariaLabel].join(" "))) {
        return "otp";
      }
    }
    return null;
  }

  /**
   * Identify the exact Meta Business Suite screen (matches ALL 11 BM Verify modals + Business Info!).
   */
  function detectMetaPageContext(pageText, url, doc) {
    const modal = doc ? findActiveMetaModal(doc) : null;
    const modalText = modal ? normalizeText(modal.innerText || modal.textContent) : "";
    const text = normalizeText(modalText || pageText).toLowerCase();
    const fullPageText = normalizeText(pageText).toLowerCase();
    const lowUrl = String(url || "").toLowerCase();
    const liveBlock = doc ? detectLiveOtpOrCaptcha(doc) : null;

    const combinedStopText = normalizeText([modalText, fullPageText].filter(Boolean).join(" ")).toLowerCase();

    // HARD STOP 1: Enter confirmation code (OTP) — screenshot 01-36-51
    if (
      liveBlock === "otp" ||
      (/enter\s+confirmation\s+code|enter\s+the\s+code(\s+we\s+sent)?|confirmation\s+code/.test(combinedStopText) &&
        /resend\s+code|we\s+sent\s+to|code\s+sent\s+to|sent\s+to/.test(combinedStopText))
    ) {
      return {
        stage: 2,
        screen_id: "otp_enter_code",
        type: "otp_verification",
        title: "Stage 2 (BM Verify) — Enter SMS Confirmation Code",
        must_stop_manual: true,
        manual_kind: "otp",
        can_autofill: false,
        guide: "Meta sent a confirmation code. Auto-Pilot paused for you — type the code manually in Meta and click Next. Auto-Pilot will resume right after.",
      };
    }

    // HARD STOP 2: Active CAPTCHA challenge
    if (liveBlock === "captcha" || /solve\s+this\s+(?:re)?captcha|i'?m\s+not\s+a\s+robot|\b(?:re)?captcha\b|verify\s+(that\s+)?you(\s+are|'re)\s+human/.test(combinedStopText)) {
      return {
        stage: 2,
        screen_id: "captcha_challenge",
        type: "captcha_detected",
        title: "Stage 2 (BM Verify) — CAPTCHA Detected",
        must_stop_manual: true,
        manual_kind: "captcha",
        can_autofill: false,
        guide: "Meta showed a CAPTCHA challenge. Auto-Pilot paused for you — solve it manually in Meta and Auto-Pilot will resume.",
      };
    }

    // 1. Verify <Portfolio> Welcome Modal (screenshot 01-33-36)
    if (/what'?s\s+involved/.test(text) && /verify\s+business\s+details/.test(text) && /get\s+started/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_welcome",
        type: "verification_welcome",
        title: "Stage 2 (BM Verify) — Start Verification",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Welcome screen for Meta Business Verification. Auto-Pilot clicks 'Get started'.",
      };
    }

    // 2. Select a country (screenshot 01-33-43)
    if (/select\s+a\s+country/.test(text) && /location\s+of\s+the\s+organi[sz]ation/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_country",
        type: "verification_country",
        title: "Stage 2 (BM Verify) — Select Country",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Confirm Country = India and continue.",
      };
    }

    // 3. Select your business type — Sole Proprietorship (screenshot 01-33-49)
    if (/what\s+type\s+of\s+business\s+is\s+this/.test(text) && /sole\s+proprietorship/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_business_type",
        type: "verification_business_type",
        title: "Stage 2 (BM Verify) — Business Type",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Select Business Type = Sole Proprietorship and continue.",
      };
    }

    // 4. Is your business officially registered? (screenshot 01-33-54)
    if (/is\s+your\s+business\s+officially\s+registered/.test(text) && /not\s+yet\s+registered/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_registration_status",
        type: "verification_status",
        title: "Stage 2 (BM Verify) — Registration Status",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Select registration status as chosen in dashboard Step 2 (default 'Registered' — matches the Udyam certificate uploaded in the document step; helps verification approval) and continue.",
      };
    }

    // 5. Add business details — Address step (screenshot 01-34-44)
    if (/add\s+business\s+details/.test(text) && /street\s+address/.test(text) && /pin\s*code/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_address",
        type: "verification_address",
        title: "Stage 2 (BM Verify) — Business Address",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Fill Street address, Town/city, State (never INDIA), and PIN code from your Udyam PDF.",
      };
    }

    // 6. Add business details — Contact information (Phone + Website, screenshot 01-34-51)
    if (/add\s+business\s+details/.test(text) && /contact\s+information/.test(text) && /website/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_contact",
        type: "verification_contact",
        title: "Stage 2 (BM Verify) — Phone & Website",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Fill +91 phone number and genuine HTTPS business website.",
      };
    }

    // 7. Add business details — Tax ID & Business Name (screenshot 01-34-37)
    if (/add\s+business\s+details/.test(text) && /(tax\s*id|registration\s+number)/.test(text) && /business\s+name/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_identity",
        type: "verification_details",
        title: "Stage 2 (BM Verify) — Registration No. & Business Name",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Overwrite Registration Number and Business Name with exact Udyam PDF details.",
      };
    }

    // 8. Select your business — public records search (screenshot 01-35-46)
    if (/select\s+your\s+business/.test(text) && /my\s+business\s+isn'?t\s+listed/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_business_picker",
        type: "verification_business_picker",
        title: "Stage 2 (BM Verify) — Select Your Business",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Match against Udyam PDF — if not listed accurately, selects 'My business isn't listed'.",
      };
    }

    // 9. Verify with a document and connection check (screenshot 01-35-54)
    if (/verify\s+with\s+a\s+document\s+and\s+connection\s+check/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_method",
        type: "verification_method",
        title: "Stage 2 (BM Verify) — Verification Method",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Selects Text message (SMS) and continues to document upload.",
      };
    }

    // 10. Upload documents (screenshots 01-36-04 & 01-36-20)
    if (/upload\s+documents/.test(text) && /(verify\s+legal\s+business\s+name|select\s+a\s+document\s+type)/.test(text)) {
      const hasImageWarning = /\.(jpg|jpeg|png)\b/.test(text);
      const hasPhoneSection = /verify\s+phone\s+number/.test(text);
      return {
        stage: 2,
        screen_id: "bm_verify_upload_docs",
        type: "document_upload",
        title: "Stage 2 (BM Verify) — Upload Original Udyam PDF",
        must_stop_manual: false,
        can_autofill: true,
        can_attach_pdf: true,
        has_screenshot_warning: hasImageWarning,
        has_phone_section: hasPhoneSection,
        guide: hasImageWarning
          ? "A .jpg/.png screenshot is currently attached in Meta — remove it so your original Udyam .pdf can be attached."
          : "Select 'UDYAM Registration Certificate (MSME)' and attach your original unmodified Udyam .pdf.",
      };
    }

    // 11. Confirm phone number -> Send text (screenshot 01-36-37)
    if (/confirm\s+phone\s+number/.test(text) && /send\s+text/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_send_sms",
        type: "send_sms_confirm",
        title: "Stage 2 (BM Verify) — Confirm Phone & Send Code",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Click 'Send text' in Meta to receive the SMS confirmation code, then enter the code manually.",
      };
    }

    // 12. Final Submit Review Screen (HARD MANUAL APPROVAL GATE)
    if (/submit\s+verification|submit\s+for\s+review|review\s+your\s+information|review\s+and\s+submit/.test(text)) {
      return {
        stage: 2,
        screen_id: "bm_verify_final_submit",
        type: "final_submit_review",
        title: "Stage 2 (BM Verify) — Final Review Before Submit",
        must_stop_manual: false,
        can_autofill: true,
        must_confirm_manual_submit: true,
        guide: "STOP & REVIEW: Check every detail against your Udyam PDF, then click 'Approve & Submit' below or Submit manually in Meta.",
      };
    }

    // 13. Security Center Main Page (screenshot 01-33-22)
    //     NO status guessing (removed per user report): the word "verified"
    //     somewhere on this busy page previously made Auto-Pilot claim
    //     "already verified / submitted" while Meta was offering a Continue
    //     button. Now the screen is only recognised; the pilot taps the
    //     PRIMARY (blue) button Meta actually shows — "Start verification",
    //     "Continue", or any other primary blue action (see
    //     findPrimaryMetaButton).
    // URL-FIRST page routing (user guidance): the settings URL decides which
    // page we are on — page text is a busy soup (the Business Info page shows
    // "Security Centre" nav + "Business verification status", which previously
    // misdetected it as Stage 2 and stopped the Fill pilot instantly).
    if (/whatsapp/i.test(text) && /create\s+(a\s+)?(new\s+)?whatsapp|display\s+name/.test(text)) {
      return {
        stage: 1,
        screen_id: "whatsapp_create_dialog",
        type: "whatsapp_creation",
        title: "Stage 1.5 — Create WhatsApp Business Account",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Creates the WhatsApp Business account with your business name, Professional Services category and 'Display name only'; any code/CAPTCHA step stays manual.",
      };
    }
    if (/business_info/.test(lowUrl)) {
      return {
        stage: 1,
        screen_id: "business_info_page",
        type: "business_portfolio_info",
        title: "Stage 1 — Business Info Page",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Auto-Pilot opens Business details -> Edit, fills exact Udyam PDF details, and saves.",
      };
    }
    if (/whatsapp_accounts/.test(lowUrl)) {
      return {
        stage: 1,
        screen_id: "whatsapp_accounts",
        type: "whatsapp_creation",
        title: "WhatsApp Business Accounts",
        must_stop_manual: false,
        can_autofill: true,
        guide: "WhatsApp Business Account page.",
      };
    }
    if (/security_center/.test(lowUrl)) {
      return {
        stage: 2,
        screen_id: "security_center_home",
        type: "security_center",
        title: "Stage 2 — Security Centre (BM Verify)",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Auto-Pilot clicks the primary blue button Meta shows here — 'Start verification', 'Continue', or the next blue action button.",
      };
    }
    // Text fallbacks below run only on URLs carrying none of the settings
    // path names above (redirects / other Business Suite surfaces).
    if (/security\s+cent(er|re)/.test(fullPageText) && /start\s+verification|business\s+verification|couldn'?t\s+be\s+verified|continue/.test(fullPageText)) {
      return {
        stage: 2,
        screen_id: "security_center_home",
        type: "security_center",
        title: "Stage 2 — Security Centre (BM Verify)",
        must_stop_manual: false,
        can_autofill: true,
        guide:
          "Auto-Pilot clicks the primary blue button Meta shows here — 'Start verification', 'Continue', or the next blue action button.",
      };
    }

    // 13b. WhatsApp creation dialog (opened from WhatsApp accounts page)
    if (/whatsapp/i.test(text) && /create\s+(a\s+)?(new\s+)?whatsapp|display\s+name/.test(text)) {
      return {
        stage: 1,
        screen_id: "whatsapp_create_dialog",
        type: "whatsapp_creation",
        title: "Stage 1.5 — Create WhatsApp Business Account",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Creates the WhatsApp Business account with your business name, Professional Services category and 'Display name only'; any code/CAPTCHA step stays manual.",
      };
    }

    // 14. WhatsApp Accounts Page (screenshot 01-32-11)
    if (/whatsapp_accounts/.test(lowUrl)) {
      return {
        stage: 1,
        screen_id: "whatsapp_accounts",
        type: "whatsapp_creation",
        title: "WhatsApp Business Accounts",
        must_stop_manual: false,
        can_autofill: true,
        guide: "WhatsApp Business Account page.",
      };
    }

    // 15. Stage 1 — Business Info Page (screenshot 01-32-00)
    if (/business_info/.test(lowUrl) || /business\s+portfolio\s+info/.test(text) || (/business\s+details/.test(text) && /legal\s+business\s+name/.test(text))) {
      return {
        stage: 1,
        screen_id: "business_info_page",
        type: "business_portfolio_info",
        title: "Stage 1 — Business Info Page",
        must_stop_manual: false,
        can_autofill: true,
        guide: "Auto-Pilot opens Business details -> Edit, fills exact Udyam PDF details, and saves.",
      };
    }

    return {
      stage: /security|verif/.test(lowUrl) ? 2 : 1,
      screen_id: "general_meta",
      type: /security|verif/.test(lowUrl) ? "security_center" : "business_portfolio_info",
      title: /security|verif/.test(lowUrl) ? "Stage 2 — BM Verify" : "Meta Business Suite",
      must_stop_manual: false,
      can_autofill: true,
      guide: "Auto-Pilot is ready on this Meta Business Suite screen.",
    };
  }

  /**
   * Detect currently displayed Business Portfolio Name on Business Info page (screenshot 01-32-00).
   */
  function detectActivePortfolioName(doc) {
    if (!doc || !doc.body) return "";
    const clean = (raw) => {
      let n = normalizeText(raw || "");
      // Page-text junk ka tail asal naam hota hai: "…Permanently delete
      // business Manu Agency" → "Manu Agency"; heading prefix bhi hatao.
      n = n.replace(/^.*\bdelete\s+business\s+/i, "");
      n = n.replace(/^(business\s+portfolio\s+info|business\s+details|settings)\s+/i, "");
      n = normalizeText(n);
      if (!n || n.length > 60 || /permanently\s+delete|\bdelete\s+business\b|portfolio\s+info/i.test(n)) return "";
      return n;
    };
    try {
      const lines = String(doc.body.innerText || "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
      const idx = lines.findIndex((l) => /business\s+portfolio\s+id\s*:/i.test(l));
      if (idx > 0) {
        const c = clean(lines[idx - 1]);
        if (c) return c;
      }
    } catch (_e) {}
    const text = normalizeText(doc.body.innerText || "");
    const m = text.match(/([A-Z0-9 &.,'-]{2,80})\s+Business\s+portfolio\s+ID\s*:/i);
    if (m && m[1]) {
      const c2 = clean(m[1]);
      if (c2) return c2;
      return clean(String(m[1]).split(/\s+/).slice(-4).join(" "));
    }
    return "";
  }

  /**
   * Scan the logged-in Meta session for Business Portfolios (BMs):
   *  - current portfolio from the URL business_id + header name;
   *  - candidate portfolios from business_id links on the page and from the
   *    portfolio-switcher menu (opened best-effort when needed — selecting
   *    nothing, Escape closes it again).
   * Returns { current: {name,id,source}|null, candidates: [{name,id,source}] }.
   * The caller (background/dashboard) stores + lets the user pick which
   * portfolio all further work targets.
   */
  /** True jab element asal me upar (topmost) ho apne center point par —
   *  coordinate taps tabhi safe hain. elementFromPoint na mile to true
   *  (purana vyavhaar; harness/edge cases me tap fail nahi hoga). */
  function isElementTopmostAtCenter(doc, el) {
    try {
      if (!doc || !el || typeof el.getBoundingClientRect !== "function" || typeof doc.elementFromPoint !== "function") return true;
      const r = el.getBoundingClientRect();
      if (!r || !r.width) return true;
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      const hit = doc.elementFromPoint(x, y);
      if (!hit) return true;
      return hit === el || (typeof el.contains === "function" && el.contains(hit)) || (typeof hit.contains === "function" && hit.contains(el));
    } catch (_e) {
      return true;
    }
  }

  // ---- BM access-token + Graph businesses (v3.2.29) ----
  // Dusre working extension (FB Ads Manager Suite) se liya gaya asli tareeka:
  // Business Suite / Ads Manager pages ke HTML me embedded EAA* access token
  // regex se milta hai; usi token se Graph API GET /me/businesses saare BMs
  // (id + name + verification_status) deta hai — switcher tap kiye BINA, temp
  // tab kiye BINA. Token SIRF scan ke dauran memory me rehta hai; kabhi
  // store/save nahi hota. Template/boilerplate token patterns hi match hote
  // hain (EAA prefix + >=60 chars), varna "" laut ta hai.
  function parseBmAccessTokenFromHtml(html) {
    const s = String(html || "");
    if (!s) return "";
    const patterns = [
      /"access_token"\s*:\s*"(EAA[A-Za-z0-9]{40,})"/,
      /window\.__accessToken\s*=\s*"(EAA[A-Za-z0-9]{40,})"/,
      /"accessToken"\s*:\s*"(EAA[A-Za-z0-9]{40,})"/,
      /EAAB[A-Za-z0-9]{60,}/,
      /EAAG[A-Za-z0-9]{60,}/,
      /EAAD[A-Za-z0-9]{60,}/,
      /EAAI[A-Za-z0-9]{60,}/,
    ];
    for (const re of patterns) {
      const m = s.match(re);
      const tok = m ? m[1] || m[0] : "";
      if (tok && tok.startsWith("EAA") && tok.length >= 60) return tok;
    }
    return "";
  }

  function extractBmAccessTokenFromDoc(doc) {
    try {
      let budget = 2500000;
      const parts = [];
      try {
        const scripts = Array.from(doc.body.querySelectorAll("script")).slice(0, 120);
        for (const sc of scripts) {
          const txt = String(sc.textContent || "");
          if (!txt) continue;
          parts.push(txt.slice(0, Math.max(0, budget)));
          budget -= txt.length;
          if (budget <= 0) break;
        }
      } catch (_e) {}
      const tok1 = parseBmAccessTokenFromHtml(parts.join("\n"));
      if (tok1) return tok1;
      try {
        const de = doc.documentElement;
        if (de && typeof de.innerHTML === "string" && de.innerHTML) {
          const tok2 = parseBmAccessTokenFromHtml(de.innerHTML.slice(0, 2500000));
          if (tok2) return tok2;
        }
      } catch (_e) {}
      try {
        if (doc.body && typeof doc.body.innerHTML === "string" && doc.body.innerHTML) {
          const tok3 = parseBmAccessTokenFromHtml(doc.body.innerHTML.slice(0, 2500000));
          if (tok3) return tok3;
        }
      } catch (_e) {}
      return "";
    } catch (_e) {
      return "";
    }
  }

  // Graph /me/businesses response -> scan candidates (id validated, dedupe).
  function normalizeGraphBusinesses(list) {
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      const id = String((raw && raw.id) || "").replace(/\D/g, "");
      if (!id || id.length < 5 || id.length > 25 || seen.has(id)) continue;
      seen.add(id);
      out.push({
        name: normalizeText((raw && raw.name) || "").slice(0, 120),
        id,
        source: "graph",
        verification_status: String((raw && raw.verification_status) || "").trim().slice(0, 30),
      });
    }
    return out;
  }

  async function scanBusinessPortfolios(doc) {
    const result = { current: null, candidates: [], nameHints: [], dangerPopup: false, bmToken: "" };
    if (!doc || !doc.body || typeof doc.body.querySelectorAll !== "function") return result;
    const idFromText = (u) => {
      const m = String(u || "").match(/[?&]business_id=(\d{5,25})/);
      return m ? m[1] : "";
    };
    const byId = new Map();
    const hintSet = new Set();
    const BLOCK_NAMES = new Set(["", "settings", "business settings", "meta business suite", "business portfolio", "select portfolio", "switch portfolio", "search settings", "home", "menu", "create", "add portfolio", "create portfolio"]);
    const add = (rawName, idRaw, source) => {
      const id = String(idRaw || "").replace(/\D/g, "");
      if (!id || id.length < 5 || id.length > 25) return;
      let name = normalizeText(rawName || "");
      name = name.replace(/^.*\bdelete\s+business\s+/i, "");
      name = name.replace(/^(business\s+portfolio\s+info\s+)+/i, "");
      if (/permanently\s+delete/i.test(name)) name = "";
      if (id) name = normalizeText(name.split(id).join(" "));
      name = normalizeText(name.replace(/business\s+portfolio\s+id\s*:?/gi, " ").replace(/\bID\s*[:#]?\s*\d{5,}\b/gi, " "));
      const firstSeg = name.split(/[|·•]/).map((s) => s.trim()).filter(Boolean)[0] || name;
      name = firstSeg.length > 80 ? firstSeg.slice(0, 80).trim() : firstSeg;
      const prev = byId.get(id);
      if (prev) {
        if (!prev.name && name && !BLOCK_NAMES.has(name.toLowerCase())) prev.name = name;
        return;
      }
      byId.set(id, { name: BLOCK_NAMES.has(name.toLowerCase()) || /^\d+$/.test(name) ? "" : name, id, source });
    };
    const collectLinks = () => {
      try {
        Array.from(doc.body.querySelectorAll("a[href]")).forEach((a) => {
          const href = a.getAttribute && a.getAttribute("href");
          const bid = idFromText(href || "");
          if (bid) add(normalizeText(a.innerText || a.textContent || ""), bid, "link");
        });
      } catch (_e) {}
    };
    const collectMenuItems = () => {
      try {
        const els = Array.from(
          doc.body.querySelectorAll('[role="option"], [role="menuitem"], [role="listbox"] div, [role="listbox"] li, li, button, a')
        ).filter((el) => !isInsideAssistant(el) && isElementVisible(el));
        for (const el of els) {
          const txt = normalizeText(el.innerText || el.textContent || "");
          if (!txt || txt.length > 220) continue;
          let id = "";
          const href = el.getAttribute && el.getAttribute("href");
          if (href) id = idFromText(href);
          if (!id) {
            const m = txt.match(/\b(\d{10,25})\b/);
            if (m) id = m[1];
          }
          if (!id) {
            try {
              const inner = el.querySelector && el.querySelector('a[href*="business_id"]');
              if (inner) id = idFromText(inner.getAttribute("href") || "");
            } catch (_e) {}
          }
          if (!id && el.getAttribute) {
            const dv = String(el.getAttribute("data-business-id") || el.getAttribute("data-business_id") || el.getAttribute("data-id") || "").replace(/\D/g, "");
            if (/^\d{10,25}$/.test(dv)) id = dv;
          }
          if (id) {
            add(txt, id, "menu");
          } else {
            // Naam-hint: switcher menu ke andar bina ID wala item — naam yaad
            // rakho taaki UI dikha sake ("iska naam mila, BM ID manually add
            // karo"). Sirf menu/listbox ke andar wale items, page ke buttons
            // nahi; current portfolio ka naam hint nahi banta.
            try {
              const role = String((el.getAttribute && el.getAttribute("role")) || "").toLowerCase();
              const inMenu =
                typeof el.closest === "function" && el.closest('[role="listbox"], [role="menu"]');
              if ((inMenu || role === "option" || role === "menuitem") && txt.length >= 2 && txt.length <= 60) {
                const nm = normalizeText(txt.replace(/\bID\s*[:#]?\s*\d{5,}\b/gi, " ")).trim();
                const lowNm = nm.toLowerCase();
                if (
                  nm &&
                  !BLOCK_NAMES.has(lowNm) &&
                  !/^\d+$/.test(nm) &&
                  !/^(create|add|new|see all|view all|switch|select|manage)\b/i.test(lowNm) &&
                  !(curName && lowNm === String(curName).toLowerCase())
                ) {
                  hintSet.add(nm.slice(0, 80));
                }
              }
            } catch (_e) {}
          }
        }
      } catch (_e) {}
    };
    // Tagda harvest #1: kisi bhi element ke attrs me business_id ho to naam
    // usi element ke text/aria/title se — sirf <a href> kaafi nahi hota.
    const collectAttrHarvest = () => {
      try {
        const els = Array.from(doc.body.querySelectorAll("[data-business-id], [data-business_id], [href]")).slice(0, 4000);
        for (const el of els) {
          if (isInsideAssistant(el)) continue;
          let bid = "";
          const href = el.getAttribute && el.getAttribute("href");
          if (href) bid = idFromText(href);
          if (!bid && el.getAttribute) {
            const dv = String(el.getAttribute("data-business-id") || el.getAttribute("data-business_id") || "").replace(/\D/g, "");
            if (/^\d{5,25}$/.test(dv)) bid = dv;
          }
          if (!bid) continue;
          let nm = normalizeText([el.innerText || el.textContent, el.getAttribute?.("aria-label"), el.getAttribute?.("title")].filter(Boolean).join(" "));
          if (nm.length > 220) nm = "";
          add(nm, bid, "attr");
        }
      } catch (_e) {}
    };
    // Tagda harvest #2: page ke <script> JSON blobs me chhupe portfolios —
    // business_id ke aas-paas (400 chars) sabse nazdeek "name" jodi banti hai.
    const collectScriptHarvest = () => {
      try {
        const scripts = Array.from(doc.body.querySelectorAll("script")).slice(0, 80);
        let budget = 4000000;
        for (const sc of scripts) {
          const txt = String(sc.textContent || "");
          if (!txt || budget <= 0) continue;
          budget -= txt.length;
          const slice = txt.slice(0, Math.max(0, budget));
          const idRe = /"(?:business_id|businessId)"\s*:\s*"?(\d{10,25})"?/g;
          let m;
          while ((m = idRe.exec(slice))) {
            const bid = m[1];
            const win0 = Math.max(0, m.index - 400);
            const win1 = Math.min(slice.length, m.index + m[0].length + 400);
            const win = slice.slice(win0, win1);
            let nm = "";
            let bestDist = Infinity;
            const nameRe = /"(?:name|business_name|businessName)"\s*:\s*"([^"\n]{2,80})"/g;
            let nm2;
            while ((nm2 = nameRe.exec(win))) {
              const dist = Math.abs(win0 + nm2.index - m.index);
              if (dist < bestDist) { bestDist = dist; nm = nm2[1]; }
            }
            add(nm, bid, "script");
          }
        }
      } catch (_e) {}
    };
    // Tagda harvest #3: React props probe — switcher/header elements par
    // __reactProps me portfolio objects (id+name) chhupe hote hain jo
    // virtualized menu render hi nahi karta. Bounded walk, sab guarded.
    const collectReactPropsHarvest = () => {
      try {
        const roots = Array.from(doc.body.querySelectorAll('[aria-haspopup], [role="menu"], [role="listbox"], [role="button"]'))
          .filter((el) => !isInsideAssistant(el))
          .slice(0, 120);
        const seenObj = new Set();
        let budget = 6000;
        const visit = (val, depth, nmCtx) => {
          if (budget-- <= 0 || val == null || depth > 4) return;
          const t = typeof val;
          if (t !== "object") return;
          if (seenObj.has(val)) return;
          seenObj.add(val);
          if (Array.isArray(val)) {
            for (let i = 0; i < Math.min(val.length, 60); i++) visit(val[i], depth + 1, nmCtx);
            return;
          }
          let idHere = "";
          let nameHere = "";
          const keys = Object.keys(val).slice(0, 60);
          for (const k of keys) {
            const v = val[k];
            if ((k === "business_id" || k === "businessId" || k === "id") && (typeof v === "string" || typeof v === "number")) {
              const dv = String(v).replace(/\D/g, "");
              if (/^\d{10,25}$/.test(dv)) idHere = dv;
            } else if ((k === "name" || k === "title" || k === "business_name") && typeof v === "string" && v.length >= 2 && v.length <= 80) {
              nameHere = v;
            }
          }
          if (idHere) add(nameHere || nmCtx || "", idHere, "reactprops");
          for (const k of keys) {
            const v = val[k];
            if (v && typeof v === "object") visit(v, depth + 1, nameHere || nmCtx);
          }
        };
        for (const el of roots) {
          if (budget <= 0) break;
          let props = null;
          try {
            const pk = Object.keys(el).find((k) => k.startsWith("__reactProps"));
            if (pk) props = el[pk];
          } catch (_e) {}
          if (props) visit(props, 0, "");
        }
      } catch (_e) {}
    };
    // Tagda harvest #4 (v3.2.29): cookies + web storage se business IDs —
    // switcher tap kiye BINA. document.cookie me readable business cookies,
    // local/session storage ke values me business_id patterns (JSON ho ya
    // URL-style); naam aas-paas ke "name" field se pair hota hai. Sirf ID
    // mile to bhi candidate banta hai (Dashboard me "BM ID <id>" dikhega,
    // us portfolio ka page khulte hi naam auto-pair ho jayega). c_user
    // jaise dusre cookies intentionally match nahi hote (regex me
    // "business" prefix lazmi hai).
    const collectCookieStorageHarvest = () => {
      const idRe = /business[_-]?id["']?\s*[:=]\s*"?(\d{10,25})/gi;
      const nameRe = /"(?:name|business_name|businessName)"\s*:\s*"([^"\n]{2,80})"/g;
      const scanText = (rawText, source) => {
        const txt = String(rawText || "").slice(0, 200000);
        if (!txt) return;
        idRe.lastIndex = 0;
        let m;
        while ((m = idRe.exec(txt))) {
          const bid = m[1];
          let nm = "";
          try {
            const win0 = Math.max(0, m.index - 400);
            const win1 = Math.min(txt.length, m.index + m[0].length + 400);
            const win = txt.slice(win0, win1);
            nameRe.lastIndex = 0;
            let nm2;
            let bestDist = Infinity;
            while ((nm2 = nameRe.exec(win))) {
              const dist = Math.abs(win0 + nm2.index - m.index);
              if (dist < bestDist) { bestDist = dist; nm = nm2[1]; }
            }
          } catch (_e) {}
          add(nm, bid, source);
        }
      };
      try {
        const cookieStr = String((doc && doc.cookie) || "");
        if (cookieStr) {
          scanText(cookieStr, "cookie");
          try {
            const dec = decodeURIComponent(cookieStr);
            if (dec !== cookieStr) scanText(dec, "cookie");
          } catch (_e) {}
        }
      } catch (_e) {}
      const storages = [];
      try {
        const dv = doc && doc.defaultView;
        if (dv) {
          if (dv.localStorage) storages.push(["localStorage", dv.localStorage]);
          if (dv.sessionStorage) storages.push(["sessionStorage", dv.sessionStorage]);
        }
      } catch (_e) {}
      try {
        if (typeof localStorage !== "undefined" && !storages.some((s) => s[1] === localStorage)) storages.push(["localStorage", localStorage]);
        if (typeof sessionStorage !== "undefined" && !storages.some((s) => s[1] === sessionStorage)) storages.push(["sessionStorage", sessionStorage]);
      } catch (_e) {}
      for (const [kind, store] of storages) {
        if (!store) continue;
        try {
          const keys = [];
          if (typeof store.length === "number" && typeof store.key === "function") {
            const len = Math.min(store.length, 300);
            for (let i = 0; i < len; i++) {
              const k = store.key(i);
              if (k) keys.push(k);
            }
          } else if (typeof Object.keys === "function") {
            keys.push(...Object.keys(store).slice(0, 300));
          }
          for (const k of keys) {
            let v = null;
            try { v = typeof store.getItem === "function" ? store.getItem(k) : store[k]; } catch (_e) {}
            try {
              const dv0 = String(v == null ? "" : v).trim();
              if (/business|portfolio/i.test(String(k)) && /^\d{10,25}$/.test(dv0)) add("", dv0, "storagekey");
            } catch (_e) {}
            if (v && String(v).length >= 8) scanText(String(v), kind === "localStorage" ? "localstorage" : "sessionstorage");
          }
        } catch (_e) {}
      }
    };
    // Tagda harvest #5 (v3.2.29): React FIBER memoizedProps deep walk.
    // Live screenshot (Satyam/Dinesh/Hazel switcher): menu items par sirf
    // naam + "0 business assets" dikhta hai — IDs DOM text/attrs me nahi
    // hote, lekin item components ke fiber props me business object
    // ({id, name}) zaroor hota hai (isi se list render hoti hai). Hum menu
    // scope ke elements (aur option/radio/menuitem fallbacks) ke fibers ki
    // return-chain upar tak walk karke memoizedProps/pendingProps me
    // business_id-ish keys + naam-pair dhoondte hain. Bounded + cycle-safe;
    // generic id+name pairs tabhi liye jate hain jab context business/
    // portfolio ho (accounts/pages/assets wale contexts excluded) taaki
    // ad-account/page IDs BM candidate na ban jayein.
    const collectReactFiberHarvest = () => {
      try {
        const seenObj = new Set();
        let budget = 40000;
        const isBizIdKey = (k) => /^(business_?id|businessid|biz_?id|bm_?id|portfolio_?id)$/i.test(String(k || ""));
        const isGenIdKey = (k) => String(k || "") === "id";
        const isNameKey = (k) => /^(name|title|label|business_name|businessname|display_name|displayname)$/i.test(String(k || ""));
        const visit = (val, depth, ctxKey) => {
          if (budget-- <= 0 || val == null || depth > 5) return;
          if (typeof val !== "object") return;
          if (seenObj.has(val)) return;
          seenObj.add(val);
          const ctxStr = String(ctxKey || "");
          const ctxBiz = /business|portfolio/i.test(ctxStr);
          const ctxBad = /account|asset|page|user|profile/i.test(ctxStr) && !ctxBiz;
          if (Array.isArray(val)) {
            for (let i = 0; i < Math.min(val.length, 80); i++) visit(val[i], depth + 1, ctxKey);
            return;
          }
          let explicitId = "";
          let genericId = "";
          let nm = "";
          let ownBiz = ctxBiz;
          const keys = Object.keys(val).slice(0, 80);
          for (const k of keys) {
            const v = val[k];
            if ((typeof v === "string" || typeof v === "number")) {
              const dv = String(v).replace(/\D/g, "");
              if (isBizIdKey(k) && /^\d{10,25}$/.test(dv)) explicitId = dv;
              else if (isGenIdKey(k) && /^\d{13,20}$/.test(dv)) genericId = dv;
              if (!nm && isNameKey(k) && typeof v === "string" && v.length >= 2 && v.length <= 80) nm = v;
            }
            if (/business|portfolio/i.test(k)) ownBiz = true;
          }
          if (explicitId) add(nm, explicitId, "reactfiber");
          else if (genericId && nm && ownBiz && !ctxBad) add(nm, genericId, "reactfiber");
          for (const k of keys) {
            const v = val[k];
            if (v && typeof v === "object") visit(v, depth + 1, k);
          }
        };
        const visitFiber = (fiber) => {
          let f = fiber;
          let hops = 0;
          while (f && hops++ < 14 && budget > 0) {
            try { if (f.memoizedProps) visit(f.memoizedProps, 0, ""); } catch (_e) {}
            try { if (f.pendingProps && f.pendingProps !== f.memoizedProps) visit(f.pendingProps, 0, ""); } catch (_e) {}
            try { f = f.return; } catch (_e) { break; }
          }
        };
        const roots = [];
        const seenEl = new Set();
        const pushEl = (el) => { if (el && !seenEl.has(el)) { seenEl.add(el); roots.push(el); } };
        try {
          const menus = Array.from(doc.body.querySelectorAll('[role="listbox"], [role="menu"], [role="dialog"], [aria-modal="true"]'))
            .filter((el) => !isInsideAssistant(el))
            .slice(0, 6);
          for (const m of menus) {
            pushEl(m);
            try {
              for (const d of Array.from(m.querySelectorAll('[role="option"], [role="radio"], [role="menuitem"], li, div, span, button')).slice(0, 500)) pushEl(d);
            } catch (_e) {}
          }
        } catch (_e) {}
        try {
          for (const el of Array.from(doc.body.querySelectorAll('[role="option"], [role="radio"], [role="menuitem"], [aria-haspopup]')).slice(0, 300)) pushEl(el);
        } catch (_e) {}
        for (const el of roots) {
          if (budget <= 0) break;
          try {
            for (const k of Object.keys(el)) {
              if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) visitFiber(el[k]);
              else if (k.startsWith("__reactProps$")) visit(el[k], 0, "");
            }
          } catch (_e) {}
        }
      } catch (_e) {}
    };
    // Tagda harvest #6 (v3.2.29): menu items ke descendants ke saare
    // attributes me business-ish data-* values (data-business-id wale
    // variants jo pehle attr harvest ke exact selectors se chook jate the),
    // naam row text se pair hota hai.
    const collectMenuAttrHarvest = () => {
      try {
        const menus = Array.from(doc.body.querySelectorAll('[role="listbox"], [role="menu"]'))
          .filter((el) => !isInsideAssistant(el) && isElementVisible(el))
          .slice(0, 6);
        for (const m of menus) {
          const descs = Array.from(m.querySelectorAll('[role="option"], [role="radio"], [role="menuitem"], li, div, span, a, button')).slice(0, 600);
          for (const el of descs) {
            try {
              const attrs = [];
              if (el.attributes && typeof el.attributes.length === "number") {
                for (let i = 0; i < el.attributes.length; i++) attrs.push(el.attributes[i]);
              } else if (el.dataset) {
                for (const dk of Object.keys(el.dataset)) attrs.push({ name: "data-" + dk, value: el.dataset[dk] });
              }
              for (const a of attrs) {
                if (!a || !/business|biz|portfolio/i.test(String(a.name || ""))) continue;
                const dv = String(a.value || "").replace(/\D/g, "");
                if (!/^\d{10,25}$/.test(dv)) continue;
                let row = el;
                try {
                  const r = typeof el.closest === "function" ? el.closest('[role="option"], [role="radio"], [role="menuitem"], li, button') : null;
                  if (r) row = r;
                } catch (_e) {}
                let nm = normalizeText([row.innerText || row.textContent, el.getAttribute && el.getAttribute("aria-label")].filter(Boolean).join(" "));
                if (nm.length > 120) nm = "";
                add(nm, dv, "menuattr");
              }
            } catch (_e) {}
          }
        }
      } catch (_e) {}
    };
    // Tagda harvest #7 (v3.2.29): page ke network resource URLs me
    // business_id= params (switcher/API calls) — jo ID page ne khud manga
    // hai wo sahi BM ka hi hoga; naam baad me page khulne par pair hoga.
    const collectPerformanceHarvest = () => {
      try {
        const perf = (doc.defaultView && doc.defaultView.performance) || (typeof performance !== "undefined" ? performance : null);
        if (!perf || typeof perf.getEntriesByType !== "function") return;
        const entries = perf.getEntriesByType("resource") || [];
        for (const e of entries.slice(-500)) {
          const nm = String((e && e.name) || "");
          const m = /business[_-]?id=(\d{10,25})/i.exec(nm);
          if (m) add("", m[1], "network");
        }
      } catch (_e) {}
    };
    const findSwitcherTrigger = (curName) => {
      try {
        const els = Array.from(doc.body.querySelectorAll('button, [role="button"], [aria-haspopup], [role="combobox"], a[href], div[tabindex], span[tabindex]')).filter(
          (el) => !isInsideAssistant(el) && isElementVisible(el)
        );
        let best = null;
        let bestScore = -Infinity;
        for (const el of els) {
          const txt = normalizeText([el.innerText || el.textContent, el.getAttribute?.("aria-label")].filter(Boolean).join(" "));
          if (!txt || txt.length > 160) continue;
          // SAFETY: Remove/Delete wale elements ko trigger kabhi mat banao —
          // galat tap se portfolio remove flow khul sakta hai.
          if (/remove|delete/i.test(txt)) continue;
          let s = 0;
          if (curName && txt.toLowerCase() === curName.toLowerCase()) s += 60;
          else if (curName && txt.toLowerCase().includes(curName.toLowerCase())) s += 35;
          if (/portfolio|switch/i.test(txt)) s += 25;
          try {
            const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
            if (r && r.top < 250) s += 10;
          } catch (_e) {}
          try {
            if (typeof el.querySelector === "function" && el.querySelector("img")) s += 10;
          } catch (_e) {}
          try {
            const r2 = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
            if (r2 && r2.left >= 0 && r2.left < 420 && r2.top < 400) s += 5;
          } catch (_e) {}
          if (/settings|search|sign out|log out/i.test(txt) && s < 30) s -= 20;
          if (/manage|see\s+all|view\s+all/i.test(txt)) s -= 30;
          if (s > bestScore) { bestScore = s; best = el; }
        }
        return bestScore >= 25 ? best : null;
      } catch (_e) {
        return null;
      }
    };

    const url = (doc.location && doc.location.href) || "";
    const curId = idFromText(url);
    let curName = detectActivePortfolioName(doc);
    if (!curName) {
      try {
        const m2 = normalizeText(doc.body.innerText || "").match(/([A-Z0-9 &.,'-]{2,60})\s+Business portfolio\b/i);
        if (m2 && m2[1]) curName = normalizeText(m2[1]);
      } catch (_e) {}
    }
    if (curId) add(curName, curId, "current-url");
    collectLinks();
    collectMenuItems();
    collectAttrHarvest();
    collectScriptHarvest();
    collectReactPropsHarvest();
    collectCookieStorageHarvest();
    collectReactFiberHarvest();
    collectMenuAttrHarvest();
    collectPerformanceHarvest();
    try { result.bmToken = extractBmAccessTokenFromDoc(doc); } catch (_e) {}

    // Portfolio switcher kholkar SAARE portfolios harvest karo. Live mobile
    // par menu der se render hota hai aur pehla tap kabhi miss hota hai —
    // isliye fixed wait ki jagah polling: har poll par collect, menu scroll,
    // aur beech me alternate tap methods retry. Kuch select NAHI karte;
    // Escape se band kar dete hain.
    {
      const trig = findSwitcherTrigger(curName);
      if (trig) {
        // SAFETY GUARD: scan ke dauran kahin Meta ka "Remove/Delete business
        // portfolio" dialog aa jaye to use turant band karo (Cancel/Back/
        // Escape) — Remove/Delete/Confirm button KABHI nahi dabega. Dialog
        // scope me hi check hota hai (page text me "delete business" waise
        // bhi hota hai, isliye poora page text nahi dekhte).
        const closeDangerPopupIfAny = () => {
          try {
            const dialogs = Array.from(doc.body.querySelectorAll('[role="dialog"], [aria-modal="true"], [role="alertdialog"]')).filter(
              (el) => !isInsideAssistant(el) && isElementVisible(el)
            );
            for (const d of dialogs) {
              const txt = normalizeText(d.innerText || d.textContent || "");
              if (!/remove\s+(the\s+|this\s+)?business\s+portfolio|delete\s+(the\s+|this\s+)?business\s+portfolio|remove\s+business\s+from|remove\s+yourself\s+from|leave\s+(this\s+)?(business|portfolio)\b/i.test(txt)) continue;
              const btns = Array.from(d.querySelectorAll('button, [role="button"], a')).filter((el) => isElementVisible(el));
              const cancel = btns.find((el) => /^(cancel|back|close|no)\b/i.test(normalizeText(el.innerText || el.textContent || "")));
              try { if (cancel) cancel.click(); } catch (_e) {}
              try { doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); } catch (_e) {}
              result.dangerPopup = true;
              return true;
            }
          } catch (_e) {}
          return false;
        };
        const tapTrigger = async (method) => {
          try {
            if (method === "click") {
              trig.click();
            } else if (isElementTopmostAtCenter(doc, trig)) {
              // Coordinate tap tabhi jab trigger asal me upar ho — menu/peeche
              // kuch aur ho to tap galat item (jaise Remove) par ja sakta hai.
              tapElementRobust(trig, { pointer: method === "pointer" });
            } else {
              trig.click();
            }
          } catch (_e) {
            try { trig.click(); } catch (_e2) {}
          }
          await sleep(500);
        };
        const scrollMenuStep = () => {
          try {
            const roots = [];
            const mr = doc.body.querySelector('[role="listbox"], [role="menu"]');
            if (mr) roots.push(mr);
            roots.push(doc.body);
            for (const root of roots) {
              if (!root || typeof root.querySelectorAll !== "function") continue;
              const cands = [root, ...Array.from(root.querySelectorAll("div, ul")).slice(0, 50)];
              for (const c of cands) {
                if (typeof c.scrollHeight === "number" && typeof c.clientHeight === "number" && c.scrollHeight > c.clientHeight + 10) {
                  try { c.scrollTop = (c.scrollTop || 0) + Math.max(200, Math.floor(c.clientHeight * 0.8)); } catch (_e) {}
                  return true;
                }
              }
            }
          } catch (_e) {}
          return false;
        };
        if (closeDangerPopupIfAny()) {
          // Pehle se khula khatarnaak popup band — scan yahin safe-close
          try { doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); } catch (_e) {}
        }
        await tapTrigger("robust");
        let lastCount = byId.size;
        let stablePolls = 0;
        // Virtualized menu: render sirf visible rows hote hain — neeche tak
        // scroll karke har batch collect karo jab tak naye na milne lagen
        // (stall) ya 26 polls pure na hon. Bahut saare portfolios hon to bhi
        // poora menu niklega; kam hon to stable-break jaldi rok dega.
        for (let poll = 0; poll < 26; poll++) {
          await sleep(350);
          collectLinks();
          collectMenuItems();
          scrollMenuStep();
          collectMenuItems();
          // Pehle khatarnaak dialog band karo — uske khule rehte koi tap nahi.
          if (closeDangerPopupIfAny()) break;
          let menuPresent = false;
          let dialogPresent = false;
          try { menuPresent = Boolean(doc.body.querySelector('[role="listbox"], [role="menu"]')); } catch (_e) {}
          try {
            dialogPresent = Array.from(doc.body.querySelectorAll('[role="dialog"], [aria-modal="true"]')).some(
              (el) => !isInsideAssistant(el) && isElementVisible(el)
            );
          } catch (_e) {}
          if (byId.size > lastCount) { lastCount = byId.size; stablePolls = 0; } else stablePolls += 1;
          // Retry taps TABHI jab koi overlay (menu ya dialog-sheet) khula na
          // ho — khule sheet ke neeche coordinate tap galat item (jaise
          // Leave/Remove) par ja sakta hai (live incident v3.2.29).
          const overlayOpen = menuPresent || dialogPresent;
          if (poll === 3 && !overlayOpen && byId.size <= 1) await tapTrigger("click");
          if (poll === 7 && !overlayOpen && byId.size <= 1) await tapTrigger("pointer");
          if (poll === 12 && !overlayOpen && byId.size <= 1) await tapTrigger("robust");
          if (overlayOpen && stablePolls >= 4) break;
          if (!overlayOpen && stablePolls >= 6 && poll >= 7) break;
        }
        closeDangerPopupIfAny();
        collectLinks();
        collectMenuItems();
        collectAttrHarvest();
        collectScriptHarvest();
        collectReactPropsHarvest();
        collectCookieStorageHarvest();
        collectReactFiberHarvest();
        collectMenuAttrHarvest();
        collectPerformanceHarvest();
        try {
          doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        } catch (_e) {}
      }
    }
    result.candidates = Array.from(byId.values());
    {
      const candNames = new Set(result.candidates.map((c) => String(c.name || "").toLowerCase()));
      result.nameHints = Array.from(hintSet).filter((n) => !candNames.has(String(n).toLowerCase())).slice(0, 20);
    }
    if (curId) result.current = byId.get(curId) || { name: curName, id: curId, source: "current-url" };
    else if (curName) result.current = { name: curName, id: "", source: "header" };
    return result;
  }

  /**
   * NAYA Business Portfolio banao PDF details se (v3.2.29): portfolio
   * switcher kholkar "Create a business portfolio" tap karo, wizard me
   * Portfolio name = PDF legal name, First/Last name = proprietor (PDF),
   * Business email = PDF official email bharo, phir Create dabao.
   * Kuch fabricate nahi hota — zaroori value na mile to stage
   * "needs_manual" return hota hai aur dialog user ke liye khula chhod
   * dete hain; Meta ki 2-portfolio limit dikhe to stage "limit".
   * Pre-Create wali business_id (preId) return hoti hai taaki caller
   * redirect detect karke naya portfolio auto-select kar sake.
   */
  async function createBusinessPortfolioFromPdf(doc, profile) {
    if (!doc || !doc.body || !profile) return { ok: false, stage: "error", reason: "Profile ya page missing hai." };
    const idFromUrl = (u) => {
      const m = String(u || "").match(/[?&]business_id=(\d{5,25})/);
      return m ? m[1] : "";
    };
    const preId = idFromUrl((doc.location && doc.location.href) || "");
    const businessName = normalizeText(profile.business_name || "");
    const email = normalizeText(profile.official_email || "");
    const proprietor = normalizeText(profile.proprietor_name || "");
    if (!businessName) return { ok: false, stage: "error", preId, reason: "PDF me business naam nahi mila — pehle dashboard me Udyam PDF attach karo." };
    if (!email) return { ok: false, stage: "error", preId, reason: "PDF me official email nahi mila — dashboard Edit Details me sahi business email daalo, phir dobara Create Portfolio dabao." };

    const curName = detectActivePortfolioName(doc);
    const findTrigger = () => {
      try {
        const els = Array.from(doc.body.querySelectorAll('button, [role="button"], [aria-haspopup], a[href], div[tabindex], span[tabindex]')).filter(
          (el) => !isInsideAssistant(el) && isElementVisible(el)
        );
        let best = null;
        let bestScore = -Infinity;
        for (const el of els) {
          const txt = normalizeText([el.innerText || el.textContent, el.getAttribute?.("aria-label")].filter(Boolean).join(" "));
          if (!txt || txt.length > 160) continue;
          if (/remove|delete/i.test(txt)) continue;
          let s = 0;
          if (curName && txt.toLowerCase() === curName.toLowerCase()) s += 60;
          else if (curName && txt.toLowerCase().includes(curName.toLowerCase())) s += 35;
          if (/portfolio|switch/i.test(txt)) s += 25;
          try {
            const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
            if (r && r.top < 250) s += 10;
          } catch (_e) {}
          try {
            if (typeof el.querySelector === "function" && el.querySelector("img")) s += 10;
          } catch (_e) {}
          if (s > bestScore) { bestScore = s; best = el; }
        }
        return bestScore >= 25 ? best : null;
      } catch (_e) {
        return null;
      }
    };
    const tap = async (el, method) => {
      try {
        if (method === "click" || !isElementTopmostAtCenter(doc, el)) el.click();
        else tapElementRobust(el, { pointer: method === "pointer" });
      } catch (_e) {
        try { el.click(); } catch (_e2) {}
      }
      await sleep(450);
    };
    const findCreateItem = () => {
      try {
        const els = Array.from(doc.body.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="option"], div, span')).filter(
          (el) => !isInsideAssistant(el) && isElementVisible(el)
        );
        const hits = els
          .map((el) => ({ el, txt: normalizeText(el.innerText || el.textContent || "") }))
          .filter(
            (h) =>
              h.txt.length <= 80 &&
              /create\s+(a\s+)?(new\s+)?(business\s+)?portfolio|add\s+(a\s+)?(business\s+)?portfolio|new\s+business\s+portfolio/i.test(h.txt)
          );
        hits.sort((a, b) => a.txt.length - b.txt.length || (a.el.children?.length || 0) - (b.el.children?.length || 0));
        return hits.length ? hits[0].el : null;
      } catch (_e) {
        return null;
      }
    };

    const trig = findTrigger();
    if (!trig) {
      return { ok: false, stage: "error", preId, reason: "Portfolio switcher (upar-left business naam wala menu) nahi mila — Business Suite home/settings page par jaakar dobara Create Portfolio dabao." };
    }
    await tap(trig, "robust");
    let createItem = null;
    for (let i = 0; i < 16 && !createItem; i++) {
      createItem = findCreateItem();
      if (!createItem) await sleep(300);
    }
    if (!createItem) {
      await tap(trig, "click");
      for (let i = 0; i < 12 && !createItem; i++) {
        createItem = findCreateItem();
        if (!createItem) await sleep(300);
      }
    }
    if (!createItem) {
      return { ok: false, stage: "error", preId, reason: "Switcher menu me 'Create a business portfolio' option nahi mila — Meta tab reload karke dobara try karo, ya Business Suite home page kholo." };
    }
    await tap(createItem, "robust");

    let scope = null;
    for (let i = 0; i < 22 && !scope; i++) {
      scope = findActiveMetaModal(doc);
      if (!scope) {
        try {
          const heads = Array.from(doc.body.querySelectorAll("h1, h2, h3, div, span"))
            .filter((el) => !isInsideAssistant(el) && isElementVisible(el))
            .map((el) => ({ el, txt: normalizeText(el.textContent || "") }))
            .filter((h) => h.txt.length <= 120 && /create\s+(a\s+)?(business\s+)?portfolio/i.test(h.txt));
          for (const h of heads) {
            let cur = h.el;
            for (let j = 0; j < 8 && cur && cur !== doc.body; j++) {
              if (cur.querySelector && cur.querySelector("input")) { scope = cur; break; }
              cur = cur.parentElement;
            }
            if (scope) break;
          }
        } catch (_e) {}
      }
      if (!scope) await sleep(300);
    }
    if (!scope) {
      return { ok: false, stage: "error", preId, reason: "Create Portfolio dialog nahi khula — Meta tab reload karke dobara try karo." };
    }

    const pageTxt = normalizeText(String(doc.body.innerText || "") + " " + String(scope.innerText || scope.textContent || ""));
    if (/reached\s+the\s+limit|you\s+can\s+(personally\s+)?create\s+up\s+to\s+2|maximum\s+of\s+2\s+(business|portfolios)|limit\s+for\s+the\s+number\s+of\s+businesses/i.test(pageTxt)) {
      return {
        ok: false,
        stage: "limit",
        preId,
        reason: "Meta limit: ek Facebook login se personally sirf 2 business portfolios create ho sakte hain. Naya portfolio chahiye to pehle koi purana wala delete karo (delete 24 ghante pending rehta hai, phir slot khulta hai) — ya dusre login se banao.",
      };
    }

    const inputs = Array.from(scope.querySelectorAll("input, textarea")).filter((el) => !isInsideAssistant(el) && isElementVisible(el));
    const labelCache = new Map();
    const labelOf = (el) => {
      if (labelCache.has(el)) return labelCache.get(el);
      let lab = "";
      try {
        const d = getFieldDescriptor(el, doc);
        lab = String((d && d.label) || "");
      } catch (_e) {}
      if (!lab) lab = String(el.getAttribute?.("aria-label") || el.getAttribute?.("placeholder") || el.getAttribute?.("name") || "");
      lab = normalizeText(lab);
      labelCache.set(el, lab);
      return lab;
    };
    const propParts = proprietor ? proprietor.split(/\s+/).filter(Boolean) : [];
    const firstTok = propParts[0] || "";
    const lastTok = propParts.length > 1 ? propParts.slice(1).join(" ") : "";
    const hasFirst = inputs.some((el) => /first\s*name/i.test(labelOf(el)));
    const hasLast = inputs.some((el) => /last\s*name|surname|family\s*name/i.test(labelOf(el)));
    const hasEmail = inputs.some((el) => String(el.getAttribute?.("type") || "").toLowerCase() === "email" || /e-?mail/i.test(labelOf(el)));
    const targets = [
      {
        key: "Portfolio name",
        value: businessName,
        required: true,
        match: (lab) =>
          /(business|portfolio)\s+name|name\s+of\s+(your\s+)?(business|company|organisation|organization)/i.test(lab) &&
          !/first|last|surname|family/i.test(lab),
      },
      { key: "First name", value: firstTok, required: hasFirst, match: (lab) => /first\s*name/i.test(lab) },
      { key: "Last name", value: lastTok || firstTok, required: hasLast, match: (lab) => /last\s*name|surname|family\s*name/i.test(lab) },
      {
        key: "Email",
        value: email,
        required: hasEmail,
        match: (lab, el) => String(el.getAttribute?.("type") || "").toLowerCase() === "email" || /e-?mail/i.test(lab),
      },
    ];
    const usedEls = new Set();
    const filled = [];
    const missing = [];
    for (const t of targets) {
      const el = inputs.find((inp) => !usedEls.has(inp) && t.match(labelOf(inp), inp));
      if (!el) {
        if (t.required) missing.push(t.key);
        continue;
      }
      usedEls.add(el);
      if (!t.value) {
        if (t.required) missing.push(t.key);
        continue;
      }
      try {
        setReactInputValue(el, t.value);
      } catch (_e) {}
      if (normalizeText(el.value || "") === normalizeText(t.value)) filled.push(t.key);
      else if (t.required) missing.push(t.key);
    }

    if (missing.length) {
      return {
        ok: false,
        stage: "needs_manual",
        preId,
        filled,
        missing,
        reason: `Kuch fields khaali reh gayi (${missing.join(", ")})`,
      };
    }
    const btns = Array.from(scope.querySelectorAll('button, [role="button"], input[type="submit"]')).filter(
      (el) => !isInsideAssistant(el) && isElementVisible(el)
    );
    const createHits = btns
      .map((el) => ({ el, txt: normalizeText(el.innerText || el.textContent || el.value || "") }))
      .filter((h) => /^create(\s+(portfolio|business\s+portfolio|business))?$/i.test(h.txt));
    createHits.sort((a, b) => a.txt.length - b.txt.length);
    if (!createHits.length) {
      return { ok: false, stage: "needs_manual", preId, filled, missing: ["Create button"], reason: "Dialog me Create button nahi mila" };
    }
    await tap(createHits[0].el, "robust");
    return { ok: true, stage: "created", preId, filled, name: businessName };
  }

  /**
   * Locate the exact "Edit" button for "Business details" on /latest/settings/business_info
   * (screenshot 01-32-00) — NEVER clicks the top Portfolio Name "Edit" button by mistake!
   */
  const BIZ_EDIT_EXCLUDE_RE = /portfolio|primary\s+page|business\s+portfolio\s+id|user\s+name|profile\s+photo|search|settings\s+search/i;

  /** True when the real Business details editor (dialog OR inline slide-over drawer) is open. */
  function isBusinessDetailsEditorOpen(doc) {
    if (!doc || !doc.body || typeof doc.body.querySelectorAll !== "function") return false;
    const labelRe = /^(legal\s+(business\s+)?name|legal\s+name\s+of\s+business|organi[sz]ation\s+name|address\s+line\s+1|street\s+address|business\s+address)\s*\*?$/i;
    const labels = Array.from(doc.body.querySelectorAll("label, span, div, p")).filter((el) => {
      if (isInsideAssistant(el) || !isElementVisible(el)) return false;
      return labelRe.test(normalizeText(el.textContent || ""));
    });
    if (!labels.length) return false;
    // An open editor shows real, editable inputs next to those labels.
    return labels.some((lab) => {
      let cur = lab.parentElement;
      for (let i = 0; i < 6 && cur && cur !== doc.body; i++) {
        if (cur.querySelector && cur.querySelector("input, textarea")) return true;
        cur = cur.parentElement;
      }
      return false;
    });
  }

  /** Locate the editor scope: role=dialog if present, else the inline drawer/container holding the inputs. */
  function findBusinessDetailsEditScope(doc) {
    if (!doc || !doc.body || typeof doc.querySelectorAll !== "function") return null;
    const dialogs = Array.from(doc.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter(
      (d) =>
        !isInsideAssistant(d) &&
        isElementVisible(d) &&
        /business\s+details|legal\s+(business\s+)?name|street\s+address|business\s+phone/i.test(d.textContent || "")
    );
    if (dialogs.length) return dialogs[dialogs.length - 1];
    if (!isBusinessDetailsEditorOpen(doc)) return null;
    const labelRe = /^(legal\s+(business\s+)?name|organi[sz]ation\s+name|address\s+line\s+1|street\s+address)\s*\*?$/i;
    const lab = Array.from(doc.body.querySelectorAll("label, span, div, p")).find(
      (el) => !isInsideAssistant(el) && isElementVisible(el) && labelRe.test(normalizeText(el.textContent || ""))
    );
    let cur = lab ? lab.parentElement : null;
    let best = null;
    for (let i = 0; i < 10 && cur && cur !== doc.body; i++) {
      const inputs = cur.querySelectorAll ? cur.querySelectorAll("input, textarea, select").length : 0;
      const txt = normalizeText(cur.textContent || "");
      if (inputs >= 2 && txt.length <= 2500) best = cur;
      if (inputs >= 3 && /business\s+details|legal|address/i.test(txt)) return cur;
      cur = cur.parentElement;
    }
    return best || (lab && lab.closest ? lab.closest("form, section, div") : null) || null;
  }

  /**
   * Find the "Edit" control for the Business details section (NOT "Edit portfolio", NOT the
   * portfolio name, NOT Settings search). Returns null instead of guessing.
   */
  function findBusinessDetailsEditButton(doc) {
    if (!doc || !doc.body || typeof doc.body.querySelectorAll !== "function") return null;

    const accessibleText = (el) =>
      normalizeText([el.innerText, el.textContent, el.getAttribute?.("aria-label"), el.getAttribute?.("title")].filter(Boolean).join(" "));
    const isEditLike = (el) => {
      if (!el || isInsideAssistant(el) || !isElementVisible(el)) return false;
      const txt = accessibleText(el);
      if (/portfolio\s+name|primary\s+page/i.test(txt)) return false;
      if (/\bedit\b/i.test(txt)) return true;
      // Icon-only pencil control (svg/img child, no accessible text) — only
      // trusted via the heading-anchored search below, inside the section
      // card, and only on genuinely clickable elements (button / role=button
      // / tabindex), never a decorative icon. (Real Meta pencil buttons often
      // have NO aria-label at all — the old text-only filter missed them,
      // which is why the user still had to tap Edit manually.)
      if (!txt && typeof el.querySelector === "function" && el.querySelector("svg, img")) {
        const tag = String(el.tagName || "").toUpperCase();
        if (tag === "BUTTON" || el.getAttribute?.("role") === "button" || el.getAttribute?.("tabindex") !== null) return true;
      }
      return false;
    };
    const isExplicitEdit = (el) => /\bedit\b/i.test(accessibleText(el));

    // 1) Heading-anchored search (robust on the current Settings UI): start at
    //    the exact "Business details" heading and climb to the smallest
    //    ancestor that owns an Edit-like button — that ancestor is the section
    //    card, so its Edit button cannot be the Portfolio/Primary-page one.
    //    (Previous ancestor-text-length scoring failed on the real page: the
    //    section card contains >1500 chars of summary text, scored 0, and the
    //    editor never auto-opened — the user had to tap Edit manually.)
    const isInNavChrome = (el) => {
      try { return Boolean(el.closest && el.closest("nav, aside, header, [role='navigation'], [role='banner']")); } catch (_e) { return false; }
    };
    const headingEls = Array.from(doc.body.querySelectorAll("h1, h2, h3, h4, span, div, label, p"))
      .filter((el) => !isInsideAssistant(el) && isElementVisible(el) && !isInNavChrome(el))
      .map((el) => ({ el, txt: normalizeText(el.textContent || "") }))
      .filter((h) => /^business\s+details(\s+edit)?\s*:?$/i.test(h.txt));
    const depthOf = (el) => {
      let d = 0;
      let cur = el;
      while (cur && cur.parentElement) { d++; cur = cur.parentElement; }
      return d;
    };
    headingEls.sort((a, b) => depthOf(b.el) - depthOf(a.el));
    for (const { el: heading } of headingEls.slice(0, 3)) {
      let cur = heading.parentElement;
      for (let level = 0; level < 8 && cur && cur !== doc.body; level++) {
        if (typeof cur.querySelectorAll === "function") {
          const btns = Array.from(
            cur.querySelectorAll('button, [role="button"], a[role="button"], a[href], div[tabindex], span[tabindex], [aria-label]')
          ).filter(isEditLike);
          // Skip buttons belonging to a different labelled sub-section of this ancestor.
          const own = btns.filter((b) => {
            let anc = b;
            for (let i = 0; i < 5 && anc && anc !== cur; i++) {
              const atxt = normalizeText(anc.innerText || anc.textContent || "");
              if (/^(portfolio\s+name|primary\s+page|business\s+portfolio\s+id)\b/i.test(atxt)) return false;
              // Also excluded once the climb reaches a Portfolio-section
              // ancestor (its text mentions the portfolio ID / primary page)
              // — at that level "first Edit in DOM order" would be-upstream
              // Portfolio Edit, so prefer to keep climbing / use sandwich.
              if (anc !== b && /business\s+portfolio\s+id|primary\s+page/i.test(atxt)) return false;
              anc = anc.parentElement;
            }
            return true;
          });
          if (own.length) {
            const explicit = own.filter(isExplicitEdit);
            return explicit.length ? explicit[0] : own[0];
          }
        }
        cur = cur.parentElement;
      }
    }

    // 1.5) Document-order sandwich: Edit button between the "Business details"
    //      heading and the "Legal business name" label (exact layout in the
    //      user's 28 Dec screenshot — Portfolio Edit is before the heading,
    //      Profile-contact Edit is after the fields).
    {
      const sandwichHeadings = Array.from(doc.body.querySelectorAll("h1, h2, h3, h4, span, div, label, p"))
        .filter((el) => !isInsideAssistant(el) && isElementVisible(el) && !isInNavChrome(el))
        .map((el) => ({ el, txt: normalizeText(el.textContent || "") }))
        .filter((h) => /^business\s+details\b/i.test(h.txt) && h.txt.length <= 45)
        .sort((a, b) => depthOf(b.el) - depthOf(a.el));
      const legalEls = Array.from(doc.body.querySelectorAll("span, div, label, p"))
        .filter((el) => !isInsideAssistant(el) && isElementVisible(el) && /^legal\s+business\s+name\b/i.test(normalizeText(el.textContent || "")));
      let orderMap = null;
      const orderIndex = (el) => {
        if (!orderMap) {
          orderMap = new Map();
          let idx = 0;
          const walk = (node) => {
            if (!node) return;
            orderMap.set(node, idx++);
            const kids = node.children || node.childNodes;
            if (kids) Array.from(kids).forEach(walk);
          };
          walk(doc.body);
        }
        return orderMap.has(el) ? orderMap.get(el) : null;
      };
      const posOf = (base, el) => {
        if (!el || base === el) return 0;
        if (typeof base.compareDocumentPosition === "function" && typeof el.compareDocumentPosition === "function") {
          try { return base.compareDocumentPosition(el) & 4 ? 1 : -1; } catch (_e) { /* fall through */ }
        }
        const a = orderIndex(base);
        const b2 = orderIndex(el);
        if (a === null || b2 === null) return 0;
        return b2 > a ? 1 : -1;
      };
      for (const { el: heading } of sandwichHeadings.slice(0, 3)) {
        const legalEl = legalEls.find((le) => posOf(heading, le) === 1) || null;
        const cands = Array.from(
          doc.body.querySelectorAll('button, [role="button"], a[role="button"], a[href], div[tabindex], span[tabindex]')
        )
          .filter(isEditLike)
          .filter((b) => posOf(heading, b) === 1 && (!legalEl || posOf(b, legalEl) === 1));
        if (cands.length) {
          const explicit = cands.filter(isExplicitEdit);
          return explicit.length ? explicit[0] : cands[0];
        }
      }
    }

    // 2) Fallback: scored search over all Edit-like buttons on the page.
    //    Only accepted when anchored to a "Business details" ancestor (or the
    //    button itself says so) — never guess the Portfolio edit.
    const candidates = Array.from(
      doc.body.querySelectorAll('button, [role="button"], a, div[tabindex], span[tabindex], [aria-label]')
    ).filter(isEditLike);
    let best = null;
    let bestScore = -Infinity;
    let bestAnchored = false;
    for (const el of candidates) {
      let score = isExplicitEdit(el) ? 4 : 1;
      let anchored = /business\s+details/i.test(accessibleText(el));
      let cur = el.parentElement;
      for (let depth = 1; depth <= 7 && cur && cur !== doc.body; depth++) {
        const txt = normalizeText(cur.innerText || cur.textContent || "");
        if (/business\s+details/i.test(txt)) { score += 10 - depth; anchored = true; break; }
        if (BIZ_EDIT_EXCLUDE_RE.test(txt)) break;
        cur = cur.parentElement;
      }
      if (score > bestScore) { bestScore = score; best = el; bestAnchored = anchored; }
    }
    return best && bestAnchored ? best : null;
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

    // Prioritize direct label & placeholder first, then nearbyText
    const primary = normalizeText([desc.label, desc.placeholder, desc.ariaLabel, desc.name, desc.id].filter(Boolean).join(" ")).toLowerCase();
    const combined = normalizeText([primary, desc.nearbyText].filter(Boolean).join(" ")).toLowerCase();
    const textToMatch = primary || combined;
    if (!textToMatch) return null;

    const inputType = String(desc.type || "text").toLowerCase();
    if (inputType === "email") {
      return profile.official_email
        ? { key: "official_email", label: "Business Email", value: profile.official_email }
        : { missing_key: "official_email", label: "Business Email" };
    }

    // 1. Registration / Tax ID (screenshot 01-34-37: "Business Tax ID/Registration Number")
    if (/tax\s*id|registration\s*number|udyam|gstin|business\s*reg|cin\b|llpin\b|tin\b/.test(textToMatch)) {
      return profile.udyam_registration_number
        ? { key: "udyam_registration_number", label: "Udyam Registration Number", value: profile.udyam_registration_number }
        : { missing_key: "udyam_registration_number", label: "Udyam Registration Number" };
    }

    // 2. State / Province / Region (screenshot 01-34-44 — NEVER 'INDIA'!)
    if (/\bstate\b|\bprovince\b|\bregion\b/.test(textToMatch) && !/union\s*territory|united\s+states/.test(textToMatch)) {
      const st = profile.state && profile.state.toLowerCase() !== "india" ? profile.state : "";
      return st
        ? { key: "state", label: "State/Province/Region", value: st }
        : { missing_key: "state", label: "State (actual Indian State — not INDIA)" };
    }

    // 3. PIN / Postal / ZIP code (screenshot 01-34-44: "PIN code")
    if (/pin\s*code|postal\s*code|post\s*code|postcode|\bzip\b/.test(textToMatch)) {
      return profile.pin_code
        ? { key: "pin_code", label: "PIN Code", value: profile.pin_code }
        : { missing_key: "pin_code", label: "PIN Code" };
    }

    // 4. Town / City / District (screenshot 01-34-44: "Town / city")
    if (/town\s*\/\s*city|\btown\b|\bcity\b|\bdistrict\b/.test(textToMatch)) {
      return profile.city_district
        ? { key: "city_district", label: "Town / city", value: profile.city_district }
        : { missing_key: "city_district", label: "Town / city" };
    }

    // 5. Country
    if (/\bcountry\b/.test(textToMatch) && !/country\s*code|dial/.test(textToMatch)) {
      return { key: "country", label: "Country", value: profile.country || "India" };
    }

    // 6. Street address 2 / Locality (optional — leave clean!)
    if (/street\s*address\s*2|address\s*line\s*2|locality|suite|apartment|unit\s*number/.test(textToMatch)) {
      return { skip_optional_line2: true, label: "Street address 2/Locality (optional)" };
    }

    // 7. Street address / Address line 1 (screenshot 01-34-44: "Street address")
    if (/street\s*address|address\s*line\s*1|street\s*line|^\s*address\b|business\s*address|registered\s*address/.test(textToMatch)) {
      const streetVal = profile.address_line || profile.business_address;
      return streetVal
        ? { key: "address_line", label: "Street address", value: streetVal }
        : { missing_key: "address_line", label: "Street address" };
    }

    // 8. Website (screenshot 01-34-51: "Website" — ONLY genuine HTTPS website!)
    //    v3.2.29 (user rule): PDF me website blank ho to business name se
    //    carrd website banao — slug (lowercase, non-alphanumerics hata kar)
    //    + .carrd.co, e.g. "Vivek Parmacy" -> https://vivekparmacy.carrd.co
    if (/\bwebsite\b|\bweb\s*site\b/.test(textToMatch)) {
      let w = String(profile.website || "").trim();
      if (w && /yopmail|tempmail|mailinator|example\.com/i.test(w)) w = "";
      if (w && !/^https?:\/\//i.test(w) && /^[^\s]+\.[^\s]+$/.test(w)) w = "https://" + w.replace(/^\/\//, "");
      if (!w && profile.business_name) {
        const slug = String(profile.business_name).toLowerCase().replace(/[^a-z0-9]+/g, "");
        if (slug.length >= 3) w = `https://${slug}.carrd.co`;
      }
      if (w && /^https:\/\//i.test(w) && !/yopmail|tempmail|mailinator|example\.com/i.test(w)) {
        return { key: "website", label: "Website (HTTPS)", value: w };
      }
      return { missing_key: "website", label: "Genuine HTTPS Business Website" };
    }

    // 9. Phone / Mobile number (screenshot 01-34-51: "IN+91" dropdown + "Phone number" input!)
    //    Meta phone fields carry a SEPARATE +91 country-code selector, so the
    //    number box must receive ONLY the 10-digit mobile (user-confirmed:
    //    never "+91XXXXXXXXXX", even when the field is prefilled with +91...).
    if (/phone|mobile|contact\s*number|telephone/.test(textToMatch) && !/country\s*code|verification|confirmation|code|otp/.test(textToMatch)) {
      const phoneVal = profile.phone_10digit;
      return phoneVal
        ? { key: "mobile_number", label: "Phone number", value: phoneVal }
        : { missing_key: "mobile_number", label: "Phone number" };
    }

    // 10. Alternative business name (optional — leave blank unless explicitly filled)
    if (/alternative\s*business\s*name|trading\s*name/.test(textToMatch)) {
      return { skip_optional_line2: true, label: "Alternative business name (optional)" };
    }

    // 11. Proprietor / Owner Name
    if (/proprietor|owner'?s?\s*name|your\s*(full\s*)?legal\s*name|full\s*legal\s*name|authorized\s*representative/.test(textToMatch)) {
      return profile.proprietor_name
        ? { key: "proprietor_name", label: "Proprietor / Owner Name", value: profile.proprietor_name }
        : { missing_key: "proprietor_name", label: "Proprietor / Owner Name (not printed on Udyam PDF)" };
    }

    // 11b. WhatsApp account creation fields (Stage 1.5): display name + account name
    //      are always the business name from the Udyam PDF (derived profile fields).
    if (/display\s*name/i.test(textToMatch)) {
      const dn = profile.whatsapp_display_name || profile.business_name;
      return dn
        ? { key: "whatsapp_display_name", label: "WhatsApp Display Name", value: dn }
        : { missing_key: "whatsapp_display_name", label: "WhatsApp Display Name" };
    }
    if (/whatsapp.*account\s*name|business\s*account\s*name|account\s*name|name\s+(of\s+)?(your|the)\s+(whatsapp\s+)?(business\s+)?account/i.test(textToMatch)) {
      const an = profile.whatsapp_account_name || profile.business_name;
      return an
        ? { key: "whatsapp_account_name", label: "WhatsApp Business Account Name", value: an }
        : { missing_key: "whatsapp_account_name", label: "WhatsApp Business Account Name" };
    }
    if (/\bcategor(y|ies)\b/i.test(textToMatch) && !/document|doc\s*type/i.test(textToMatch)) {
      const cat = profile.whatsapp_category || "Professional Services";
      return { key: "whatsapp_category", label: "WhatsApp Business Category", value: cat };
    }

    // 12. Business Name (screenshot 01-34-37 & Business Info)
    if (/legal\s*business\s*name|business\s*legal\s*name|registered\s*business\s*name|business\s*name|legal\s*entity\s*name|company\s*name|legal\s*name|organi[sz]ation\s*name/.test(textToMatch)) {
      return profile.business_name
        ? { key: "business_name", label: "Business name", value: profile.business_name }
        : { missing_key: "business_name", label: "Business name" };
    }

    // 13. Email
    if (/\be-?mail\b/.test(textToMatch)) {
      return profile.official_email
        ? { key: "official_email", label: "Official Email", value: profile.official_email }
        : { missing_key: "official_email", label: "Official Email" };
    }

    return null;
  }

  /**
   * Robustly set a React-controlled <input>, <textarea>, <select>, or contenteditable element value.
   */
  function setReactInputValue(el, value) {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    try {
      el.focus();
      if (tag === "SELECT") {
        const opts = Array.from(el.options || []);
        const lowVal = String(value || "").toLowerCase();
        const matched =
          opts.find(
            (o) =>
              String(o.text || "").trim().toLowerCase() === lowVal ||
              String(o.value || "").trim().toLowerCase() === lowVal
          ) || opts.find((o) => String(o.text || "").trim().toLowerCase().includes(lowVal));
        if (!matched) return false;
        el.value = matched.value;
      } else if (tag === "INPUT") {
        // Clear first so Meta React controlled inputs & autocompletes react cleanly
        const proto = typeof HTMLInputElement !== "undefined" ? HTMLInputElement.prototype : Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, "value");
        if (el._valueTracker && typeof el._valueTracker.setValue === "function") el._valueTracker.setValue("");
        if (setter && typeof setter.set === "function") {
          setter.set.call(el, "");
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
          if (el._valueTracker && typeof el._valueTracker.setValue === "function") el._valueTracker.setValue("");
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

      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: String(value || ""), inputType: "insertText" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: false }));

      // Read-back retry: on slow devices Meta's re-render can revert the
      // value right after the events above — set it once more if it bounced.
      try {
        if (tag === "INPUT" && el.value !== String(value || "")) {
          const proto3 = typeof HTMLInputElement !== "undefined" ? HTMLInputElement.prototype : Object.getPrototypeOf(el);
          const setter3 = Object.getOwnPropertyDescriptor(proto3, "value");
          if (setter3 && typeof setter3.set === "function") {
            if (el._valueTracker && typeof el._valueTracker.setValue === "function") el._valueTracker.setValue("");
            setter3.set.call(el, value);
          } else {
            el.value = value;
          }
          el.dispatchEvent(new InputEvent("input", { bubbles: true, data: String(value || ""), inputType: "insertText" }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      } catch (_e) {}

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

  /**
   * Deep field descriptor extraction tailored to Meta Business Suite floating labels!
   * In screenshots 01-34-37 / 01-34-44 / 01-34-51, the label sits inside the exact bordered input box
   * 1–3 parent levels above the <input>.
   */
  /**
   * Nearest visible label text for a control: prefers the closest PRECEDING label/text leaf in
   * DOM order at the lowest ancestor level (Meta uses label-above and floating-label layouts).
   */
  function findNearestLabelText(el, doc) {
    const isLeafCandidate = (n) => {
      if (!n || n === el || n.contains(el) || el.contains(n)) return false;
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON|SCRIPT|STYLE)$/i.test(n.tagName || "")) return false;
      if (n.querySelector && n.querySelector("input, textarea, select, button")) return false;
      const t = normalizeText(n.textContent || "");
      return t.length >= 2 && t.length <= 65;
    };
    let cur = el.parentElement;
    for (let depth = 0; depth < 5 && cur && cur !== (doc && doc.body); depth++) {
      const cands = Array.from(cur.querySelectorAll("label, span, div, p, legend, h3, h4")).filter(isLeafCandidate);
      // compareDocumentPosition(n) from el: DOCUMENT_POSITION_PRECEDING (2) => n is before el.
      // Fallback (non-standard DOMs): querySelectorAll already returns DOM order.
      if (typeof el.compareDocumentPosition === "function") {
        const preceding = cands.filter((n) => el.compareDocumentPosition(n) & 2);
        if (preceding.length) return normalizeText(preceding[preceding.length - 1].textContent);
        const following = cands.filter((n) => el.compareDocumentPosition(n) & 4);
        if (following.length) return normalizeText(following[0].textContent);
      } else if (cands.length) {
        return normalizeText(cands[cands.length - 1].textContent);
      }
      cur = cur.parentElement;
    }
    return "";
  }

  function getFieldDescriptor(el, doc) {
    let labelText = "";
    if (el.id && doc && typeof doc.querySelector === "function") {
      try {
        const escId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(el.id) : el.id;
        const lbl = doc.querySelector(`label[for="${escId}"]`);
        if (lbl) labelText = normalizeText(lbl.textContent);
      } catch (_e) {}
    }

    let ariaLabel = (el.getAttribute && el.getAttribute("aria-label")) || "";
    const ariaLabelledBy = (el.getAttribute && el.getAttribute("aria-labelledby")) || "";
    if (!ariaLabel && ariaLabelledBy && doc && typeof doc.getElementById === "function") {
      const parts = ariaLabelledBy
        .split(/\s+/)
        .map((id) => {
          const t = doc.getElementById(id);
          return t ? normalizeText(t.textContent) : "";
        })
        .filter(Boolean);
      if (parts.length) ariaLabel = parts.join(" ");
    }

    if (!labelText && el.closest && el.closest("label")) {
      labelText = normalizeText(el.closest("label").textContent || "");
    }
    let siblingLabel = "";
    if (el.previousElementSibling && el.previousElementSibling.textContent) {
      const t = normalizeText(el.previousElementSibling.textContent);
      if (t && t.length <= 80) siblingLabel = t;
    }

    let nearbyText = "";
    let hasAdjacentCountryCode91 = false;
    if (typeof el.closest === "function") {
      let cur = el.parentElement;
      let bestLabel = "";
      for (let depth = 0; depth < 4 && cur; depth++) {
        // Only stop walking up if parent gets huge (> 260 chars) — prevents grabbing whole modal text
        const txt = normalizeText(cur.textContent);
        if (/\+91\b|IN\+91/.test(txt)) hasAdjacentCountryCode91 = true;
        if (txt.length <= 200) {
          if (!nearbyText || txt.length < nearbyText.length) nearbyText = txt;
          // Prefer direct non-input label span inside the floating-label input container
          const lblEl = cur.querySelector && cur.querySelector("label");
          if (lblEl && normalizeText(lblEl.textContent)) {
            bestLabel = normalizeText(lblEl.textContent);
          } else {
            const children = cur.children ? Array.from(cur.children) : [];
            for (const ch of children) {
              if (ch !== el && (!ch.contains || !ch.contains(el))) {
                const lt = normalizeText(ch.textContent);
                if (lt && lt.length >= 2 && lt.length <= 65 && !bestLabel) {
                  bestLabel = lt;
                }
              }
            }
          }
        } else if (depth > 0) {
          break;
        }
        cur = cur.parentElement;
      }
      if (!labelText) labelText = findNearestLabelText(el, doc) || bestLabel;
    }

    const currentValue = normalizeText(el.isContentEditable ? el.textContent : el.value);

    return {
      id: el.id || "",
      name: el.name || "",
      type: el.type || (el.tagName === "TEXTAREA" ? "textarea" : el.tagName === "SELECT" ? "select" : "text"),
      placeholder: el.placeholder || "",
      ariaLabel: ariaLabel || ariaLabelledBy,
      label: labelText || siblingLabel,
      nearbyText,
      currentValue,
      autocomplete: (el.getAttribute && el.getAttribute("autocomplete")) || "",
      hasAdjacentCountryCode91,
    };
  }

  /**
   * Collect all editable visible form controls inside active modal (or body).
   */
  function collectEditableControls(doc, customScope) {
    const scope = customScope || getActiveFormScope(doc);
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
      // Never touch Settings / site search boxes (Meta "Search settings" etc.)
      const searchish = t === "search" || el.getAttribute?.("role") === "searchbox" || el.closest?.('[role="search"]') ||
        /search/i.test((el.getAttribute?.("placeholder") || "") + " " + (el.getAttribute?.("aria-label") || ""));
      if (searchish) continue;
      if (!isElementVisible(el)) continue;
      seen.add(el);
      controls.push(el);
    }
    return controls;
  }

  /**
   * Autofill all visible eligible form inputs on the currently open Meta modal/page.
   * CRITICAL FIX v3.2.16: Overwrites stale/wrong existing values (e.g. State="INDIA",
   * website="yopmail.com", old business name/address) when overwrite_mismatched_values is true!
   */
  function autofillVisibleFormFields(doc, state, opts = {}) {
    const overwriteExisting = opts.overwriteExisting !== false;
    const profile = flattenProfileForAutofill(state);
    const scope = opts.scope || getActiveFormScope(doc);
    const pageText = (scope && (scope.innerText || scope.textContent)) || (doc && doc.body && doc.body.innerText) || "";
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
        message: "Upload your official Udyam PDF first so Auto-Pilot has your genuine business details.",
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
        message: "Demo sample data is loaded! Upload your real Udyam PDF before running on Meta.",
      };
    }

    const onBizInfoUrl = /\/settings\/business_info/i.test(url);
    if (onBizInfoUrl && scope === (doc && doc.body) && !isBusinessDetailsEditorOpen(doc)) {
      return {
        ok: false,
        status: "needs_open_business_edit",
        guardrail_stopped: false,
        context,
        filled: [],
        missing_in_profile: [],
        skipped: [],
        unmatchedEmptyFields: [],
        message: "Business details editor is closed. Click 'Edit' in Business details first (Edit portfolio is NOT the right button), then fill again.",
      };
    }

    const controls = collectEditableControls(doc, scope);
    const filled = [];
    const missingMap = new Map();
    const skipped = [];
    const unmatchedEmptyFields = [];
    let matchedCount = 0;

    for (let idx = 0; idx < controls.length; idx++) {
      const el = controls[idx];
      const desc = getFieldDescriptor(el, doc);
      const match = matchProfileValueForFieldDescriptor(desc, profile);
      if (match) matchedCount++;
      if (!match) {
        const curVal = normalizeText(desc.currentValue);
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
        // Special guard: if Website has a disposable/bad URL like yopmail.com and genuine HTTPS website is missing, clear it!
        if (match.missing_key === "website" && /yopmail|tempmail|mailinator/i.test(desc.currentValue || "")) {
          setReactInputValue(el, "");
          skipped.push("Cleared invalid disposable URL (yopmail.com) — add your real HTTPS website");
        }
        continue;
      }
      if (match.value) {
        const existing = normalizeText(desc.currentValue);
        const alreadyExact = existing.toLowerCase() === normalizeText(match.value).toLowerCase();
        if (alreadyExact) continue;
        if (!existing || overwriteExisting) {
          const okSet = setReactInputValue(el, match.value);
          if (okSet) {
            filled.push({
              key: match.key,
              label: match.label,
              value: match.value,
              replaced: existing || "",
            });
          }
        }
      }
    }

    let message;
    let status = "ok";
    if (!controls.length) {
      status = "no_inputs_visible";
      message = "No editable Business info inputs are visible. Open Business details → Edit first (the editor must show Legal name / Address / Phone inputs).";
    } else if (filled.length) {
      message = `Filled ${filled.length} field(s) from your Udyam PDF.`;
    } else if (unmatchedEmptyFields.length) {
      message = `Found ${unmatchedEmptyFields.length} empty input(s) whose labels were hidden.`;
    } else if (!matchedCount) {
      status = "no_matching_fields";
      message = "Inputs are visible but none match Udyam fields. Check the labels or fill manually.";
    } else {
      message = "All matched fields on this screen are already filled.";
    }

    return {
      ok: status !== "no_inputs_visible",
      status,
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
   * Fill a specific visible input by index with a chosen profile key.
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

  /**
   * Select an option inside Meta's custom radio list (e.g., Sole Proprietorship, Registered,
   * My business isn't listed, Text message (SMS)).
   */
  function selectMetaRadioOption(doc, pattern, customScope) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return { selected: false, reason: "No scope" };

    // Pass 1: Direct radio / label / option elements (highest precision — never matches a radio group wrapper!)
    const directRadios = Array.from(
      scope.querySelectorAll('[role="radio"], input[type="radio"], [role="option"], [role="menuitemradio"], label')
    ).filter((el) => el !== scope && !isInsideAssistant(el) && isElementVisible(el));

    // Pass 2: Leaf-ish div/span option text nodes (excluding containers holding multiple radios)
    const fallbackNodes = Array.from(scope.querySelectorAll("span, div")).filter((el) => {
      if (el === scope || isInsideAssistant(el) || !isElementVisible(el)) return false;
      const role = String(el.getAttribute?.("role") || "").toLowerCase();
      if (role === "dialog" || role === "radiogroup" || role === "listbox") return false;
      if (typeof el.querySelectorAll === "function" && el.querySelectorAll('[role="radio"], input[type="radio"]').length > 1) return false;
      if (el.children && el.children.length > 3) return false;
      return true;
    });

    const candidates = [...directRadios, ...fallbackNodes];

    for (const el of candidates) {
      const txt = normalizeText([el.innerText, el.textContent, el.getAttribute?.("aria-label")].filter(Boolean).join(" "));
      if (!txt || txt.length > 280) continue;
      if (pattern.test(txt)) {
        let clickTarget = el;
        const elRole = String(el.getAttribute?.("role") || "").toLowerCase();
        if (elRole !== "radio" && el.tagName !== "INPUT" && typeof el.querySelector === "function") {
          const radio = el.querySelector('input[type="radio"], [role="radio"]');
          if (radio && isElementVisible(radio)) clickTarget = radio;
          else if (el.parentElement && el.parentElement !== scope) {
            const pr = el.parentElement.querySelector && el.parentElement.querySelector('[role="radio"], input[type="radio"]');
            if (pr && isElementVisible(pr)) clickTarget = pr;
          }
        }
        try {
          if (typeof clickTarget.scrollIntoView === "function") {
            clickTarget.scrollIntoView({ behavior: "smooth", block: "center" });
          }
          clickTarget.click();
          if (clickTarget !== el && typeof el.click === "function") el.click();
          if (el.style) {
            el.style.outline = "2px solid #10b981";
            el.style.borderRadius = "6px";
          }
          return { selected: true, label: txt, element: clickTarget };
        } catch (_e) {}
      }
    }
    return { selected: false, reason: `Option not found for ${String(pattern)}` };
  }

  /** Click a matching option in Meta's (usually portal-rendered) dropdown menu anywhere on the page. */
  async function clickDropdownOptionInDocument(doc, optionPattern, scope) {
    const menuEls = Array.from(
      doc.body.querySelectorAll('[role="option"], [role="menuitem"], [role="radio"], [role="listbox"] div, [role="radiogroup"] label, label, li, span, div')
    ).filter((el) => {
      if (el === scope || isInsideAssistant(el) || !isElementVisible(el)) return false;
      const role = String(el.getAttribute?.("role") || "").toLowerCase();
      if (role === "dialog" || role === "listbox") return false;
      if (el.children && el.children.length > 2) return false;
      const txt = normalizeText(el.innerText || el.textContent);
      return txt.length >= 2 && txt.length <= 140 && optionPattern.test(txt);
    });
    if (!menuEls.length) return { selected: false, reason: `Dropdown option not found for ${String(optionPattern)}` };
    const opt =
      menuEls.find((e) => /^(option|menuitem|radio)$/.test(String(e.getAttribute?.("role") || "").toLowerCase())) ||
      menuEls.find((e) => !e.children || e.children.length === 0) ||
      menuEls[menuEls.length - 1];
    const label = normalizeText(opt.innerText || opt.textContent);
    // Tap the whole option row when the match was a leaf inside it (Meta rows
    // carry the click handler on the row: radio circle + label).
    let clickEl = opt;
    try {
      const row =
        typeof opt.closest === "function"
          ? opt.closest('[role="option"], [role="menuitem"], [role="radio"], label, button')
          : null;
      if (row && row !== scope && !isInsideAssistant(row) && isElementVisible(row)) clickEl = row;
    } catch (_e) {}
    // Some Meta Comet menus select on mousedown; fire the full pointer
    // sequence first (guarded: fake/non-DOM environments simply skip it).
    try {
      if (typeof MouseEvent !== "undefined" && typeof opt.dispatchEvent === "function") {
        clickEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        clickEl.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      }
    } catch (_e) {}
    clickEl.click();
    if (clickEl.style) clickEl.style.outline = "2px solid #10b981";
    return { selected: true, label };
  }

  /**
   * Select an option inside Meta's custom non-<select> dropdown (e.g., Country=India in 01-33-43,
   * Select a document type=UDYAM Registration Certificate (MSME) in 01-36-04).
   */
  // ---- Country = India, dedicated selection-list routine (v3.2.29) ----
  // Live bug (screenshot): Business Info editor ka Country trigger KHALI
  // hota hai (koi text nahi) — purana finder text-match par trigger dhoondta
  // tha isliye use mil hi nahi pata tha; aur scroll fallback scope-first
  // ordering me portal listbox top-4 se bahar reh jata tha. Ye routine:
  //  1) trigger ko LABEL association se pehchanta hai (label[for],
  //     aria-labelledby, aria-label, wrapping/parent label) — takhali
  //     trigger bhi milta hai; phone ke "Country code" selector ko
  //     explicitly exclude karta hai.
  //  2) menu EK baar kholta hai (toggle-close kabhi nahi).
  //  3) [role=listbox] ko role-priority se pakadta hai (scope se pehle),
  //     usi ka scrollable container scroll karke virtualized India row
  //     render hone par TAP karta hai.
  //  4) last resort me listbox ke search box se filter karke row tap
  //     karta hai (typing sirf filter me; selection hamesha row-tap se).
  // Har tap ke baad trigger par "India" verify hota hai.
  function bmLabelTextFor(doc2, el) {
    const parts = [];
    try { const al = el.getAttribute && el.getAttribute("aria-label"); if (al) parts.push(al); } catch (_e) {}
    try {
      const lb = el.getAttribute && el.getAttribute("aria-labelledby");
      if (lb && typeof doc2.getElementById === "function") {
        for (const id of String(lb).split(/\s+/).filter(Boolean)) {
          const t = doc2.getElementById(id);
          if (t) parts.push(t.innerText || t.textContent || "");
        }
      }
    } catch (_e) {}
    try {
      if (el.id && doc2.body && typeof doc2.body.querySelectorAll === "function") {
        const hit = Array.from(doc2.body.querySelectorAll("label")).find(
          (l) => (l.getAttribute && l.getAttribute("for") === el.id) || l.htmlFor === el.id
        );
        if (hit) parts.push(hit.innerText || hit.textContent || "");
      }
    } catch (_e) {}
    try {
      const cl = typeof el.closest === "function" ? el.closest("label") : null;
      if (cl) parts.push(cl.innerText || cl.textContent || "");
    } catch (_e) {}
    try {
      const p = el.parentElement;
      if (p && typeof p.querySelector === "function") {
        const sib = Array.from(p.querySelectorAll("label")).filter((l) => l !== el)[0];
        if (sib) parts.push(sib.innerText || sib.textContent || "");
      }
    } catch (_e) {}
    return normalizeText(parts.join(" "));
  }

  async function selectCountryIndia(doc, customScope) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return { selected: false, reason: "No scope" };

    // 0) Native <select> ho to seedha India set karo.
    try {
      const selects = Array.from(scope.querySelectorAll("select")).filter((el) => !isInsideAssistant(el) && isElementVisible(el));
      for (const sel of selects) {
        const hit = Array.from(sel.options || []).find((o) => /^india$/i.test(normalizeText(o.text || o.value)));
        if (hit) {
          sel.value = hit.value;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          return { selected: true, label: "India", native: true };
        }
      }
    } catch (_e) {}

    // 1) Trigger: label-association se (khali trigger bhi milega).
    const scoreTrig = (el) => {
      let score = 0;
      const lt = bmLabelTextFor(doc, el).toLowerCase();
      if (/country/.test(lt) && !/country\s*code|dial|\bphone\b/.test(lt)) score += 12;
      if (/country\s*code|dial\s*code|calling\s*code/.test(lt)) score -= 25;
      if (/phone/.test(lt)) score -= 10;
      const role = String(el.getAttribute?.("role") || "").toLowerCase();
      if (role === "combobox") score += 4;
      try { if (el.getAttribute && el.getAttribute("aria-haspopup")) score += 3; } catch (_e) {}
      if (String(el.tagName || "").toUpperCase() === "BUTTON") score += 2;
      return score;
    };
    let trig = null;
    let trigScore = -Infinity;
    try {
      const cands = Array.from(scope.querySelectorAll('[role="combobox"], [aria-haspopup], button, div'));
      for (const el of cands.slice(0, 600)) {
        if (el === scope || isInsideAssistant(el) || !isElementVisible(el)) continue;
        try {
          if (typeof el.closest === "function" && el.closest('[role="listbox"], [role="menu"]')) continue;
        } catch (_e) {}
        const r = String(el.getAttribute?.("role") || "").toLowerCase();
        if (["option", "radio", "menuitem", "listbox", "menu"].includes(r)) continue;
        const s = scoreTrig(el);
        if (s > trigScore) { trigScore = s; trig = el; }
      }
    } catch (_e) {}
    if (!trig || trigScore <= 0) return { selected: false, reason: "Country trigger not found" };

    const ownValueText = () => {
      try {
        return normalizeText(
          [trig.innerText, trig.textContent, trig.value, trig.getAttribute && trig.getAttribute("aria-valuetext")]
            .filter(Boolean).join(" ")
        );
      } catch (_e) { return ""; }
    };
    const showsIndia = () => {
      const t = ownValueText();
      if (/^india$/i.test(t)) return true;
      const stripped = normalizeText(t.replace(/^(country|select\s+a\s+country|select)\s+/i, ""));
      return /^india$/i.test(stripped);
    };
    if (showsIndia()) return { selected: true, label: "India", alreadySelected: true };

    const findCountryListbox = () => {
      let best = null;
      let bestScore = -1;
      try {
        for (const lb of Array.from(doc.body.querySelectorAll('[role="listbox"]'))) {
          if (isInsideAssistant(lb) || !isElementVisible(lb)) continue;
          let score = 1;
          try { if (lb.querySelector("input")) score += 2; } catch (_e) {}
          const txt = normalizeText(lb.innerText || lb.textContent || "");
          if (/afghanistan|albania|algeria|india|united states|canada/i.test(txt)) score += 3;
          if (score > bestScore) { bestScore = score; best = lb; }
        }
      } catch (_e) {}
      return best;
    };
    const isScrollableEl = (el) =>
      el && typeof el.scrollHeight === "number" && typeof el.clientHeight === "number" && el.scrollHeight > el.clientHeight + 10;
    const scrollableOf = (lb) => {
      let best = isScrollableEl(lb) ? lb : null;
      try {
        for (const d of Array.from(lb.querySelectorAll("div, ul, section"))) {
          if (isScrollableEl(d) && (!best || d.scrollHeight - d.clientHeight > best.scrollHeight - best.clientHeight)) best = d;
        }
      } catch (_e) {}
      return best || lb;
    };
    const findIndiaRow = (lb) => {
      const pool = [];
      try {
        const rootEl = lb && typeof lb.querySelectorAll === "function" ? lb : doc.body;
        for (const el of Array.from(rootEl.querySelectorAll('[role="option"], [role="radio"], label, li, div, span'))) pool.push(el);
      } catch (_e) {}
      const hits = pool.filter((el) => {
        if (isInsideAssistant(el) || !isElementVisible(el)) return false;
        if (el.children && el.children.length > 2) return false;
        return /^india$/i.test(normalizeText(el.innerText || el.textContent || ""));
      });
      return (
        hits.find((e) => /^(option|radio)$/.test(String(e.getAttribute?.("role") || "").toLowerCase())) ||
        hits[0] ||
        null
      );
    };
    const tapIndiaRow = (row) => {
      let clickEl = row;
      try {
        const r = typeof row.closest === "function" ? row.closest('[role="option"], [role="radio"], label, button') : null;
        if (r && !isInsideAssistant(r)) clickEl = r;
      } catch (_e) {}
      try {
        if (typeof MouseEvent !== "undefined" && typeof clickEl.dispatchEvent === "function") {
          clickEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
          clickEl.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
        }
      } catch (_e) {}
      try { clickEl.click(); } catch (_e) {}
      try { if (clickEl.style) clickEl.style.outline = "2px solid #10b981"; } catch (_e) {}
    };

    for (let attempt = 0; attempt < 2; attempt++) {
      // Menu khula na ho tabhi click (toggle-close kabhi nahi).
      let lb = findCountryListbox();
      if (!lb) {
        try { trig.click(); } catch (_e) {}
        for (let w = 0; w < 10 && !lb; w++) {
          await sleep(150);
          lb = findCountryListbox();
        }
      }
      if (!lb) continue;

      const container = scrollableOf(lb);
      try { container.scrollTop = 0; } catch (_e) {}
      await sleep(150);
      let row = findIndiaRow(lb);
      if (!row && container !== lb) row = findIndiaRow(null);

      // Virtualized list: scroll karke India row render hone par tap.
      let lastTop = -1;
      let stagnant = 0;
      for (let s = 0; s < 80 && !row; s++) {
        try {
          container.scrollTop = (container.scrollTop || 0) + Math.max(220, Math.floor((container.clientHeight || 320) * 0.9));
        } catch (_e) {}
        try {
          if (typeof Event !== "undefined" && typeof container.dispatchEvent === "function") {
            container.dispatchEvent(new Event("scroll", { bubbles: true }));
          }
        } catch (_e) {}
        await sleep(120);
        row = findIndiaRow(lb);
        if (!row && container !== lb) row = findIndiaRow(null);
        const curTop = container.scrollTop || 0;
        if (curTop === lastTop) stagnant += 1; else stagnant = 0;
        lastTop = curTop;
        if (stagnant >= 4) break;
      }

      // Last resort: listbox search-filter me "India" type karke row tap.
      if (!row) {
        try {
          const searchInp = Array.from(lb.querySelectorAll("input")).find((i) => !isInsideAssistant(i) && isElementVisible(i));
          if (searchInp) {
            try { searchInp.focus(); } catch (_e) {}
            setReactInputValue(searchInp, "India");
            await sleep(600);
            row = findIndiaRow(lb);
          }
        } catch (_e) {}
      }

      if (row) {
        tapIndiaRow(row);
        await sleep(300);
        if (showsIndia()) return { selected: true, label: "India" };
        // Kuch pickers trigger text turant nahi badalte; row tap ho gaya
        // hai to dusri attempt me already-selected check sambhalega.
        if (attempt === 1) return { selected: true, label: "India", unverified: true };
      }
    }
    return { selected: false, reason: "India row not selected in Country list" };
  }

  // ---- WhatsApp Category, dedicated list routine (v3.2.29) ----
  // Live bug (laptop screenshot): Category trigger KHALI box hai, label
  // ("Category" + subtext) upar alag hai; purane selectDropdownByLabel ka
  // retry-click menu ko toggle-CLOSE kar deta tha aur "Show more options"
  // jaisi galat cheez open karne ki koshish hoti thi. Ye routine Country
  // wale pattern par hai: label-association se trigger (display-name
  // input aur "Show more options" decoy excluded), menu EK baar khulta
  // hai, listbox role-priority se scroll karke exact category row TAP
  // hota hai, trigger par value verify hoti hai. Typing sirf search-filter
  // last-resort me; selection hamesha row-tap se.
  async function selectCategoryFromList(doc, customScope, categoryLabel) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function" || !doc || !doc.body) return { selected: false, reason: "No scope" };
    const catText = String(categoryLabel || "Professional Services").trim() || "Professional Services";
    const catRe = new RegExp("^" + catText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i");

    // 0) Native <select> (Category label wali, ya scope ki akeli select).
    try {
      const selects = Array.from(scope.querySelectorAll("select")).filter((el) => !isInsideAssistant(el) && isElementVisible(el));
      for (const sel of selects) {
        const lt = bmLabelTextFor(doc, sel).toLowerCase();
        const assocHit = /categor/.test(lt);
        if (!assocHit && selects.length > 1) continue;
        const hit = Array.from(sel.options || []).find((o) => catRe.test(normalizeText(o.text || o.value)));
        if (hit) {
          try {
            const protoSel = typeof HTMLSelectElement !== "undefined" ? HTMLSelectElement.prototype : Object.getPrototypeOf(sel);
            const setterSel = protoSel && Object.getOwnPropertyDescriptor(protoSel, "value");
            if (sel._valueTracker && typeof sel._valueTracker.setValue === "function") sel._valueTracker.setValue("");
            if (setterSel && typeof setterSel.set === "function") setterSel.set.call(sel, hit.value);
            else sel.value = hit.value;
          } catch (_e) { sel.value = hit.value; }
          sel.dispatchEvent(new Event("input", { bubbles: true }));
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          return { selected: true, label: normalizeText(hit.text), native: true };
        }
      }
    } catch (_e) {}

    // 1) Trigger: Category label association; decoys excluded.
    const scoreTrig = (el) => {
      let score = 0;
      const lt = bmLabelTextFor(doc, el).toLowerCase();
      if (/categor/.test(lt)) score += 12;
      const role = String(el.getAttribute?.("role") || "").toLowerCase();
      const tag = String(el.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return -Infinity;
      if (role === "combobox") score += 4;
      try { if (el.getAttribute && el.getAttribute("aria-haspopup")) score += 3; } catch (_e) {}
      if (tag === "BUTTON") score += 2;
      const own = normalizeText(el.innerText || el.textContent || "");
      if (/show\s+more|more\s+options/i.test(own)) score -= 30;
      if (/display\s*name|profile\s*image/i.test(lt) && !/categor/.test(lt)) score -= 15;
      if (catRe.test(own)) score += 2;
      return score;
    };
    let trig = null;
    let trigScore = -Infinity;
    try {
      const cands = Array.from(scope.querySelectorAll('[role="combobox"], [aria-haspopup], button, div'));
      for (const el of cands.slice(0, 600)) {
        if (el === scope || isInsideAssistant(el) || !isElementVisible(el)) continue;
        try {
          if (typeof el.closest === "function" && el.closest('[role="listbox"], [role="menu"]')) continue;
        } catch (_e) {}
        const r = String(el.getAttribute?.("role") || "").toLowerCase();
        if (["option", "radio", "menuitem", "listbox", "menu"].includes(r)) continue;
        const s = scoreTrig(el);
        if (s > trigScore) { trigScore = s; trig = el; }
      }
    } catch (_e) {}
    if (!trig || trigScore <= 0) return { selected: false, reason: "Category trigger not found" };

    const ownValueText = () => {
      try {
        return normalizeText(
          [trig.innerText, trig.textContent, trig.value, trig.getAttribute && trig.getAttribute("aria-valuetext")]
            .filter(Boolean).join(" ")
        );
      } catch (_e) { return ""; }
    };
    if (catRe.test(ownValueText())) return { selected: true, label: catText, alreadySelected: true };

    const findCategoryListbox = () => {
      let best = null;
      let bestScore = -1;
      try {
        for (const lb of Array.from(doc.body.querySelectorAll('[role="listbox"], [role="menu"]'))) {
          if (isInsideAssistant(lb) || !isElementVisible(lb)) continue;
          let score = 1;
          const txt = normalizeText(lb.innerText || lb.textContent || "");
          if (/professional\s+services|shopping|food\s*&\s*beverage|business\s*services/i.test(txt)) score += 3;
          if (catRe.test(txt)) score += 2;
          if (score > bestScore) { bestScore = score; best = lb; }
        }
      } catch (_e) {}
      return best;
    };
    const isScrollableEl = (el) =>
      el && typeof el.scrollHeight === "number" && typeof el.clientHeight === "number" && el.scrollHeight > el.clientHeight + 10;
    const scrollableOf = (lb) => {
      let best = isScrollableEl(lb) ? lb : null;
      try {
        for (const d of Array.from(lb.querySelectorAll("div, ul, section"))) {
          if (isScrollableEl(d) && (!best || d.scrollHeight - d.clientHeight > best.scrollHeight - best.clientHeight)) best = d;
        }
      } catch (_e) {}
      return best || lb;
    };
    const findCatRow = (lb) => {
      const pool = [];
      try {
        const rootEl = lb && typeof lb.querySelectorAll === "function" ? lb : doc.body;
        for (const el of Array.from(rootEl.querySelectorAll('[role="option"], [role="radio"], label, li, div, span'))) pool.push(el);
      } catch (_e) {}
      const hits = pool.filter((el) => {
        if (isInsideAssistant(el) || !isElementVisible(el)) return false;
        if (el.children && el.children.length > 2) return false;
        return catRe.test(normalizeText(el.innerText || el.textContent || ""));
      });
      return (
        hits.find((e) => /^(option|radio)$/.test(String(e.getAttribute?.("role") || "").toLowerCase())) ||
        hits[0] ||
        null
      );
    };
    const tapCatRow = (row) => {
      let clickEl = row;
      try {
        const r = typeof row.closest === "function" ? row.closest('[role="option"], [role="radio"], label, button') : null;
        if (r && !isInsideAssistant(r)) clickEl = r;
      } catch (_e) {}
      try {
        if (typeof MouseEvent !== "undefined" && typeof clickEl.dispatchEvent === "function") {
          clickEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
          clickEl.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
        }
      } catch (_e) {}
      try { clickEl.click(); } catch (_e) {}
      try { if (clickEl.style) clickEl.style.outline = "2px solid #10b981"; } catch (_e) {}
    };

    for (let attempt = 0; attempt < 2; attempt++) {
      let lb = findCategoryListbox();
      if (!lb) {
        try { trig.click(); } catch (_e) {}
        for (let w = 0; w < 10 && !lb; w++) {
          await sleep(150);
          lb = findCategoryListbox();
        }
      }
      if (!lb) continue;

      const container = scrollableOf(lb);
      try { container.scrollTop = 0; } catch (_e) {}
      await sleep(150);
      let row = findCatRow(lb);
      if (!row && container !== lb) row = findCatRow(null);

      let lastTop = -1;
      let stagnant = 0;
      for (let s = 0; s < 80 && !row; s++) {
        try {
          container.scrollTop = (container.scrollTop || 0) + Math.max(200, Math.floor((container.clientHeight || 300) * 0.9));
        } catch (_e) {}
        try {
          if (typeof Event !== "undefined" && typeof container.dispatchEvent === "function") {
            container.dispatchEvent(new Event("scroll", { bubbles: true }));
          }
        } catch (_e) {}
        await sleep(120);
        row = findCatRow(lb);
        if (!row && container !== lb) row = findCatRow(null);
        const curTop = container.scrollTop || 0;
        if (curTop === lastTop) stagnant += 1; else stagnant = 0;
        lastTop = curTop;
        if (stagnant >= 4) break;
      }

      if (!row) {
        try {
          const searchInp = Array.from(lb.querySelectorAll("input")).find((i) => !isInsideAssistant(i) && isElementVisible(i));
          if (searchInp) {
            try { searchInp.focus(); } catch (_e) {}
            setReactInputValue(searchInp, catText);
            await sleep(600);
            row = findCatRow(lb);
          }
        } catch (_e) {}
      }

      if (row) {
        tapCatRow(row);
        await sleep(300);
        if (catRe.test(ownValueText())) return { selected: true, label: catText };
        if (attempt === 1) return { selected: true, label: catText, unverified: true };
      }
    }
    return { selected: false, reason: `Category '${catText}' not selected` };
  }

  async function selectCustomDropdownOption(doc, triggerPattern, optionPattern, customScope, opts = {}) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return { selected: false, reason: "No scope" };

    // 1. Check native <select> elements first
    const selects = Array.from(scope.querySelectorAll("select")).filter((el) => !isInsideAssistant(el) && isElementVisible(el));
    for (const sel of selects) {
      const opts = Array.from(sel.options || []);
      const hit = opts.find((o) => optionPattern.test(normalizeText(o.text || o.value)));
      if (hit) {
        sel.value = hit.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        return { selected: true, label: normalizeText(hit.text), native: true };
      }
    }

    // 2. Check if option is ALREADY selected in the dropdown trigger text
    const triggers = Array.from(scope.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], div, button')).filter((el) => {
      if (el === scope || isInsideAssistant(el) || !isElementVisible(el)) return false;
      if (el.children && el.children.length > 3) return false;
      const txt = normalizeText([el.innerText, el.textContent, el.getAttribute?.("aria-label")].filter(Boolean).join(" "));
      return triggerPattern.test(txt) && txt.length <= 120;
    });

    for (const trig of triggers) {
      // Never treat a menu/option row as the trigger: a closed-looking
      // container whose text happens to contain the current value is not
      // proof of selection (and skipping it avoids false "already selected").
      const tRole = String(trig.getAttribute?.("role") || "").toLowerCase();
      if (["option", "radio", "menuitem", "listbox", "menu"].includes(tRole)) continue;
      try {
        if (typeof trig.closest === "function" && trig.closest('[role="listbox"], [role="menu"]')) continue;
      } catch (_e) {}
      const curTxt = normalizeText(trig.innerText || trig.textContent || trig.value || "");
      // Floating-label triggers read e.g. "Country India" (label above the
      // value, screenshot 01-33-43): strip the trigger's own label words so
      // the value can match anchored patterns like /^india$/i. Without this,
      // an already-selected India was never recognised, the dropdown kept
      // being re-opened, and Next was never tapped.
      let strippedTxt = curTxt;
      try {
        strippedTxt = normalizeText(curTxt.replace(new RegExp(triggerPattern.source, "gi"), " "));
      } catch (_e) {}
      // Leading-label strip only ("Country India" -> "India"): the global
      // removal above can over-strip when the trigger pattern also matches
      // the value word itself (e.g. /india/i), leaving an empty string.
      const labelStrippedTxt = normalizeText(
        curTxt.replace(/^(country\s*code|country|select\s+a\s+country|select|categor(y|ies)?)\s+/i, "")
      );
      if (optionPattern.test(curTxt) || optionPattern.test(strippedTxt) || optionPattern.test(labelStrippedTxt)) {
        return { selected: true, label: curTxt, alreadySelected: true };
      }
    }

    // 3. Click trigger to open Meta's custom dropdown menu. Several Meta
    //    dropdowns share the same placeholder text, and plain heading/label
    //    fragments also match the trigger pattern — so SCORE the candidates
    //    (real combobox/button/listbox triggers win; headings are penalised)
    //    instead of blindly clicking the first text match, which silently
    //    did nothing and left Auto-Pilot stopped at e.g. Country selection.
    let chosenTrig = null;
    if (triggers.length) {
      let bestScore = -Infinity;
      for (const el of triggers) {
        let score = 0;
        const role = String(el.getAttribute?.("role") || "").toLowerCase();
        const tag = String(el.tagName || "").toUpperCase();
        if (role === "combobox") score += 6;
        if (tag === "BUTTON") score += 4;
        if (el.getAttribute && (el.getAttribute("aria-haspopup") || el.getAttribute("aria-expanded") !== null && el.getAttribute("aria-expanded") !== undefined)) score += 4;
        if (/^(H1|H2|H3|H4|LABEL|LEGEND)$/.test(tag) && role !== "combobox") score -= 8;
        const txt = normalizeText(el.innerText || el.textContent || "");
        if (/^select\b/i.test(txt) && txt.length <= 45) score += 2;
        if (score > bestScore) { bestScore = score; chosenTrig = el; }
      }
    }

    // 4. Open the menu and search visible options anywhere on document.body
    //    (portal menus live outside the modal!). Retry the open once: on
    //    slow devices the first click can toggle an already-open menu closed.
    let lastRes = { selected: false, reason: `Dropdown trigger not found for ${String(triggerPattern)}` };
    if (chosenTrig) {
      // v3.2.29 FIX (live bug): pehle dusri attempt me trigger dobara click
      // ho jata tha aur khula menu BAND ho jata tha — phir India (virtualized
      // list me, scroll kiye bina render hi nahi hota) kabhi mil hi nahi pata
      // tha. Ab: menu pehle se khula hai to click hi nahi karte; ek baar
      // kholkar option dhoondte hain, aur menu khula mile to seedha scroll
      // phase me jate hain (toggle-close kabhi nahi).
      const isDropdownMenuOpen = () => {
        try {
          if (chosenTrig.getAttribute && chosenTrig.getAttribute("aria-expanded") === "true") return true;
        } catch (_e) {}
        try {
          const openMenus = Array.from(
            doc.body.querySelectorAll('[role="listbox"], [role="menu"], [role="radiogroup"]')
          ).filter((el) => !isInsideAssistant(el) && isElementVisible(el));
          return openMenus.length > 0;
        } catch (_e) { return false; }
      };
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!isDropdownMenuOpen()) {
          try { chosenTrig.click(); } catch (_e) {}
        }
        await sleep(400);
        lastRes = await clickDropdownOptionInDocument(doc, optionPattern, scope);
        if (lastRes.selected) return lastRes;
        if (isDropdownMenuOpen()) break;
      }

      // Scroll-and-select fallback: the Country picker is a SELECTION list
      // (radio rows you tap — user-confirmed, not a type-in field). The wanted
      // row may be virtualised out of the DOM until its scrollable list is
      // scrolled, so scroll each candidate list container page-by-page and
      // re-check for the option after every step, then tap its row. No typing
      // into the field or its search box is used for this selection method.
      try {
        const isScrollable = (el) =>
          el &&
          typeof el.scrollHeight === "number" &&
          typeof el.clientHeight === "number" &&
          el.scrollHeight > el.clientHeight + 10;
        const containerCandidates = [];
        const seenContainers = new Set();
        const consider = (el) => {
          if (!el || seenContainers.has(el)) return;
          seenContainers.add(el);
          if (isInsideAssistant(el) || !isElementVisible(el) || !isScrollable(el)) return;
          const role = String(el.getAttribute?.("role") || "").toLowerCase();
          const inScope = Boolean(scope && typeof scope.contains === "function" && scope.contains(el));
          const inMenuish =
            ["listbox", "radiogroup", "menu"].includes(role) ||
            (typeof el.closest === "function" && el.closest('[role="listbox"], [role="radiogroup"], [role="menu"], [role="dialog"]'));
          if (inScope || inMenuish) {
            containerCandidates.push({ el, inScope, roleRank: ["listbox", "radiogroup", "menu"].includes(role) ? 0 : 1 });
          }
        };
        if (doc.body && typeof doc.body.querySelectorAll === "function") {
          for (const el of Array.from(doc.body.querySelectorAll("div, ul, section"))) consider(el);
        }
        containerCandidates.sort((a, b) => (a.inScope === b.inScope ? a.roleRank - b.roleRank : a.inScope ? -1 : 1));
        for (const { el: container } of containerCandidates.slice(0, 4)) {
          try { container.scrollTop = 0; } catch (_e) {}
          await sleep(150);
          lastRes = await clickDropdownOptionInDocument(doc, optionPattern, scope);
          if (lastRes.selected) return lastRes;
          for (let s = 0; s < 64; s++) {
            try {
              container.scrollTop = (container.scrollTop || 0) + Math.max(200, Math.floor((container.clientHeight || 300) * 0.85));
            } catch (_e) {}
            try {
              if (typeof Event !== "undefined" && typeof container.dispatchEvent === "function") {
                container.dispatchEvent(new Event("scroll", { bubbles: true }));
              }
            } catch (_e) {}
            await sleep(110);
            lastRes = await clickDropdownOptionInDocument(doc, optionPattern, scope);
            if (lastRes.selected) return lastRes;
            if (typeof container.scrollHeight === "number" && (container.scrollTop || 0) >= container.scrollHeight - (container.clientHeight || 0)) break;
          }
        }
      } catch (_e) {}

      return lastRes;
    }
    return clickDropdownOptionInDocument(doc, optionPattern, scope);
  }


  /** Filename-like tokens ending in .jpg/.jpeg/.png (never the bare "jpg, png" formats list). */
  function scanAttachedImageFilenames(text) {
    const found = [];
    const re = /[A-Za-z0-9][A-Za-z0-9._\-]*\.(jpe?g|png)\b/gi;
    let m;
    while ((m = re.exec(String(text || ""))) !== null) {
      const name = m[0].trim();
      if (name && !found.some((f) => f.toLowerCase() === name.toLowerCase())) found.push(name);
    }
    return found;
  }

  /**
   * Find the smallest upload-zone container for one heading ("Verify legal
   * business name" / "Verify phone number"): contains that heading, does NOT
   * contain the other heading, and owns a dropdown trigger or file input.
   * Both Meta areas share identical placeholder text, so zone scoping is the
   * only reliable way to pick the right dropdown / file input per area.
   */
  function findUploadZoneRoot(scope, headingPattern, otherHeadingPattern) {
    if (!scope || typeof scope.querySelectorAll !== "function") return null;
    const candidates = [scope, ...Array.from(scope.querySelectorAll("div, section, fieldset, li, span, label, h1, h2, h3, h4"))];
    const hits = [];
    for (const c of candidates) {
      if (isInsideAssistant(c)) continue;
      const txt = normalizeText(c.innerText || c.textContent || "");
      if (!headingPattern.test(txt)) continue;
      if (otherHeadingPattern && otherHeadingPattern.test(txt)) continue;
      const hasControl =
        (typeof c.querySelector === "function" &&
          (c.querySelector('[role="combobox"]') || c.querySelector('[aria-haspopup="listbox"]') || c.querySelector('input[type="file"]') || c.querySelector("select"))) ||
        c === scope;
      if (!hasControl) continue;
      hits.push({ el: c, len: txt.length });
    }
    hits.sort((a, b) => a.len - b.len);
    return hits.length ? hits[0].el : null;
  }

  /**
   * Select a document type inside ONE upload zone only (portal menu is still
   * searched document-wide after that zone's trigger is clicked).
   */
  async function selectZoneDocumentType(doc, headingPattern, otherHeadingPattern, optionPattern, customScope) {
    const scope = customScope || getActiveFormScope(doc);
    const zoneRoot = findUploadZoneRoot(scope, headingPattern, otherHeadingPattern);
    if (!zoneRoot) return { selected: false, zoneFound: false, reason: "Upload zone not found on this screen" };

    // Native <select> inside this zone only
    if (typeof zoneRoot.querySelectorAll === "function") {
      const selects = Array.from(zoneRoot.querySelectorAll("select")).filter((el) => !isInsideAssistant(el));
      for (const sel of selects) {
        const hit = Array.from(sel.options || []).find((o) => optionPattern.test(normalizeText(o.text || o.value)));
        if (hit) {
          sel.value = hit.value;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          return { selected: true, zoneFound: true, label: normalizeText(hit.text), native: true };
        }
      }
    }

    const triggers = Array.from(zoneRoot.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], button, div')).filter((el) => {
      if (el === zoneRoot || isInsideAssistant(el) || !isElementVisible(el)) return false;
      if (el.children && el.children.length > 3) return false;
      const txt = normalizeText([el.innerText, el.textContent, el.getAttribute?.("aria-label")].filter(Boolean).join(" "));
      return txt.length <= 140 && (/select\s+a\s+document\s+type/i.test(txt) || optionPattern.test(txt));
    });
    if (!triggers.length) return { selected: false, zoneFound: true, reason: "Zone dropdown trigger not found" };

    const comboboxes = triggers.filter((el) => String(el.getAttribute?.("role") || "").toLowerCase() === "combobox");
    const trig = comboboxes.length ? comboboxes[0] : triggers[0];
    const curTxt = normalizeText(trig.innerText || trig.textContent);
    if (optionPattern.test(curTxt)) return { selected: true, zoneFound: true, alreadySelected: true, label: curTxt };

    trig.click();
    await sleep(350);
    const res = await clickDropdownOptionInDocument(doc, optionPattern, scope);
    return { ...res, zoneFound: true };
  }

  /**
   * Remove already-attached .jpg/.png screenshot previews in Meta's upload
   * areas by clicking their preview remove/trash button. Only buttons whose
   * label says remove/delete/trash are clicked first; an icon-only button
   * inside the small preview container itself is accepted as a fallback.
   * Returns { clicked, filenames } — caller re-scans to confirm removal.
   */
  function removeScreenshotPreviews(doc, customScope) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return { clicked: 0, filenames: [] };
    const scopeText = normalizeText(scope.innerText || scope.textContent || "");
    const filenames = scanAttachedImageFilenames(scopeText);
    if (!filenames.length) return { clicked: 0, filenames: [] };

    const candidates = [scope, ...Array.from(scope.querySelectorAll("div, section, span, li, figure"))].filter((el) => !isInsideAssistant(el));
    const containers = candidates
      .map((el) => ({ el, txt: normalizeText(el.innerText || el.textContent || "") }))
      .filter((c) => filenames.some((f) => c.txt.toLowerCase().includes(f.toLowerCase())))
      .sort((a, b) => a.txt.length - b.txt.length);

    const clickedEls = new Set();
    let clicked = 0;
    for (const { el: container, txt } of containers) {
      if (clicked >= filenames.length) break;
      if (typeof container.querySelectorAll !== "function") continue;
      const btns = Array.from(container.querySelectorAll('button, [role="button"], a[role="button"]')).filter(
        (b) => !isInsideAssistant(b) && isElementVisible(b) && !clickedEls.has(b)
      );
      const labeled = btns.find((b) => /remove|delete|trash/i.test(normalizeText([b.innerText, b.textContent, b.getAttribute?.("aria-label"), b.getAttribute?.("title")].filter(Boolean).join(" "))));
      const iconOnly = !labeled && txt.length < 300 ? btns.find((b) => !normalizeText([b.innerText, b.textContent, b.getAttribute?.("aria-label")].filter(Boolean).join(" "))) : null;
      const target = labeled || iconOnly;
      if (!target) continue;
      try {
        target.click();
        clickedEls.add(target);
        clicked += 1;
      } catch (_err) {}
    }
    return { clicked, filenames };
  }

  /**
   * Select a dropdown option by its visible LABEL (WhatsApp Category fix):
   * the real trigger is an EMPTY box sitting under its label ("Category" +
   * subtext above, blank trigger with a chevron) — trigger-text matching can
   * never find it. This climbs from the label element to the nearest
   * container owning a select/combobox/button trigger, opens it (tap only —
   * this is a SELECT field, never typed into), then picks the option,
   * with a scroll-search fallback for long virtualised lists.
   */
  async function selectDropdownByLabel(doc, labelPattern, optionPattern, customScope) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function" || !doc || !doc.body) return { selected: false, reason: "No scope" };
    const accTxt = (el) => normalizeText([el.innerText || el.textContent, el.getAttribute?.("aria-label"), el.getAttribute?.("title")].filter(Boolean).join(" "));

    // 1) Native <select> associated with the label (or the only select in scope)
    const selects = Array.from(scope.querySelectorAll("select")).filter((el) => !isInsideAssistant(el) && isElementVisible(el));
    for (const sel of selects) {
      const assoc = normalizeText([sel.getAttribute?.("aria-label"), sel.id, sel.name].filter(Boolean).join(" "));
      if (!labelPattern.test(assoc) && selects.length > 1) continue;
      const hit = Array.from(sel.options || []).find((o) => optionPattern.test(normalizeText(o.text || o.value)));
      if (hit) {
        // React value-tracker bypass: seedha .value set karne par React
        // controlled <select> change ko "koi badlav nahi" samajh kar ignore
        // kar deta hai — prototype setter se tracker ko pehle reset karo.
        try {
          const protoSel = typeof HTMLSelectElement !== "undefined" ? HTMLSelectElement.prototype : Object.getPrototypeOf(sel);
          const setterSel = protoSel && Object.getOwnPropertyDescriptor(protoSel, "value");
          if (sel._valueTracker && typeof sel._valueTracker.setValue === "function") sel._valueTracker.setValue("");
          if (setterSel && typeof setterSel.set === "function") setterSel.set.call(sel, hit.value);
          else sel.value = hit.value;
        } catch (_e) { sel.value = hit.value; }
        sel.dispatchEvent(new Event("input", { bubbles: true }));
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        return { selected: true, label: normalizeText(hit.text), native: true };
      }
    }

    // 2) Label-associated custom trigger candidates (nearest container wins)
    const labels = Array.from(scope.querySelectorAll("label, span, div, p, h1, h2, h3, h4"))
      .filter((el) => !isInsideAssistant(el) && isElementVisible(el))
      .map((el) => ({ el, txt: normalizeText(el.textContent || "") }))
      .filter((h) => h.txt.length > 0 && h.txt.length <= 60 && labelPattern.test(h.txt))
      .sort((a, b) => a.txt.length - b.txt.length);
    const candMap = new Map();
    const addCand = (t) => {
      if (t && t !== scope && !isInsideAssistant(t) && isElementVisible(t) && !candMap.has(t)) candMap.set(t, true);
    };
    for (const { el: lab } of labels.slice(0, 3)) {
      const forId = lab.getAttribute?.("for");
      if (forId && typeof doc.getElementById === "function") {
        try {
          const t = doc.getElementById(forId);
          if (t && (typeof scope.contains !== "function" || scope.contains(t))) addCand(t);
        } catch (_e) {}
      }
      let cur = lab.parentElement;
      for (let lvl = 0; lvl < 6 && cur && cur !== doc.body; lvl++) {
        if (typeof cur.querySelectorAll === "function") {
          cur.querySelectorAll('select, [role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], button, [role="button"]').forEach(addCand);
        }
        if (candMap.size) break;
        cur = cur.parentElement;
      }
      if (candMap.size) break;
    }
    // Any combobox in scope whose own aria-label matches the label pattern
    Array.from(scope.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"]')).forEach((t) => {
      if (labelPattern.test(accTxt(t))) addCand(t);
    });

    let chosen = null;
    let best = -Infinity;
    for (const t of candMap.keys()) {
      let s = 0;
      const role = String(t.getAttribute?.("role") || "").toLowerCase();
      const tag = String(t.tagName || "").toUpperCase();
      if (tag === "SELECT") s += 6;
      if (role === "combobox") s += 6;
      if (tag === "BUTTON") s += 4;
      if (t.getAttribute && (t.getAttribute("aria-haspopup") || t.getAttribute("aria-expanded") !== null)) s += 4;
      const txt = accTxt(t);
      if (!txt) s += 2; // empty trigger box directly under its label
      try { if (typeof t.querySelector === "function" && t.querySelector("svg")) s += 1; } catch (_e) {}
      if (txt.length > 140) s -= 10;
      if (s > best) { best = s; chosen = t; }
    }
    if (!chosen) return { selected: false, reason: `Dropdown trigger for label ${String(labelPattern)} not found` };

    const curTxt0 = normalizeText(chosen.innerText || chosen.textContent || chosen.value || "");
    if (optionPattern.test(curTxt0)) return { selected: true, alreadySelected: true, label: curTxt0 };
    if (String(chosen.tagName || "").toUpperCase() === "SELECT") {
      const hit = Array.from(chosen.options || []).find((o) => optionPattern.test(normalizeText(o.text || o.value)));
      if (hit) {
        try {
          const protoSel2 = typeof HTMLSelectElement !== "undefined" ? HTMLSelectElement.prototype : Object.getPrototypeOf(chosen);
          const setterSel2 = protoSel2 && Object.getOwnPropertyDescriptor(protoSel2, "value");
          if (chosen._valueTracker && typeof chosen._valueTracker.setValue === "function") chosen._valueTracker.setValue("");
          if (setterSel2 && typeof setterSel2.set === "function") setterSel2.set.call(chosen, hit.value);
          else chosen.value = hit.value;
        } catch (_e) { chosen.value = hit.value; }
        chosen.dispatchEvent(new Event("change", { bubbles: true }));
        return { selected: true, label: normalizeText(hit.text), native: true };
      }
    }

    let lastRes = { selected: false, reason: `Dropdown option not found for ${String(optionPattern)}` };
    // v3.2.29: menu khula ho to dobara click NAHI (toggle-close bug —
    // Category jaise khali-trigger dropdowns me dusra tap menu band kar
    // deta tha). Sirf band menu par hi trigger tap hota hai.
    const menuOpenNow2 = () => {
      try { if (chosen.getAttribute && chosen.getAttribute("aria-expanded") === "true") return true; } catch (_e) {}
      try {
        return Array.from(doc.body.querySelectorAll('[role="listbox"], [role="menu"]')).some(
          (el) => !isInsideAssistant(el) && isElementVisible(el)
        );
      } catch (_e) { return false; }
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!menuOpenNow2()) {
        try {
          tapElementRobust(chosen, { pointer: attempt > 0 });
        } catch (_e) {
          try { chosen.click(); } catch (_e2) {}
        }
      }
      await sleep(450);
      lastRes = await clickDropdownOptionInDocument(doc, optionPattern, scope);
      if (lastRes.selected) return lastRes;
      if (menuOpenNow2()) break;
    }

    // Scroll-search fallback: long virtualised option lists (e.g. WhatsApp
    // categories) — scroll each menu container and re-check after every step.
    try {
      const isScrollable = (el) =>
        el && typeof el.scrollHeight === "number" && typeof el.clientHeight === "number" && el.scrollHeight > el.clientHeight + 10;
      const seen = new Set();
      const containers = [];
      for (const el of Array.from(doc.body.querySelectorAll("div, ul, section"))) {
        if (seen.has(el) || isInsideAssistant(el) || !isElementVisible(el) || !isScrollable(el)) continue;
        seen.add(el);
        const role = String(el.getAttribute?.("role") || "").toLowerCase();
        const menuish =
          ["listbox", "menu"].includes(role) ||
          (typeof el.closest === "function" && el.closest('[role="listbox"], [role="menu"], [role="dialog"]'));
        if (menuish) containers.push(el);
      }
      for (const c of containers.slice(0, 4)) {
        try { c.scrollTop = 0; } catch (_e) {}
        await sleep(150);
        lastRes = await clickDropdownOptionInDocument(doc, optionPattern, scope);
        if (lastRes.selected) return lastRes;
        for (let sstep = 0; sstep < 14; sstep++) {
          try { c.scrollTop = (c.scrollTop || 0) + Math.max(200, Math.floor((c.clientHeight || 300) * 0.8)); } catch (_e) {}
          await sleep(160);
          lastRes = await clickDropdownOptionInDocument(doc, optionPattern, scope);
          if (lastRes.selected) return lastRes;
        }
      }
    } catch (_e) {}
    return lastRes;
  }

  /**
   * Cut/remove a document that is ALREADY added in Meta's upload areas
   * (user instruction: "agar pehle se koi document add hai to use cut kar
   * do, phir select karo as usual"). Per zone (legal-name / phone): if a
   * file preview/filename is showing (or the input already holds a file,
   * or Meta shows "only upload 1 document"), tap that preview's
   * remove/cut (×) button. Empty zones are skipped untouched so the normal
   * attach path runs exactly as before.
   * Returns { clicked, zonesWithPreview }.
   */
  function removeExistingUploadPreviews(doc, customScope, expectedFilename) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return { clicked: 0, zonesWithPreview: 0 };
    const zoneRoots = [];
    const zoneSpecs = [
      [/verify\s+legal\s+business\s+name/i, /verify\s+phone\s+number/i],
      [/verify\s+phone\s+number/i, /verify\s+legal\s+business\s+name/i],
    ];
    for (const [hp, ohp] of zoneSpecs) {
      try {
        const z = findUploadZoneRoot(scope, hp, ohp);
        if (z && !zoneRoots.includes(z)) zoneRoots.push(z);
      } catch (_e) {}
    }
    if (!zoneRoots.length) zoneRoots.push(scope);

    const filenameRe = /[A-Za-z0-9][A-Za-z0-9._\-() ]{0,90}\.(pdf|jpe?g|png)\b/i;
    const accTxt = (el) => normalizeText([el.innerText || el.textContent, el.getAttribute?.("aria-label"), el.getAttribute?.("title")].filter(Boolean).join(" "));
    let clicked = 0;
    let zonesWithPreview = 0;
    const clickedEls = new Set();

    for (const zone of zoneRoots) {
      const zoneTxt = normalizeText(zone.innerText || zone.textContent || "");
      const inputs =
        typeof zone.querySelectorAll === "function"
          ? Array.from(zone.querySelectorAll('input[type="file"]')).filter((el) => !isInsideAssistant(el))
          : [];
      const hasFile = inputs.some((i) => i.files && i.files.length);
      const nameMatch = zoneTxt.match(filenameRe);
      const onlyOneMsg = /only upload 1 document|already uploaded/i.test(zoneTxt);
      if (!hasFile && !nameMatch && !onlyOneMsg) continue; // nothing added here — normal attach path
      // User instruction (final): BM verification upload me pehle se kuch bhi
      // laga ho — naam same ho ya alag — HAR BAAR cut karke extension ka
      // stored original PDF fresh attach hoga. Har zone ka × alag dabega
      // (pehle zone ka cross dusre zone ko nahi kaat-ta). Pilot is cut ko
      // modal ki ek entry par hi karta hai taaki cut+attach loop na bane.
      zonesWithPreview += 1;

      const needle = nameMatch ? nameMatch[0].toLowerCase() : "";
      const containers = [zone, ...Array.from(zone.querySelectorAll("div, span, li, figure, section"))]
        .filter((el) => !isInsideAssistant(el))
        .map((el) => ({ el, txt: normalizeText(el.innerText || el.textContent || "") }))
        .filter((c) => (needle ? c.txt.toLowerCase().includes(needle) : c.txt.length <= 300))
        .sort((a, b) => a.txt.length - b.txt.length);
      const btnsOf = (rootEl) =>
        typeof rootEl.querySelectorAll === "function"
          ? Array.from(rootEl.querySelectorAll('button, [role="button"], a[role="button"]')).filter(
              (b) => !isInsideAssistant(b) && isElementVisible(b) && !clickedEls.has(b)
            )
          : [];
      let cutBtn = null;
      for (const { el: container, txt } of containers.slice(0, 6)) {
        const btns = btnsOf(container);
        if (!btns.length) continue;
        cutBtn =
          btns.find((b) => /remove|delete|trash|cut/i.test(accTxt(b))) ||
          btns.find((b) => /^[×✕✖x]$/i.test(accTxt(b))) ||
          (txt.length < 300 ? btns.find((b) => !accTxt(b)) : null);
        if (cutBtn) break;
      }
      if (!cutBtn) {
        cutBtn = btnsOf(zone).find((b) => /remove|delete|trash|cut/i.test(accTxt(b)) || /^[×✕✖x]$/i.test(accTxt(b)));
      }
      if (cutBtn) {
        try {
          tapElementRobust(cutBtn);
          clickedEls.add(cutBtn);
          clicked += 1;
        } catch (_e) {}
      }
    }
    return { clicked, zonesWithPreview };
  }

  /**
   * Click an autocomplete suggestion popup after typing into Meta's State / Town / City box.
   */
  async function selectAutocompleteSuggestion(doc, typedValue) {
    const target = normalizeText(typedValue).toLowerCase();
    if (!target || !doc || !doc.body) return false;
    await sleep(350);
    const options = Array.from(doc.body.querySelectorAll('[role="option"], [role="listbox"] div, li')).filter((el) => {
      if (isInsideAssistant(el) || !isElementVisible(el)) return false;
      const txt = normalizeText(el.innerText || el.textContent).toLowerCase();
      return txt === target || txt.startsWith(target) || txt.includes(target);
    });
    if (options.length) {
      options[0].click();
      return true;
    }
    return false;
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
   * Attach unmodified original Udyam .pdf to EVERY empty Meta upload area
   * (legal-name zone + phone zone; inputs are usually visually hidden).
   * Zones already showing the PDF are kept, zones showing a .jpg/.png
   * screenshot are reported (never silently overwritten), disabled inputs
   * (document type not chosen yet) are reported with guidance.
   */
  function attachOriginalPdfToVisibleInput(doc, pdfPayload, customScope) {
    const scope = customScope || getActiveFormScope(doc);
    const collectInputs = (root) =>
      root && typeof root.querySelectorAll === "function"
        ? Array.from(root.querySelectorAll('input[type="file"]')).filter((el) => !isInsideAssistant(el))
        : [];
    let allFileInputs = collectInputs(scope);
    if (!allFileInputs.length && doc && doc.body && scope !== doc.body) {
      // Modal detection may have picked a small container; Meta upload inputs
      // (incl. portal-rendered ones) still live directly in the page.
      allFileInputs = collectInputs(doc.body);
    }
    const scopeText = normalizeText((scope && (scope.innerText || scope.textContent)) || "");
    const imageFilenames = scanAttachedImageFilenames(scopeText);

    if (!pdfPayload || !pdfPayload.base64) {
      return {
        attached: false,
        has_screenshot_warning: imageFilenames.length > 0,
        screenshotCount: 0,
        totalFileInputs: allFileInputs.length,
        reason: "No original Udyam PDF is stored locally yet. Upload your official Udyam .pdf in the extension dashboard first.",
      };
    }

    const filename = pdfPayload.filename || "udyam_certificate.pdf";

    if (!allFileInputs.length) {
      const uploadBtns = findVisibleMetaButtons(doc, scope).filter((b) => /upload|add\s+document|choose\s+file|select\s+file/i.test(b.text));
      uploadBtns.forEach((b) => {
        if (b.element && b.element.style) {
          b.element.style.outline = "3px solid #4f46e5";
          b.element.style.boxShadow = "0 0 0 4px rgba(79,70,229,0.22)";
        }
      });
      return {
        attached: false,
        has_screenshot_warning: imageFilenames.length > 0,
        screenshotCount: 0,
        totalFileInputs: 0,
        filename,
        highlighted_upload_buttons: uploadBtns.map((b) => b.text),
        reason: uploadBtns.length
          ? `No upload slot is open in this dialog yet, so the PDF could not be attached automatically. First select a document type in EACH area (Verify legal business name -> 'UDYAM Registration Certificate (MSME)'; Verify phone number -> 'Business Registration or License Document'), then press Attach PDF again — or click the highlighted Upload button in Meta and choose: ${filename}`
          : `No upload slot visible yet. Select a document type in each upload area first, then press Attach PDF again. Original PDF ready: ${filename}`,
      };
    }

    let file;
    try {
      const bytes = base64ToUint8Array(pdfPayload.base64);
      file = new File([bytes], filename, { type: "application/pdf", lastModified: Date.now() });
    } catch (_err) {
      return {
        attached: false,
        has_screenshot_warning: imageFilenames.length > 0,
        screenshotCount: 0,
        totalFileInputs: allFileInputs.length,
        filename,
        reason: "The stored original PDF could not be read (stored data invalid). Drop your Udyam .pdf into the extension dashboard again, then retry Attach PDF.",
      };
    }

    let attachedCount = 0;
    let alreadyAttachedCount = 0;
    let screenshotCount = 0;
    let disabledCount = 0;
    let failedCount = 0;

    for (const input of allFileInputs) {
      const existing = input.files && input.files.length ? input.files[0] : null;
      if (existing && /\.pdf$/i.test(existing.name || "")) {
        alreadyAttachedCount += 1;
        continue;
      }
      if (existing) {
        screenshotCount += 1;
        continue;
      }
      if (input.disabled) {
        disabledCount += 1;
        continue;
      }
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        try {
          const dt = new DataTransfer();
          dt.items.add(file);
          if (attempt === 0) {
            input.files = dt.files;
            if (!input.files || !input.files.length) {
              try {
                Object.defineProperty(input, "files", { value: dt.files, configurable: true });
              } catch (_e2) {}
            }
          } else {
            try {
              Object.defineProperty(input, "files", { value: dt.files, configurable: true });
            } catch (_e2) {
              input.files = dt.files;
            }
          }
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
          ok = Boolean(input.files && input.files.length && /\.pdf$/i.test(input.files[0].name || filename));
        } catch (_err) {
          ok = false;
        }
      }
      if (ok) attachedCount += 1;
      else failedCount += 1;
    }

    const totalFileInputs = allFileInputs.length;
    const emptyRemaining = failedCount + disabledCount;
    const textScreenshot = imageFilenames.length > 0;
    const attached = attachedCount + alreadyAttachedCount > 0;
    const allPdfAttached =
      attached && screenshotCount === 0 && !textScreenshot && emptyRemaining === 0 && attachedCount + alreadyAttachedCount === totalFileInputs;

    const parts = [];
    if (attachedCount) parts.push(`attached the original PDF to ${attachedCount} upload area(s)`);
    if (alreadyAttachedCount) parts.push(`${alreadyAttachedCount} area(s) already showed the PDF`);
    if (screenshotCount || textScreenshot) parts.push(`a .jpg/.png screenshot is still attached in Meta — click the trash icon on that preview so the PDF can take its place`);
    if (disabledCount) parts.push(`${disabledCount} upload area(s) are still greyed out — select a document type there first (legal name: UDYAM Registration Certificate (MSME); phone: Business Registration or License Document)`);
    if (failedCount) parts.push(`${failedCount} upload area(s) did not accept the file — click that area's Upload bar in Meta and choose: ${filename}`);
    if (!parts.length) parts.push(`no upload area was ready yet — select a document type in each area, then press Attach PDF again`);

    return {
      attached,
      attachedCount,
      alreadyAttachedCount,
      screenshotCount,
      disabledCount,
      failedCount,
      totalFileInputs,
      allPdfAttached,
      has_screenshot_warning: screenshotCount > 0 || textScreenshot,
      filename,
      sha256: pdfPayload.sha256 || "",
      reason: `Attached check: ${parts.join("; ")}. (${filename})`,
    };
  }

  /**
   * Find visible Meta action buttons inside active modal or page.
   * Explicitly flags is_final_submit: true so Auto-Pilot NEVER auto-clicks final Submit!
   */
  function findVisibleMetaButtons(doc, customScope) {
    const scope = customScope || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return [];
    const els = Array.from(scope.querySelectorAll('button, [role="button"], a[role="button"]'));
    const results = [];
    for (const el of els) {
      if (isInsideAssistant(el) || !isElementVisible(el)) continue;
      let txt = normalizeText(el.innerText || el.textContent || "");
      if (txt.length < 3) {
        // Icon-only buttons (e.g. "+ Add" WhatsApp) carry their name in aria-label/title.
        txt = normalizeText(el.getAttribute?.("aria-label") || el.getAttribute?.("title") || txt);
      }
      if (!txt || txt.length > 65) continue;
      const isSubmit = isFinalSubmitButtonText(txt);
      const isDisabled = Boolean(el.disabled || el.getAttribute?.("aria-disabled") === "true");
      if (
        isSubmit ||
        /start\s+verification|get\s+started|continue|next|back|edit\b|upload\b|my\s+business\s+isn'?t\s+listed|save\b|save\s+changes|send\s+text|confirm\b|add\b|create|done|finish|pending|verified/i.test(
          txt
        )
      ) {
        results.push({ text: txt, is_final_submit: isSubmit, disabled: isDisabled, element: el });
      }
    }
    return results;
  }

  function isVisuallyPresented(el) {
    if (!el) return false;
    if (el.type === "hidden") return false;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
    if (typeof window !== "undefined" && window.getComputedStyle) {
      try {
        const st = window.getComputedStyle(el);
        if (st && (st.display === "none" || st.visibility === "hidden")) return false;
      } catch (_e) {}
    }
    if (typeof el.getBoundingClientRect === "function") {
      try {
        const rect = el.getBoundingClientRect();
        if (rect && rect.width === 0 && rect.height === 0) return false;
      } catch (_e) {}
    }
    return true;
  }

  function isPrimaryStyledButton(el) {
    try {
      const cls = `${el.className || ""} ${el.getAttribute?.("class") || ""}`;
      if (/primary/i.test(cls)) return true;
      const variant = el.getAttribute?.("data-variant") || el.getAttribute?.("data-color-scheme");
      if (variant && /primary|blue|accent/i.test(String(variant))) return true;
      if (typeof window !== "undefined" && window.getComputedStyle) {
        const st = window.getComputedStyle(el);
        const bg = (st && (st.backgroundColor || st.background)) || "";
        const m = String(bg).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (m) {
          const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
          // Meta primary blue (#1877f2 / #0064d1 family): blue channel dominant.
          if (b >= 110 && b > r * 1.35 && b > g * 1.15) return true;
        }
      }
    } catch (_e) {}
    return false;
  }

  /**
   * Find Meta's PRIMARY (blue) action button on Security Centre home.
   * Priority: "Start verification" > "Continue" > resume/restart/get-started
   * style labels > any other blue primary-styled button. Negative/secondary
   * labels (Cancel, Back, Close, Edit, Add, Learn more...) are never chosen,
   * and final Submit is never returned. Disabled buttons ARE returned (with
   * disabled=true) so the pilot can wait/retry while Meta finishes loading
   * instead of wrongly concluding anything from page text.
   */
  function isAfterInDocument(doc, base, el) {
    if (!doc || !base || !el || base === el) return false;
    if (typeof base.compareDocumentPosition === "function" && typeof el.compareDocumentPosition === "function") {
      try { return (base.compareDocumentPosition(el) & 4) !== 0; } catch (_e) { /* DFS fallback below */ }
    }
    let seenBase = false;
    let result = false;
    const walk = (node) => {
      if (!node || result) return;
      if (node === base) { seenBase = true; return; }
      if (seenBase && node === el) { result = true; return; }
      const kids = node.children || node.childNodes;
      if (kids) Array.from(kids).forEach(walk);
    };
    walk(doc.body);
    return result;
  }

  /**
   * Find Meta's Business Verification action button on Security Centre home.
   * TEXT-FIRST (user report: "it clicks any blue button — look at the text"):
   * primary-blue styling alone NEVER qualifies. A button qualifies only if
   *   (a) its TEXT is a verification action — "Start verification",
   *       "Continue (verification)", Resume/Restart/Get started, Verify now,
   *       Proceed, or contains verify/continue/resume/start; OR
   *   (b) it sits INSIDE the Business verification card (anchored) with a
   *       non-blacklisted label — covering "some other button at that same
   *       place" (e.g. an unfamiliar label Meta shows there).
   * Anchored candidates outrank identical labels elsewhere on the page, so a
   * random blue "OPEN"/"Add" banner or other card's button can never win.
   * Disabled buttons are returned (disabled=true) so the pilot can retry
   * while Meta finishes loading. Final Submit is never returned.
   */
  function findPrimaryMetaButton(doc, customScope) {
    const scope = customScope || (doc && doc.body) || getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return null;
    const isAnchoredInVerificationCard = (el) => {
      let cur = el.parentElement;
      for (let i = 0; i < 7 && cur && cur !== doc.body; i++) {
        const txt = normalizeText(cur.innerText || cur.textContent || "");
        if (/business\s+verification/i.test(txt) && txt.length <= 1600) return true;
        cur = cur.parentElement;
      }
      return false;
    };
    const els = Array.from(scope.querySelectorAll('button, [role="button"], a[role="button"], a[href]'));
    let best = null;
    for (const el of els) {
      if (!el || isInsideAssistant(el) || !isVisuallyPresented(el)) continue;
      const txt = normalizeText(
        el.innerText || el.textContent || el.getAttribute?.("aria-label") || el.getAttribute?.("title") || ""
      );
      if (!txt || txt.length > 65) continue;
      const low = txt.toLowerCase();
      if (isFinalSubmitButtonText(txt)) continue;
      if (
        /^(cancel|back|close|dismiss|skip|not now|remind me later|learn more|view details|see more|show less|manage|settings|help|edit\b|delete|remove|add\b|\+\s*add\b|upload|download|share|copy|log out|sign out|turn on|turn off|open\b|export\b|get app|install\b)/.test(low) ||
        /\b(cancel|dismiss)\b/.test(low)
      ) {
        continue;
      }
      let textScore = 0;
      if (/^start\s+verification$/i.test(txt)) textScore = 100;
      else if (/^continue(\s+verification)?$/i.test(txt)) textScore = 92;
      else if (/^(resume|restart|retry)\b/i.test(txt) || /\b(resume|restart|retry)\b[^.]{0,24}\bverif/i.test(txt)) textScore = 88;
      else if (/^get\s+started$/i.test(txt)) textScore = 82;
      else if (/\b(verify now|start now|begin|proceed)\b/i.test(txt)) textScore = 72;
      else if (/\b(verify|verification|continue|resume|start)\b/i.test(txt)) textScore = 64;
      const anchored = isAnchoredInVerificationCard(el);
      // Text is mandatory unless the button is at the verification place.
      if (!(textScore >= 64 || anchored)) continue;
      const primaryStyled = isPrimaryStyledButton(el);
      let score = (textScore >= 64 ? textScore : 55) + (anchored ? 25 : 0) + (primaryStyled ? 5 : 0);
      if (String(el.tagName || "").toUpperCase() === "BUTTON") score += 3;
      const cand = {
        text: txt,
        element: el,
        disabled: Boolean(el.disabled || el.getAttribute?.("aria-disabled") === "true"),
        primary_styled: primaryStyled,
        anchored,
        score,
      };
      if (!best || cand.score > best.score) best = cand;
    }
    return best;
  }

  /**
   * Find the CORRECT "+ Add" button on the WhatsApp accounts list page
   * (screenshot: blue "+ Add" at top-right, after the "WhatsApp accounts"
   * heading). Text must be exactly "+ Add" / "Add" / "Add account" or an
   * "Add WhatsApp..." label — "Add people/admin/payment..." are excluded.
   */
  function findWhatsAppAddButton(doc) {
    if (!doc || !doc.body || typeof doc.body.querySelectorAll !== "function") return null;
    const heading = Array.from(doc.body.querySelectorAll("h1, h2, h3, h4, div, span"))
      .find((el) => !isInsideAssistant(el) && isElementVisible(el) && /^whats\s*app\s+accounts?$/i.test(normalizeText(el.textContent || ""))) || null;
    // Screenshot layout: "Search by phone number" box with the blue +Add at its right end.
    let searchRect = null;
    try {
      const searchInput = Array.from(doc.body.querySelectorAll('input[type="search"], input[placeholder], input[aria-label]')).find(
        (el) =>
          !isInsideAssistant(el) &&
          isElementVisible(el) &&
          /search by phone/i.test(
            normalizeText([el.getAttribute?.("placeholder"), el.getAttribute?.("aria-label")].filter(Boolean).join(" "))
          )
      );
      if (searchInput && typeof searchInput.getBoundingClientRect === "function") searchRect = searchInput.getBoundingClientRect();
    } catch (_e) {}

    let best = null;
    const els = Array.from(
      doc.body.querySelectorAll('button, [role="button"], a[role="button"], a[href], div[tabindex], span[tabindex]')
    );
    for (const el of els) {
      if (!el || isInsideAssistant(el) || !isVisuallyPresented(el)) continue;
      const txtRaw = normalizeText(
        el.innerText || el.textContent || el.getAttribute?.("aria-label") || el.getAttribute?.("title") || ""
      );
      if (!txtRaw || txtRaw.length > 90) continue;
      const txt = txtRaw.toLowerCase();
      // Never an existing account's row/action (Details/Assign/Edit...) — those taps open account info.
      if (/\b(assign|details|people|partners|access|remove|delete|edit|manage|disconnect)\b/.test(txt)) continue;
      // Must look like an ADD action at the START of its label. Prefix match (not
      // anchored end): Meta buttons often duplicate hidden text ("+ Add + Add").
      let score = 0;
      if (/^\+?\s*add\b/.test(txt)) score += 40;
      else if (/\badd\s+(a\s+)?whatsapps?\b/.test(txt)) score += 35;
      else if (/^create\b/.test(txt) && /whats/.test(txt)) score += 30;
      else continue;
      if (/whats/.test(txt)) score += 10;
      try {
        if (heading && isAfterInDocument(doc, heading, el)) score += 20;
      } catch (_e) {}
      if (isPrimaryStyledButton(el)) score += 15;
      try {
        const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
        if (r && searchRect && Math.abs(r.top - searchRect.top) < 70 && r.left >= searchRect.left - 5) score += 25;
      } catch (_e) {}
      try {
        if (typeof el.closest === "function" && el.closest('tr, [role="row"]')) score -= 40;
      } catch (_e) {}
      const cand = { text: txtRaw, element: el, score };
      if (!best || cand.score > best.score) best = cand;
    }
    return best && best.score >= 40 ? best : null;
  }

  /**
   * Tap an element the way a finger would: pointer sequence on the element
   * and on its inner clickable child (Comet often binds the handler to the
   * inner span/div), then a real .click() on both. Bare .click() on the
   * outer wrapper can miss when the handler sits inside.
   */
  function tapElementRobust(el, opts = {}) {
    if (!el) return false;
    // Choose ONE click target. The previous version clicked the inner
    // span/svg AND the button itself — two click events on toggle-style
    // Comet controls (e.g. the Business-details pencil drawer) open and
    // instantly close the editor, so the tap looked dead and the user
    // still had to tap the pencil manually.
    let target = el;
    try {
      const tag = String(el.tagName || "").toUpperCase();
      const role = String(el.getAttribute?.("role") || "").toLowerCase();
      const nativelyClickable = tag === "BUTTON" || tag === "A" || role === "button" || role === "menuitem" || role === "option";
      if (!nativelyClickable && typeof el.querySelector === "function") {
        const inner = el.querySelector('button, [role="button"], a[role="button"], a[href], [tabindex]');
        if (inner && inner !== el) target = inner;
      }
    } catch (_e) {}
    let evOpts = { bubbles: true, cancelable: true };
    try {
      const r = typeof target.getBoundingClientRect === "function" ? target.getBoundingClientRect() : null;
      if (r && r.width) evOpts = { ...evOpts, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    } catch (_e) {}
    try {
      if (opts.pointer && typeof PointerEvent !== "undefined" && typeof target.dispatchEvent === "function") {
        target.dispatchEvent(new PointerEvent("pointerdown", evOpts));
        target.dispatchEvent(new PointerEvent("pointerup", evOpts));
      }
      if (typeof MouseEvent !== "undefined" && typeof target.dispatchEvent === "function") {
        target.dispatchEvent(new MouseEvent("mousedown", evOpts));
        target.dispatchEvent(new MouseEvent("mouseup", evOpts));
      }
    } catch (_e) {}
    try {
      target.click?.();
    } catch (_e) {
      return false;
    }
    return true;
  }

  /**
   * Safely click a specific visible Meta navigation button matching pattern.
   * HARD GUARD: Refuses to click any final Submit button unless allowFinalSubmit === true!
   */
  function clickSafeMetaButton(doc, pattern, opts = {}) {
    const allowFinalSubmit = Boolean(opts.allowFinalSubmit);
    const scope = opts.scope || getActiveFormScope(doc);
    const btns = findVisibleMetaButtons(doc, scope);
    const hit = btns.find((b) => {
      if (!pattern.test(b.text)) return false;
      if (!allowFinalSubmit && b.is_final_submit) return false;
      if (b.disabled && !opts.allowDisabled) return false;
      return true;
    });
    if (!hit) return { clicked: false, reason: `Button not found: ${String(pattern)}` };
    try {
      if (typeof hit.element.scrollIntoView === "function") {
        hit.element.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      hit.element.click();
      return { clicked: true, text: hit.text };
    } catch (err) {
      return { clicked: false, reason: String(err) };
    }
  }

  /**
   * Highlight safe choice labels visible on screen.
   */
  function highlightSafeChoices(doc, state, opts = {}) {
    const autoClick = Boolean(opts.autoClick);
    const profile = flattenProfileForAutofill(state);
    const scope = getActiveFormScope(doc);
    if (!scope || typeof scope.querySelectorAll !== "function") return [];
    const candidates = Array.from(
      scope.querySelectorAll('label, [role="radio"], [role="option"], [role="menuitemradio"], span, div')
    );
    const targets = [];

    const pageText = normalizeText((scope && scope.innerText) || "").toLowerCase();
    const regChoice = String((profile.pilot_config && profile.pilot_config.registration_status_choice) || "Registered");
    if (/not\s+yet/i.test(regChoice)) {
      if (/not\s+yet\s+registered/.test(pageText)) {
        targets.push({ pattern: /^not\s+yet\s+registered$/i, label: "Not yet registered" });
      }
    } else if (/registered/i.test(pageText)) {
      targets.push({ pattern: /^registered\b/i, label: "Registered" });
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
   * Audit visible page text on Meta Business Info / BM Verify against extracted Udyam PDF.
   */
  function auditVisiblePageAgainstProfile(doc, state) {
    const profile = flattenProfileForAutofill(state);
    const scope = getActiveFormScope(doc);
    const pageText = normalizeText((scope && (scope.innerText || scope.textContent)) || "");
    const low = pageText.toLowerCase();
    const findings = [];

    if (!profile.business_name && !profile.udyam_registration_number) {
      return { ok: false, findings: ["Upload your original Udyam PDF first before running a page audit."] };
    }

    const activePortfolio = detectActivePortfolioName(doc);
    if (activePortfolio) {
      const exp = profile.pilot_config.expected_portfolio_name;
      if (exp && activePortfolio.toLowerCase() !== exp.toLowerCase()) {
        findings.push(`⚠️ Portfolio mismatch: Meta shows '${activePortfolio}', expected '${exp}'!`);
      } else {
        findings.push(`Active Business Portfolio: '${activePortfolio}'.`);
      }
    }

    if (profile.business_name && !low.includes(profile.business_name.toLowerCase())) {
      findings.push(`Business name '${profile.business_name}' not visible on this view — run Auto-Pilot to update from your Udyam PDF.`);
    } else if (profile.business_name) {
      findings.push(`✓ Business name '${profile.business_name}' appears on screen.`);
    }

    if (/\bstate\b/.test(low) && /\bindia\b/.test(low) && profile.state && !low.includes(profile.state.toLowerCase())) {
      findings.push(`⚠️ State is set to 'INDIA' instead of '${profile.state}' — Auto-Pilot will fix this.`);
    }

    if (/\.(jpg|jpeg|png)\b/.test(low)) {
      findings.push("⚠️ A .jpg/.png screenshot is attached — remove it and attach your original .pdf.");
    }

    if (profile.udyam_registration_number && low.includes(profile.udyam_registration_number.toLowerCase())) {
      findings.push(`✓ Udyam Registration Number '${profile.udyam_registration_number}' appears on screen.`);
    }

    const visibleInputs = collectEditableControls(doc);
    const visibleButtons = findVisibleMetaButtons(doc, scope);
    const visibleFileInputs = scope && scope.querySelectorAll ? scope.querySelectorAll('input[type="file"]').length : 0;
    findings.push(`Detected: ${visibleInputs.length} editable input(s), ${visibleButtons.length} Meta button(s), ${visibleFileInputs} file upload slot(s).`);

    return { ok: true, findings };
  }

  /** Keep ?business_id=... when moving between Stage 1 (business_info) and Stage 2 (security_center). */
  function buildMetaUrlPreservingBusinessId(targetUrl, currentUrl) {
    try {
      const target = new URL(targetUrl);
      const cur = currentUrl ? new URL(currentUrl) : null;
      const bid = (cur && cur.searchParams.get("business_id")) || "";
      if (bid && !target.searchParams.get("business_id")) target.searchParams.set("business_id", bid);
      return target.toString();
    } catch (_err) {
      return targetUrl;
    }
  }

  /** Honest, human-readable diagnosis of why Business Info did or did not edit on this page. */
  function diagnoseCurrentMetaPage(doc) {
    const url = (doc && doc.location && doc.location.href) || "";
    const onBizInfo = /\/settings\/business_info/i.test(url);
    const onSecCenter = /\/settings\/security_center/i.test(url);
    const editorOpen = isBusinessDetailsEditorOpen(doc);
    const editBtn = findBusinessDetailsEditButton(doc);
    const scope = findBusinessDetailsEditScope(doc);
    const inputs = scope ? collectEditableControls(doc, scope).length : 0;
    let headingCandidates = 0;
    let editLikeButtons = 0;
    try {
      headingCandidates = Array.from(doc.body.querySelectorAll("h1, h2, h3, h4, span, div, label, p")).filter(
        (el) => !isInsideAssistant(el) && isElementVisible(el) && /^business\s+details\b/i.test(normalizeText(el.textContent || ""))
      ).length;
      editLikeButtons = Array.from(doc.body.querySelectorAll('button, [role="button"], a')).filter(
        (el) =>
          !isInsideAssistant(el) &&
          isElementVisible(el) &&
          /\bedit\b/i.test(normalizeText([el.innerText, el.textContent, el.getAttribute?.("aria-label")].filter(Boolean).join(" ")))
      ).length;
    } catch (_e) {}
    let hint;
    if (!onBizInfo && !onSecCenter) hint = "Open business.facebook.com Business settings (Business Info or Security Centre) first.";
    else if (onBizInfo && !editorOpen && editBtn) hint = "Business details editor is closed. Click '1 · Edit Business Info Now' to open it and fill.";
    else if (onBizInfo && !editorOpen) hint = `Could not find the Business details 'Edit' button (headings=${headingCandidates}, editButtons=${editLikeButtons}). Open Business details → Edit manually, then click Fill again.`;
    else if (editorOpen && !inputs) hint = "Editor detected but no editable inputs yet. Wait for the form to finish loading, then retry.";
    else if (editorOpen) hint = "Editor open with inputs — ready to fill.";
    else if (onSecCenter) hint = "Security Centre page — use the BM Verify step-runner (OTP / CAPTCHA stay manual).";
    return { url, on_business_info: onBizInfo, on_security_center: onSecCenter, editor_open: editorOpen, edit_button_found: Boolean(editBtn), editable_inputs: inputs, heading_candidates: headingCandidates, edit_like_buttons: editLikeButtons, hint };
  }

  const api = {
    ASSISTANT_HOST_ID,
    STAGE1_BUSINESS_INFO_URL,
    STAGE2_SECURITY_CENTER_URL,
    WHATSAPP_ACCOUNTS_URL,
    SKIP_INPUT_PATTERNS,
    normalizeText,
    sleep,
    isInsideAssistant,
    isElementVisible,
    isFinalSubmitButtonText,
    isSkippableInputDescriptor,
    flattenProfileForAutofill,
    findActiveMetaModal,
    getActiveFormScope,
    detectLiveOtpOrCaptcha,
    detectMetaPageContext,
    detectActivePortfolioName,
    scanBusinessPortfolios,
    parseBmAccessTokenFromHtml,
    extractBmAccessTokenFromDoc,
    normalizeGraphBusinesses,
    createBusinessPortfolioFromPdf,
    findBusinessDetailsEditButton,
    tapElementRobust,
    isBusinessDetailsEditorOpen,
    findBusinessDetailsEditScope,
    buildMetaUrlPreservingBusinessId,
    diagnoseCurrentMetaPage,
    matchProfileValueForFieldDescriptor,
    setReactInputValue,
    getFieldDescriptor,
    collectEditableControls,
    autofillVisibleFormFields,
    fillInputByIndexWithFieldKey,
    selectMetaRadioOption,
    selectCustomDropdownOption,
    selectCountryIndia,
    selectCategoryFromList,
    selectAutocompleteSuggestion,
    attachOriginalPdfToVisibleInput,
    selectZoneDocumentType,
    findUploadZoneRoot,
    removeScreenshotPreviews,
    removeExistingUploadPreviews,
    selectDropdownByLabel,
    scanAttachedImageFilenames,
    findVisibleMetaButtons,
    findPrimaryMetaButton,
    findWhatsAppAddButton,
    isAfterInDocument,
    clickSafeMetaButton,
    highlightSafeChoices,
    auditVisiblePageAgainstProfile,
  };

  root.BmVerifyAutofillEngine = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
