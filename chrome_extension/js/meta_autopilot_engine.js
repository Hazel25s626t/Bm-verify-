/**
 * Continuous Multi-Step Auto-Pilot State Machine for Meta Business Suite (v3.2.1).
 *
 * Drives BOTH stages smoothly inside https://business.facebook.com/*:
 *  - Stage 1: Business Info page -> opens exact "Business details -> Edit" modal,
 *    fills/overwrites genuine Udyam details, saves, and advances to Stage 2.
 *  - Stage 2: Security Centre BM Verify -> automatically handles every Meta modal
 *    (Start verification -> Get started -> Country: India -> Sole Proprietorship ->
 *    Not yet registered -> Tax ID & Business Name -> Address/City/State/PIN -> Phone & Website ->
 *    My business isn't listed -> Text message (SMS) -> UDYAM Registration Certificate (MSME)
 *    + attach original unmodified PDF -> Send text -> HARD PAUSE for manual OTP/CAPTCHA ->
 *    Auto-resume to Final Review & Mandatory User Approval before Submit!).
 *
 * Strict safety guarantees:
 *  - Never fills or bypasses OTP / CAPTCHA (hard pause + auto-resume after user completes).
 *  - Never auto-clicks final Submit verification without explicit user review & click.
 *  - Never runs with fictional demo data; never fabricates missing fields; never alters original PDF.
 */

(function (root) {
  "use strict";

  const ENGINE = (typeof root !== "undefined" && root.BmVerifyAutofillEngine) || null;

  function createAutopilotController(options) {
    const opts = options || {};
    const doc = opts.document;
    const sendBg = opts.sendBg || (async () => ({ ok: false }));
    const onUpdate = opts.onUpdate || (() => {});

    let mode = "idle"; // idle | running_full | running_stage1 | running_stage2 | paused_for_manual | paused | awaiting_submit_approval | completed_stage1 | completed_stage2
    let logs = [];
    let lastFingerprint = "";
    let lastRunAt = 0;
    let busy = false;
    let countdownTimer = null;
    let countdownSec = 0;
    let observer = null;
    let debounceTimer = null;
    let currentState = null;
    let lastContext = null;
    let lastMissingFields = [];
    let portfolioWarning = "";

    function addLog(text, level = "info") {
      const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      logs.unshift({ ts, text: String(text || ""), level });
      if (logs.length > 25) logs.length = 25;
      notify();
    }

    function notify() {
      if (typeof onUpdate === "function") {
        onUpdate(getSnapshot());
      }
    }

    function cancelCountdown() {
      if (countdownTimer) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      countdownSec = 0;
    }

    function getSnapshot() {
      return {
        mode,
        logs: logs.slice(),
        countdownSec,
        context: lastContext,
        lastMissingFields: lastMissingFields.slice(),
        portfolioWarning,
        hasProfile: Boolean(
          currentState &&
            currentState.fields &&
            (currentState.fields.business_name?.value || currentState.fields.udyam_registration_number?.value)
        ),
        businessName: (currentState && currentState.fields && currentState.fields.business_name?.value) || "",
        regNo: (currentState && currentState.fields && currentState.fields.udyam_registration_number?.value) || "",
      };
    }

    async function refreshProfileState() {
      const res = await sendBg({ type: "GET_PROFILE_STATE" });
      if (res && res.ok && res.state) {
        currentState = res.state;
      }
      return currentState;
    }

    async function fetchOriginalPdfPayload() {
      const res = await sendBg({ type: "GET_ORIGINAL_PDF_BASE64" });
      return res && res.ok ? res : null;
    }

    function computeFingerprint(ctx, modal) {
      if (!ctx) return "";
      const mTxt = modal ? ENGINE.normalizeText((modal.innerText || modal.textContent || "")).slice(0, 220) : "";
      const inputs = ENGINE.collectEditableControls(doc, modal || undefined)
        .map((el) => ENGINE.normalizeText(el.value || ""))
        .join("|");
      return `${ctx.screen_id}::${mTxt}::${inputs}`;
    }

    function isRunningMode() {
      return mode === "running_full" || mode === "running_stage1" || mode === "running_stage2";
    }

    function startCountdownThenNavigate(targetUrl, label, onCancelMode) {
      cancelCountdown();
      countdownSec = 3;
      addLog(`${label} in 3 seconds...`, "ok");
      countdownTimer = setInterval(() => {
        countdownSec -= 1;
        if (countdownSec <= 0) {
          cancelCountdown();
          if (doc && doc.location) {
            doc.location.href = targetUrl;
          }
        } else {
          notify();
        }
      }, 1000);
      if (onCancelMode) mode = onCancelMode;
      notify();
    }

    function startObserver() {
      if (observer || !doc || !doc.body) return;
      observer = new MutationObserver(() => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          tick(false);
        }, 480);
      });
      observer.observe(doc.body, { childList: true, subtree: true, attributes: false });
    }

    function stopObserver() {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      clearTimeout(debounceTimer);
    }

    function startPilot(runMode) {
      mode = runMode || "running_full";
      lastFingerprint = "";
      lastRunAt = 0;
      cancelCountdown();
      startObserver();
      addLog(
        mode === "running_full"
          ? "Auto-Pilot started: Stage 1 (Business Info) -> Stage 2 (BM Verify Security Centre)."
          : mode === "running_stage1"
            ? "Auto-Pilot started for Stage 1 (Business Info)."
            : "Auto-Pilot started for Stage 2 (BM Verify Security Centre).",
        "ok"
      );
      tick(true);
    }

    function pausePilot(reason) {
      cancelCountdown();
      mode = "paused";
      addLog(reason || "Auto-Pilot paused by user.", "warn");
      notify();
    }

    function resumePilot() {
      if (lastContext && lastContext.stage === 1) mode = "running_stage1";
      else mode = "running_stage2";
      lastFingerprint = "";
      lastRunAt = 0;
      startObserver();
      addLog("Auto-Pilot resumed.", "ok");
      tick(true);
    }

    function stopPilot() {
      cancelCountdown();
      stopObserver();
      mode = "idle";
      addLog("Auto-Pilot stopped.", "info");
      notify();
    }

    async function executeSingleStepNow() {
      await refreshProfileState();
      lastFingerprint = "";
      lastRunAt = 0;
      return tick(true, true);
    }

    /**
     * Core step executor: inspects the live Meta DOM and executes the exact next safe action.
     */
    async function tick(force = false, singleShot = false) {
      if (!ENGINE || !doc) return { ok: false };
      if (busy) return { ok: true, skipped: "busy" };
      if (!force && !singleShot && !isRunningMode() && mode !== "paused_for_manual") return { ok: true, skipped: "inactive" };

      busy = true;
      try {
        await refreshProfileState();
        const scope = ENGINE.getActiveFormScope(doc);
        const fullPageText = (doc.body && doc.body.innerText) || "";
        const ctx = ENGINE.detectMetaPageContext(fullPageText, (doc.location && doc.location.href) || "", doc);
        const modal = ENGINE.findActiveMetaModal(doc);
        lastContext = ctx;

        // 1. HARD STOP: OTP or CAPTCHA always pauses cleanly and NEVER auto-fills/bypasses!
        if (ctx.must_stop_manual) {
          if (mode !== "paused_for_manual") {
            mode = "paused_for_manual";
            addLog(`PAUSED FOR YOU: ${ctx.title}. Complete this manually in Meta — Auto-Pilot will resume automatically!`, "warn");
          }
          // Highlight the manual OTP/CAPTCHA box on Meta so it's effortless to spot
          const manualInputs = ENGINE.collectEditableControls(doc, modal || scope);
          manualInputs.forEach((inp) => {
            if (inp.style) {
              inp.style.outline = "3px solid #f59e0b";
              inp.style.boxShadow = "0 0 0 4px rgba(245,158,11,0.28)";
            }
          });
          notify();
          return { ok: true, paused_for_manual: true, context: ctx };
        }

        // If we WERE paused for manual OTP/CAPTCHA and the user just completed it -> AUTO-RESUME!
        if (mode === "paused_for_manual" && !ctx.must_stop_manual) {
          mode = "running_stage2";
          lastFingerprint = "";
          addLog("✓ Manual OTP/CAPTCHA completed! Auto-Pilot automatically resumed.", "ok");
        }

        if (!force && !singleShot && !isRunningMode()) {
          notify();
          return { ok: true, skipped: "not_running" };
        }

        // 2. Guard: Must have genuine non-demo Udyam profile loaded
        const profile = ENGINE.flattenProfileForAutofill(currentState);
        if (!profile.business_name && !profile.udyam_registration_number) {
          mode = "paused";
          addLog("No Udyam PDF loaded yet. Upload your Udyam PDF in the extension workspace first.", "warn");
          notify();
          return { ok: false, reason: "no_profile" };
        }
        if (profile.is_demo) {
          mode = "paused";
          addLog("Demo sample data loaded — Auto-Pilot refuses to fill fictional demo data into Meta!", "err");
          notify();
          return { ok: false, reason: "demo_blocked" };
        }

        // 3. Stage routing check
        if (mode === "running_stage1" && ctx.stage === 2) {
          mode = "completed_stage1";
          addLog("You are now in Stage 2 (Security Centre). Switch to Stage 2 Auto-Pilot when ready.", "info");
          notify();
          return { ok: true };
        }

        // 4. Fingerprint throttle to avoid infinite loops or double-clicks on the exact same screen
        const fp = computeFingerprint(ctx, modal);
        const now = Date.now();
        if (!force && !singleShot && fp && fp === lastFingerprint && now - lastRunAt < 3500) {
          notify();
          return { ok: true, skipped: "throttled" };
        }
        lastFingerprint = fp;
        lastRunAt = now;

        const autoAdvance = singleShot ? true : profile.pilot_config.auto_advance_steps;
        const overwriteExisting = profile.pilot_config.overwrite_mismatched_values;

        // =========================================================
        // HARD HUMAN APPROVAL GATE: FINAL SUBMIT VERIFICATION SCREEN
        // =========================================================
        if (ctx.must_confirm_manual_submit) {
          mode = "awaiting_submit_approval";
          addLog("🛑 FINAL REVIEW REACHED! Review all details on Meta against your Udyam PDF, then click 'Approve & Submit' or click Submit manually in Meta.", "warn");
          notify();
          return { ok: true, awaiting_submit_approval: true, context: ctx };
        }

        // =========================================================
        // STAGE 1: BUSINESS INFO PAGE (Screenshot 01-32-00 + Edit Modal)
        // =========================================================
        if (ctx.screen_id === "business_info_page") {
          const activePortfolio = ENGINE.detectActivePortfolioName(doc);
          portfolioWarning = "";
          if (profile.pilot_config.expected_portfolio_name && activePortfolio) {
            if (activePortfolio.toLowerCase() !== profile.pilot_config.expected_portfolio_name.toLowerCase()) {
              portfolioWarning = `Wrong Business Portfolio selected! Meta shows '${activePortfolio}', expected '${profile.pilot_config.expected_portfolio_name}'. Select the right portfolio in Meta first.`;
              mode = "paused";
              addLog(portfolioWarning, "err");
              notify();
              return { ok: false, reason: "portfolio_mismatch" };
            }
          }

          // Check if Business Details Edit modal is ALREADY open (has Legal business name or Street address inputs!)
          const s1Inputs = ENGINE.collectEditableControls(doc, modal || doc.body);
          const looksLikeBizEditModal =
            s1Inputs.length >= 2 &&
            /legal\s+business\s+name|street\s+address|business\s+phone|pin\s*code/i.test(
              (modal && (modal.innerText || modal.textContent)) || fullPageText
            );

          if (!looksLikeBizEditModal) {
            const editBtn = ENGINE.findBusinessDetailsEditButton(doc);
            if (editBtn) {
              addLog("Stage 1: Clicking 'Business details -> Edit' in Meta...", "info");
              editBtn.scrollIntoView?.({ behavior: "smooth", block: "center" });
              editBtn.click();
              return { ok: true, action: "clicked_business_info_edit" };
            } else {
              addLog("Stage 1: Could not find 'Business details -> Edit' button automatically — click 'Edit' next to Business details in Meta.", "warn");
              return { ok: false, reason: "no_edit_btn" };
            }
          }

          // Fill & overwrite all visible fields in the Business Details Edit modal!
          const fillRes = ENGINE.autofillVisibleFormFields(doc, currentState, {
            overwriteExisting,
            scope: modal || undefined,
          });
          lastMissingFields = fillRes.missing_in_profile || [];

          for (const f of fillRes.filled) {
            addLog(`✓ Filled ${f.label} = ${f.value}${f.replaced ? ` (replaced '${f.replaced}')` : ""}`, "ok");
          }
          if (fillRes.missing_in_profile.length) {
            addLog(
              `⚠️ Missing genuine details (not fabricated): ${fillRes.missing_in_profile.map((m) => m.label).join(", ")}`,
              "warn"
            );
          }

          if (autoAdvance) {
            await ENGINE.sleep(450);
            const saveRes = ENGINE.clickSafeMetaButton(doc, /^save(\s+changes)?$/i, { scope: modal || undefined });
            if (saveRes.clicked) {
              addLog("✓ Stage 1: Clicked 'Save' on Business Info!", "ok");
              await sendBg({ type: "MARK_STAGE1_SAVED" });
              await ENGINE.sleep(900);
              if (mode === "running_stage1") {
                mode = "completed_stage1";
                addLog("✓ Stage 1 complete! Your Business Info is saved.", "ok");
              } else if (mode === "running_full") {
                if (profile.pilot_config.auto_navigate_stage2) {
                  startCountdownThenNavigate(
                    ENGINE.STAGE2_SECURITY_CENTER_URL,
                    "✓ Stage 1 saved! Opening Stage 2: Security Centre BM Verify"
                  );
                } else {
                  addLog("✓ Stage 1 saved! Click '2 · Open BM Verify' above to proceed to Security Centre.", "ok");
                }
              }
            }
          } else {
            addLog("Stage 1 fields filled — review and click 'Save' in Meta, or click 'Run This Step Now'.", "ok");
          }
          notify();
          return { ok: true, stage1_filled: fillRes.filled.length };
        }

        // =========================================================
        // STAGE 2: SECURITY CENTRE MAIN PAGE (Screenshot 01-33-22)
        // =========================================================
        if (ctx.screen_id === "security_center_home") {
          const res = ENGINE.clickSafeMetaButton(doc, /^start\s+verification$/i, { scope: doc.body });
          if (res.clicked) {
            addLog("Stage 2: Clicked 'Start verification' under Business Verification...", "ok");
            return { ok: true, action: "clicked_start_verification" };
          }
          addLog("Stage 2: Could not find 'Start verification' button automatically — scroll to Business Verification and click 'Start verification' in Meta.", "warn");
          return { ok: false, reason: "no_start_verification_btn" };
        }

        // =========================================================
        // STAGE 2: MODAL 1 — WELCOME "Verify <Portfolio>" (01-33-36)
        // =========================================================
        if (ctx.screen_id === "bm_verify_welcome") {
          const res = ENGINE.clickSafeMetaButton(doc, /^get\s+started$/i, { scope: modal || undefined });
          if (res.clicked) {
            addLog("Stage 2: Clicked 'Get started' on BM Verify welcome modal.", "ok");
            return { ok: true, action: "clicked_get_started" };
          }
        }

        // =========================================================
        // STAGE 2: MODAL 2 — SELECT A COUNTRY = INDIA (01-33-43)
        // =========================================================
        if (ctx.screen_id === "bm_verify_country") {
          const dropRes = await ENGINE.selectCustomDropdownOption(doc, /country|select/i, /^india$/i, modal);
          if (dropRes.selected) {
            addLog(`✓ Stage 2: Country = ${dropRes.label}`, "ok");
          } else {
            addLog("Stage 2: Please select Country = 'India' in Meta dropdown.", "warn");
          }
          if (autoAdvance && dropRes.selected) {
            await ENGINE.sleep(320);
            const nx = ENGINE.clickSafeMetaButton(doc, /^next$/i, { scope: modal || undefined });
            if (nx.clicked) addLog("→ Clicked 'Next' (Country).", "info");
          }
          notify();
          return { ok: true };
        }

        // =========================================================
        // STAGE 2: MODAL 3 — SOLE PROPRIETORSHIP (01-33-49)
        // =========================================================
        if (ctx.screen_id === "bm_verify_business_type") {
          const btLabel = profile.business_type || "Sole Proprietorship";
          const btPattern = /proprietor/i.test(btLabel) ? /^sole\s+proprietorship\b/i : new RegExp(btLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
          const rad = ENGINE.selectMetaRadioOption(doc, btPattern, modal);
          if (rad.selected) {
            addLog(`✓ Stage 2: Selected Business Type = ${btLabel}`, "ok");
          } else {
            addLog(`Stage 2: Could not auto-select '${btLabel}' — click it in Meta.`, "warn");
          }
          if (autoAdvance && rad.selected) {
            await ENGINE.sleep(320);
            const nx = ENGINE.clickSafeMetaButton(doc, /^next$/i, { scope: modal || undefined });
            if (nx.clicked) addLog("→ Clicked 'Next' (Business Type).", "info");
          }
          notify();
          return { ok: true };
        }

        // =========================================================
        // STAGE 2: MODAL 4 — REGISTERED vs NOT YET REGISTERED (01-33-54; permanent default: Not yet registered)
        // =========================================================
        if (ctx.screen_id === "bm_verify_registration_status") {
          const choice = profile.pilot_config.registration_status_choice || "Not yet registered";
          const pat = /not\s+yet/i.test(choice) ? /not\s+yet\s+registered/i : /^registered\b/i;
          const rad = ENGINE.selectMetaRadioOption(doc, pat, modal);
          if (rad.selected) {
            addLog(`✓ Stage 2: Selected Registration Status = ${choice}`, "ok");
          } else {
            addLog(`Stage 2: Please select '${choice}' in Meta.`, "warn");
          }
          if (autoAdvance && rad.selected) {
            await ENGINE.sleep(320);
            const nx = ENGINE.clickSafeMetaButton(doc, /^next$/i, { scope: modal || undefined });
            if (nx.clicked) addLog("→ Clicked 'Next' (Registration Status).", "info");
          }
          notify();
          return { ok: true };
        }

        // =========================================================
        // STAGE 2: MODALS 5, 6, 7 — ADD BUSINESS DETAILS (Identity / Address / Contact)
        // Screenshots 01-34-37, 01-34-44, 01-34-51
        // =========================================================
        if (
          ctx.screen_id === "bm_verify_identity" ||
          ctx.screen_id === "bm_verify_address" ||
          ctx.screen_id === "bm_verify_contact"
        ) {
          const fillRes = ENGINE.autofillVisibleFormFields(doc, currentState, {
            overwriteExisting,
            scope: modal || undefined,
          });
          lastMissingFields = fillRes.missing_in_profile || [];

          for (const f of fillRes.filled) {
            addLog(`✓ Stage 2: Filled ${f.label} = ${f.value}${f.replaced ? ` (fixed '${f.replaced}')` : ""}`, "ok");
          }

          // Trigger autocomplete dropdown selection for State / City if Meta displays suggestions!
          if (ctx.screen_id === "bm_verify_address") {
            if (profile.state) await ENGINE.selectAutocompleteSuggestion(doc, profile.state);
            if (profile.city_district) await ENGINE.selectAutocompleteSuggestion(doc, profile.city_district);
          }

          if (fillRes.missing_in_profile.length) {
            const missingWeb = fillRes.missing_in_profile.some((m) => m.key === "website");
            addLog(
              missingWeb
                ? "⚠️ Genuine HTTPS website is missing (not printed on Udyam PDF) — cleared stale yopmail.com if present. Add your real https:// website in 'Edit Details' above so Meta doesn't reject it."
                : `⚠️ Missing genuine details required on this screen: ${fillRes.missing_in_profile.map((m) => m.label).join(", ")}. Add genuine value in HUD before continuing.`,
              "warn"
            );
            mode = "paused";
            notify();
            return { ok: true, missing_website: missingWeb, missing_fields: fillRes.missing_in_profile };
          }

          // Verify phone step doesn't advance with empty/missing website if Website input is visible & required
          if (ctx.screen_id === "bm_verify_contact" && !profile.website) {
            const hasWebInput = ENGINE.collectEditableControls(doc, modal || undefined).some((el) => {
              const d = ENGINE.getFieldDescriptor(el, doc);
              return /website/i.test([d.label, d.placeholder, d.ariaLabel, d.nearbyText].join(" "));
            });
            if (hasWebInput) {
              addLog("⚠️ Genuine HTTPS website is missing (not printed on Udyam PDF). Enter your real https:// website in 'Edit Details' above so Meta doesn't reject it.", "warn");
              mode = "paused";
              notify();
              return { ok: true, missing_website: true };
            }
          }

          if (autoAdvance) {
            await ENGINE.sleep(420);
            const nx = ENGINE.clickSafeMetaButton(doc, /^next$/i, { scope: modal || undefined });
            if (nx.clicked) addLog(`→ Clicked 'Next' (${ctx.title}).`, "info");
            else addLog("Please click 'Next' in Meta to continue.", "info");
          }
          notify();
          return { ok: true };
        }

        // =========================================================
        // STAGE 2: MODAL 8 — SELECT YOUR BUSINESS (01-35-46)
        // =========================================================
        if (ctx.screen_id === "bm_verify_business_picker") {
          const mText = ENGINE.normalizeText((modal && (modal.innerText || modal.textContent)) || "").toLowerCase();
          const exactBizOnList =
            profile.business_name &&
            mText.includes(profile.business_name.toLowerCase()) &&
            (!profile.pin_code || mText.includes(profile.pin_code));

          if (exactBizOnList) {
            const bizPat = new RegExp(profile.business_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
            const rad = ENGINE.selectMetaRadioOption(doc, bizPat, modal);
            addLog(rad.selected ? `✓ Selected exact matching business record (${profile.business_name}).` : "Select the matching business record in Meta.", rad.selected ? "ok" : "warn");
          } else {
            const rad = ENGINE.selectMetaRadioOption(doc, /my\s+business\s+isn'?t\s+listed/i, modal);
            if (rad.selected) {
              addLog("✓ Stage 2: Selected 'My business isn't listed' (entered exact Udyam details will be verified directly).", "ok");
            } else {
              addLog("Please select 'My business isn't listed' in Meta so your exact Udyam certificate details are used.", "warn");
            }
          }
          if (autoAdvance) {
            await ENGINE.sleep(350);
            const nx = ENGINE.clickSafeMetaButton(doc, /^next$/i, { scope: modal || undefined });
            if (nx.clicked) addLog("→ Clicked 'Next' (Select Your Business).", "info");
          }
          notify();
          return { ok: true };
        }

        // =========================================================
        // STAGE 2: MODAL 9 — VERIFY WITH DOCUMENT & CONNECTION CHECK (01-35-54)
        // =========================================================
        if (ctx.screen_id === "bm_verify_method") {
          const methodChoice = profile.pilot_config.verification_method_choice || "Text message (SMS)";
          const pat = /text|sms/i.test(methodChoice)
            ? /text\s+message\s*\(sms\)|text\s+message/i
            : /email/i.test(methodChoice)
              ? /^email\b/i
              : /phone\s+call/i.test(methodChoice)
                ? /phone\s+call/i
                : /whatsapp/i.test(methodChoice)
                  ? /whatsapp\s+message/i
                  : /domain\s+verification/i.test(methodChoice)
                    ? /domain\s+verification/i
                    : /text\s+message/i;
          const rad = ENGINE.selectMetaRadioOption(doc, pat, modal);
          if (rad.selected) {
            addLog(`✓ Stage 2: Selected verification method = ${methodChoice}`, "ok");
          } else {
            addLog(`Stage 2: Please select '${methodChoice}' in Meta.`, "warn");
          }
          if (autoAdvance && rad.selected) {
            await ENGINE.sleep(320);
            const nx = ENGINE.clickSafeMetaButton(doc, /^next$/i, { scope: modal || undefined });
            if (nx.clicked) addLog("→ Clicked 'Next' (Verification Method).", "info");
          }
          notify();
          return { ok: true };
        }

        // =========================================================
        // STAGE 2: MODAL 10 — UPLOAD DOCUMENTS (01-36-04 & 01-36-20)
        // =========================================================
        if (ctx.screen_id === "bm_verify_upload_docs") {
          // Step-by-step (screenshots 01-36-04 -> 01-36-20), TWO upload areas:
          //  1) "Verify legal business name" -> UDYAM Registration Certificate (MSME)
          //  2) remove any attached .jpg/.png screenshot preview (trash icon)
          //  3) "Verify phone number" -> Business Registration or License Document
          //  4) attach ORIGINAL .pdf to EVERY empty upload area (same document
          //     may be uploaded more than once — Meta says so itself)
          //  5) click Next ONLY when every area shows the PDF. Never click the
          //     full-width "Upload" bar: that is a file-picker trigger.
          const pdfPayload = await fetchOriginalPdfPayload();
          const modalScope = modal || undefined;

          if (!pdfPayload || !pdfPayload.base64) {
            addLog("No original Udyam PDF stored yet — drop your official Udyam .pdf into the extension dashboard, then resume Auto-Pilot.", "warn");
            mode = "paused";
            notify();
            return { ok: false, reason: "no_original_pdf" };
          }

          // 1) Legal-name zone document type (zone-scoped: both areas share the
          //    same "Select a document type" placeholder, so a page-wide pick
          //    can silently choose the wrong area).
          const zone1Res = await ENGINE.selectZoneDocumentType(
            doc,
            /verify\s+legal\s+business\s+name/i,
            /verify\s+phone\s+number/i,
            /udyam\s+registration\s+certificate\s*\(msme\)|^udyam\s+registration\s+certificate\b/i,
            modalScope
          );
          if (zone1Res.selected) {
            addLog(`✓ Stage 2: Legal-name document type = ${zone1Res.label}`, "ok");
          } else if (zone1Res.zoneFound) {
            addLog("Stage 2: Select 'UDYAM Registration Certificate (MSME)' in the 'Verify legal business name' dropdown in Meta.", "warn");
          } else {
            const fb = await ENGINE.selectCustomDropdownOption(
              doc,
              /select\s+a\s+document\s+type/i,
              /udyam\s+registration\s+certificate\s*\(msme\)|^udyam\s+registration\s+certificate\b/i,
              modalScope
            );
            addLog(fb.selected ? `✓ Stage 2: Document Type = ${fb.label}` : "Stage 2: Select 'UDYAM Registration Certificate (MSME)' under Verify legal business name in Meta.", fb.selected ? "ok" : "warn");
          }

          // 2) Remove .jpg/.png screenshot previews via their trash/remove button.
          let shotRes = { clicked: 0 };
          try {
            shotRes = ENGINE.removeScreenshotPreviews(doc, modalScope);
          } catch (_err) {}
          if (shotRes.clicked) {
            addLog(`Removed ${shotRes.clicked} screenshot preview(s) from Meta upload area(s) so the original PDF can be attached.`, "ok");
            await ENGINE.sleep(700);
          }

          // 3) Phone zone document type (same document, second area).
          const zone2Res = await ENGINE.selectZoneDocumentType(
            doc,
            /verify\s+phone\s+number/i,
            /verify\s+legal\s+business\s+name/i,
            /business\s+registration\s+or\s+license\s+document/i,
            modalScope
          );
          if (zone2Res.selected) {
            addLog(`✓ Stage 2: Phone document type = ${zone2Res.label}`, "ok");
          } else if (zone2Res.zoneFound) {
            addLog("Stage 2: Select 'Business Registration or License Document' in the 'Verify phone number' dropdown in Meta.", "warn");
          }
          if (ctx.has_phone_section) {
            addLog("ℹ️ Note: Meta requires the document for 'Verify phone number' to show BOTH your legal business name and phone number. The same original PDF is used — it stays unmodified.", "info");
          }

          // 4) Attach the original PDF to every empty upload area.
          await ENGINE.sleep(400);
          const attachRes = ENGINE.attachOriginalPdfToVisibleInput(doc, pdfPayload, modalScope);
          if (attachRes.attachedCount) {
            addLog(`✓ Stage 2: Attached original unmodified PDF (${attachRes.filename}) to ${attachRes.attachedCount} upload area(s).`, "ok");
          }
          if (attachRes.alreadyAttachedCount) {
            addLog(`✓ Stage 2: ${attachRes.alreadyAttachedCount} upload area(s) already show the original PDF.`, "ok");
          }

          // 5a) A screenshot must NEVER be submitted — warn and wait (the
          //     observer retries automatically once it is removed in Meta).
          // Re-scan LIVE text (Meta re-renders after trash removal; a snapshot
          // taken at tick start would still contain the removed filename).
          const liveText = `${ENGINE.normalizeText((modal && (modal.innerText || modal.textContent)) || "")} ${ENGINE.normalizeText((doc.body && doc.body.innerText) || fullPageText)}`;
          const remainingShots = ENGINE.scanAttachedImageFilenames(liveText);
          if (attachRes.screenshotCount > 0 || remainingShots.length > 0) {
            addLog(
              "⚠️ A .jpg/.png screenshot is still attached in Meta! Click the trash icon on that preview in Meta — Auto-Pilot will attach your original .pdf there automatically as soon as it is gone.",
              "warn"
            );
            if (attachRes.reason) addLog(attachRes.reason, "info");
            notify();
            return { ok: true, screenshot_warning: true };
          }

          // 5b) No file slot rendered yet / attach did not land: explain exactly
          //     what to do in Meta instead of silently advancing.
          if (!attachRes.totalFileInputs) {
            addLog(attachRes.reason, "warn");
            notify();
            return { ok: true, no_upload_slot: true };
          }
          if (!attachRes.attached) {
            addLog(attachRes.reason, "warn");
            notify();
            return { ok: true, attach_failed: true };
          }
          if (!attachRes.allPdfAttached) {
            addLog(`Partial attach: ${attachRes.reason}`, "warn");
            notify();
            return { ok: true, partial_attach: true };
          }

          // 6) Every area shows the original PDF — click Next only (never the
          //    "Upload" file-picker bar).
          if (autoAdvance) {
            await ENGINE.sleep(800);
            const nxBtn = ENGINE.clickSafeMetaButton(doc, /^next$/i, { scope: modalScope });
            if (nxBtn.clicked) {
              addLog("→ Clicked 'Next' after attaching the original PDF to all upload areas.", "ok");
            } else {
              addLog("All upload areas show your PDF in Meta — click 'Next' there, then Auto-Pilot continues with the SMS confirmation.", "info");
            }
          } else {
            addLog("All upload areas show your PDF — click 'Next' in Meta when ready.", "info");
          }
          notify();
          return { ok: true, attached_all_zones: true };
        }

        // =========================================================
        // STAGE 2: MODAL 11 — CONFIRM PHONE NUMBER -> SEND TEXT (01-36-37)
        // =========================================================
        if (ctx.screen_id === "bm_verify_send_sms") {
          const mText = ENGINE.normalizeText((modal && (modal.innerText || modal.textContent)) || "");
          const cleanDigits = mText.replace(/\D/g, "");
          const phoneMatches = !profile.phone_10digit || cleanDigits.includes(profile.phone_10digit);

          if (!phoneMatches) {
            addLog(
              `⚠️ Phone number shown in Meta does not match your Udyam mobile (${profile.phone_10digit}). Please verify before clicking 'Send text'.`,
              "warn"
            );
            mode = "paused";
            notify();
            return { ok: false, reason: "phone_mismatch" };
          }

          if (autoAdvance) {
            const sendRes = ENGINE.clickSafeMetaButton(doc, /^send\s+text$/i, { scope: modal || undefined });
            if (sendRes.clicked) {
              addLog(`✓ Clicked 'Send text' to +91 ${profile.phone_10digit}. Wait for the SMS and enter the code in the next screen!`, "ok");
            } else {
              addLog("Click 'Send text' in Meta to receive your SMS confirmation code.", "info");
            }
          } else {
            addLog("Phone verified — click 'Send text' in Meta when ready.", "info");
          }
          notify();
          return { ok: true };
        }

        notify();
        return { ok: true, context: ctx };
      } catch (err) {
        addLog(`Error: ${err.message || err}`, "err");
        return { ok: false, error: String(err.message || err) };
      } finally {
        busy = false;
      }
    }

    /**
     * Explicitly called ONLY when the user reviews the Pre-Submit Summary and clicks Approve & Submit.
     */
    async function approveAndClickFinalSubmit() {
      const modal = ENGINE.findActiveMetaModal(doc);
      const res = ENGINE.clickSafeMetaButton(doc, /^submit(\s+verification|\s+for\s+review)?$/i, {
        allowFinalSubmit: true,
        scope: modal || doc.body,
      });
      if (res.clicked) {
        mode = "completed_stage2";
        addLog(`✓ You approved and clicked '${res.text}' in Meta! Wait for Meta's official verification confirmation.`, "ok");
        notify();
        return { ok: true, text: res.text };
      }
      addLog("Could not locate Meta's Submit button automatically — click Submit manually in Meta after reviewing.", "warn");
      notify();
      return { ok: false, reason: res.reason };
    }

    return {
      startPilot,
      pausePilot,
      resumePilot,
      stopPilot,
      executeSingleStepNow,
      approveAndClickFinalSubmit,
      refreshProfileState,
      getSnapshot,
      cancelCountdown,
    };
  }

  const api = { createAutopilotController };
  root.BmVerifyAutopilotEngine = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
