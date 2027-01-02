/**
 * Continuous Multi-Step Auto-Pilot State Machine for Meta Business Suite (v3.2.29).
 *
 * Drives ALL stages smoothly inside https://business.facebook.com/*:
 *  - Stage 1: Business Info page -> opens exact "Business details -> Edit" modal,
 *    fills/overwrites genuine Udyam details, saves.
 *  - Stage 1.5: WhatsApp accounts page -> creates the WhatsApp Business account
 *    (business name, Professional Services, Display name only; code/CAPTCHA manual).
 *  - Stage 2: Security Centre BM Verify -> recognises Verified / Pending submission
 *    (Continue) / pending review, otherwise handles every Meta modal
 *    (Start verification -> Get started -> Country: India -> Sole Proprietorship ->
 *    Registration status (dashboard choice, default Registered) -> Tax ID/Registration Number & Business Name -> Address/City/State/PIN -> Phone & Website ->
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
    const rawSendBg = opts.sendBg || (async () => ({ ok: false }));
    // Timeout guard: background service worker atak jaye (mobile par aksar
    // hota hai) to awaited calls hamesha ke liye hang na hon — ek hang tick
    // ko jam kar deta hai aur MASTER "ruk gaya" lagta hai. 6s me null →
    // caller aage badhta hai (state agle tick par refresh ho jayega).
    const sendBg = (msg) =>
      Promise.race([
        Promise.resolve()
          .then(() => rawSendBg(msg))
          .catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 6000)),
      ]);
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
    let modeBeforeManualPause = null;
    let contactBlankWebsiteNextAttempts = 0;
    let stage1EditAttempts = 0;
    let stage1SaveFailures = 0;
    let stage1FillCycles = 0;
    let advancePending = false;
    let advancePendingAt = 0;
    let whatsappCreationStarted = false;
    let waAddVerifyAttempts = 0;
    let uploadCutPhaseDone = false;
    let whatsappFinishClicked = false;
    let whatsappStageDone = false;
    let whatsappNavigatedToStage2 = false;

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
      advancePending = false;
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

    // ===== CREATE PORTFOLIO FROM PDF (v3.2.29) =====
    // Naya Business Portfolio banana: engine wizard fill karega (PDF naam/
    // proprietor/email). Create ke baad Meta email-confirm mang sakta hai ya
    // naye portfolio par redirect kar sakta hai — pending flag (localStorage,
    // pages par yaad rehta hai) redirect detect karke naya portfolio
    // AUTO-SELECT kar deta hai, chahe page reload ho jaye. Kuch fabricate
    // nahi hota: values na hon to pehle hi rok dete hain.
    const PF_CREATE_PENDING_KEY = "bm_verify_pf_create_pending_v1";
    const PF_CREATE_LIMIT_RE = /reached\s+the\s+limit|you\s+can\s+(personally\s+)?create\s+up\s+to\s+2|maximum\s+of\s+2\s+(business|portfolios)|limit\s+for\s+the\s+number\s+of\s+businesses/i;
    function getPendingCreatePortfolio() {
      try {
        const raw = localStorage.getItem(PF_CREATE_PENDING_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (_e) { return null; }
    }
    function setPendingCreatePortfolio(v) {
      try {
        if (v) localStorage.setItem(PF_CREATE_PENDING_KEY, JSON.stringify(v));
        else localStorage.removeItem(PF_CREATE_PENDING_KEY);
      } catch (_e) {}
    }
    async function checkPendingCreatePortfolio() {
      const pend = getPendingCreatePortfolio();
      if (!pend) return;
      const now = Date.now();
      if (!pend.ts || now - pend.ts > 30 * 60 * 1000) { setPendingCreatePortfolio(null); return; }
      const href = (doc.location && doc.location.href) || "";
      const m = href.match(/[?&]business_id=(\d{5,25})/);
      const curId = m ? m[1] : "";
      const bodyText = (doc.body && (doc.body.innerText || doc.body.textContent)) || "";
      if (curId && pend.preId && curId !== pend.preId) {
        setPendingCreatePortfolio(null);
        addLog(`✓ Naya Business Portfolio ban gaya${pend.name ? ` (${pend.name})` : ""} · ID ${curId} — isi par aage ka kaam hoga.`, "ok");
        try { await sendBg({ type: "SET_ACTIVE_PORTFOLIO", portfolio: { name: pend.name || "", id: curId } }); } catch (_e) {}
        try { await sendBg({ type: "SCAN_PORTFOLIOS" }); } catch (_e) {}
        notify();
        return;
      }
      if (PF_CREATE_LIMIT_RE.test(bodyText)) {
        setPendingCreatePortfolio(null);
        addLog("⚠️ Meta portfolio limit: ek login se sirf 2 business portfolios create ho sakte hain. Naya banana hai to pehle koi purana portfolio delete karo (24 ghante pending ke baad slot khulta hai).", "warn");
        if (isRunningMode()) mode = "paused";
        notify();
        return;
      }
      if (isRunningMode() && /confirm\s+(your\s+)?(business\s+)?e-?mail|check\s+your\s+(e-?mail|inbox)|we\s+sent\s+you\s+an\s+e-?mail/i.test(bodyText)) {
        mode = "paused";
        addLog("⏸️ Naye portfolio ke liye Meta email-confirmation mang raha hai — apna inbox kholo, Meta ki email par confirm link dabao, phir Resume dabao. Naya portfolio auto-detect hokar select ho jayega.", "warn");
        notify();
      }
    }

    async function requestCreatePortfolio() {
      await refreshProfileState();
      const profile = ENGINE.flattenProfileForAutofill(currentState);
      if (!profile || !profile.business_name) {
        const message = "🏢 Pehle dashboard me Udyam PDF attach karo — naya portfolio PDF wale naam/email se banega.";
        addLog(`⚠️ Create Portfolio: ${message}`, "warn");
        notify();
        return { ok: false, stage: "no_profile", message };
      }
      if (!profile.official_email) {
        const message = "🏢 PDF me official email nahi mila — dashboard Edit Details me sahi business email daalo, phir Create Portfolio dabao (Meta email-confirm bhi mangega).";
        addLog(`⚠️ Create Portfolio: ${message}`, "warn");
        notify();
        return { ok: false, stage: "missing_email", message };
      }
      addLog(`🏢 Naya Business Portfolio bana raha hoon: '${profile.business_name}' (PDF naam/email se) — switcher me Create option dhundh raha hoon…`, "info");
      notify();
      let res;
      try {
        res = await ENGINE.createBusinessPortfolioFromPdf(doc, profile);
      } catch (e) {
        res = { ok: false, stage: "error", reason: String((e && e.message) || e) };
      }
      if (res && (res.stage === "created" || res.stage === "needs_manual")) {
        setPendingCreatePortfolio({ preId: res.preId || "", name: profile.business_name, ts: Date.now() });
      }
      if (res && res.stage === "created") {
        const message = `🏢 '${profile.business_name}' portfolio ka Create daba diya — Meta email-confirm/redirect par le jayega. Email aaye to confirm karke Resume dabao; naya portfolio auto-select ho jayega.`;
        addLog(`✓ Create Portfolio: ${message}`, "ok");
        notify();
        return { ok: true, stage: "created", message };
      }
      if (res && res.stage === "limit") {
        if (isRunningMode()) mode = "paused";
        const message = res.reason || "Meta portfolio limit hit ho gayi (ek login = max 2 portfolios).";
        addLog(`⚠️ Create Portfolio: ${message}`, "warn");
        notify();
        return { ok: false, stage: "limit", message };
      }
      if (res && res.stage === "needs_manual") {
        if (isRunningMode()) mode = "paused";
        const message = `${res.reason || "Kuch fields khaali reh gayi."} Dialog me khud bhar kar Create dabao, phir Resume karo — naya portfolio auto-detect hokar select ho jayega.`;
        addLog(`⏸️ Create Portfolio: ${message}`, "warn");
        notify();
        return { ok: false, stage: "needs_manual", message };
      }
      const message = (res && res.reason) || "Create Portfolio shuru nahi ho paya — Meta tab reload karke dobara try karo.";
      addLog(`⚠️ Create Portfolio: ${message}`, "warn");
      notify();
      return { ok: false, stage: (res && res.stage) || "error", message };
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
      return mode === "running_full" || mode === "running_stage1" || mode === "running_stage2" || mode === "running_whatsapp";
    }

    // Cross-page continuation for MASTER/full runs: countdown navigation uses
    // doc.location.href (full page reload). Without this, the fresh pilot on
    // the next page would start idle and the sequence would stall at e.g.
    // WhatsApp accounts. Persisting the running mode as a pending autostart
    // makes the content script resume the SAME mode on the next page.
    // Stop/Pause clears it so a stopped pilot can never resurrect.
    function persistAutostartForNavigation() {
      if (!isRunningMode()) return;
      try {
        const p = sendBg({ type: "SET_PENDING_AUTOSTART", mode });
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (_e) {}
    }

    function clearPersistedAutostart() {
      try {
        const p = sendBg({ type: "CLEAR_PENDING_AUTOSTART" });
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (_e) {}
    }

    function startCountdownThenNavigate(targetUrl, label, onCancelMode) {
      cancelCountdown();
      persistAutostartForNavigation();
      advancePending = true;
      advancePendingAt = Date.now();
      countdownSec = 3;
      addLog(`${label} in 3 seconds...`, "ok");
      countdownTimer = setInterval(() => {
        countdownSec -= 1;
        if (countdownSec <= 0) {
          cancelCountdown();
          persistAutostartForNavigation();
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
      modeBeforeManualPause = null;
      contactBlankWebsiteNextAttempts = 0;
      stage1EditAttempts = 0;
      stage1SaveFailures = 0;
      stage1FillCycles = 0;
      uploadCutPhaseDone = false;
      whatsappCreationStarted = false;
      whatsappFinishClicked = false;
      whatsappStageDone = false;
      whatsappNavigatedToStage2 = false;
      lastFingerprint = "";
      lastRunAt = 0;
      cancelCountdown();
      clearPersistedAutostart();
      startObserver();
      addLog(
        mode === "running_full"
          ? "🚀 MASTER Auto-Pilot started — running ALL processes one by one in order: ① Business Information → ② WhatsApp Account → ③ BM Verification (Security Centre). OTP/CAPTCHA and final Submit still pause for you."
          : mode === "running_stage1"
            ? "Auto-Pilot started for Stage 1 (Business Info)."
            : mode === "running_whatsapp"
              ? "Auto-Pilot started for WhatsApp Business account creation (business name · Professional Services · Display name only)."
              : "Auto-Pilot started for Business Verification (Security Centre — taps Start verification / Continue / primary blue button).",
        "ok"
      );
      tick(true);
    }

    function pausePilot(reason) {
      cancelCountdown();
      clearPersistedAutostart();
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
      clearPersistedAutostart();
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

    /** Random 0.2–1.0s human-like delay before tapping a button (user request:
     *  buttons must never be tapped the instant they appear). */
    function randomTapDelayMs() {
      return 200 + Math.floor(Math.random() * 801);
    }

    async function humanTapDelay() {
      await ENGINE.sleep(randomTapDelayMs());
    }

    /** Single (non-retry) button tap with the human random delay first. */
    async function clickMetaButtonDelayed(pattern, opts) {
      await humanTapDelay();
      return ENGINE.clickSafeMetaButton(doc, pattern, opts);
    }

    /**
     * Click an advance button (Next / Continue / Send text / Save) with retries.
     * WHY: Meta often keeps Next disabled for a beat after a selection while
     * React state settles (slow phones especially). The old single attempt
     * after ~320ms missed that window, silently did nothing, and — with no
     * further DOM mutation to retrigger the observer — Auto-Pilot looked
     * "stopped" (reported at Country = India and at the mobile-number step).
     */
    async function clickAdvanceWithRetry(patterns, scope, attempts = 6) {
      const pats = Array.isArray(patterns) ? patterns : [patterns];
      let last = { clicked: false, reason: "not_attempted" };
      // Human-like random delay before the tap (never instant), and random
      // waits between retries while Meta keeps the button disabled.
      await humanTapDelay();
      for (let i = 0; i < attempts; i++) {
        for (const pat of pats) {
          last = ENGINE.clickSafeMetaButton(doc, pat, { scope: scope || undefined });
          if (last.clicked) return last;
        }
        if (i < attempts - 1) await ENGINE.sleep(randomTapDelayMs());
      }
      return last;
    }

    /**
     * STAGE 1.5 — CREATE WHATSAPP BUSINESS ACCOUNT (before BM verification).
     * Order per user workflow: Stage 1 fills Business Info in the portfolio,
     * then the WhatsApp account is created with the business name from the
     * Udyam PDF, category "Professional Services" and (when Meta asks)
     * "Display name only". Any verification-code / CAPTCHA step hard-pauses
     * for the user like the SMS step does (handled globally before this).
     * Stage 2 BM verification then proceeds as usual.
     */
    async function runWhatsAppStep(ctx, modal, fullPageText, autoAdvance, overwriteExisting, profile) {
      if (whatsappStageDone) return { ok: true, whatsapp_done: true };
      const pageLow = ENGINE.normalizeText(fullPageText || "").toLowerCase();
      const bizName = profile.whatsapp_display_name || profile.whatsapp_account_name || profile.business_name || "";
      const bizLow = bizName.toLowerCase();

      async function proceedToStage2(reason) {
        whatsappStageDone = true;
        addLog(reason, "ok");
        try {
          await sendBg({ type: "MARK_WHATSAPP_CREATED" });
        } catch (_e) {}
        if (mode === "running_full" && !whatsappNavigatedToStage2) {
          whatsappNavigatedToStage2 = true;
          startCountdownThenNavigate(
            ENGINE.buildMetaUrlPreservingBusinessId(ENGINE.STAGE2_SECURITY_CENTER_URL, (doc.location && doc.location.href) || ""),
            "✓ WhatsApp account ready! Opening Stage 2: Security Centre BM Verify"
          );
        } else if (mode === "running_stage1") {
          mode = "completed_stage1";
          addLog("WhatsApp account is ready. Open Stage 2 (Security Centre BM Verify) when ready.", "info");
        } else {
          addLog("WhatsApp account is ready — continue to Security Centre BM Verify when ready (Auto-Pilot resumes from the next screen).", "info");
        }
        notify();
        return { ok: true, whatsapp_done: true };
      }

      // ---- Creation dialog open: fill the visible step, then advance ----
      if (modal) {
        whatsappCreationStarted = true;
        waAddVerifyAttempts = 0;
        const dlgLow = ENGINE.normalizeText(modal.innerText || modal.textContent || "").toLowerCase();

        // Success screen after Finish -> tap Done/Continue and finish the stage.
        if (/account created|successfully created|you'?re (all set|done)|whatsapp account is ready/i.test(dlgLow)) {
          const okRes = await clickAdvanceWithRetry([/^done$/i, /^continue$/i, /^finish$/i], modal, 3);
          if (okRes.clicked) {
            whatsappCreationStarted = true;
            whatsappFinishClicked = true;
            addLog(`✓ Stage 1.5 (WhatsApp): confirmed '${okRes.text}' — WhatsApp account creation finished in Meta.`, "ok");
            notify();
            return { ok: true, whatsapp_step: true };
          }
        }

        // "Choose an account setup option" (screenshot): tap the
        // "Create a new WhatsApp account" ROW (smallest matching leaf/row),
        // never "Link a WhatsApp Business account".
        if (/choose an account setup option/.test(dlgLow)) {
          const rowCands = Array.from(modal.querySelectorAll('button, a, [role="button"], [role="option"], [role="menuitem"], div, span')).filter(
            (el) => !ENGINE.isInsideAssistant(el) && ENGINE.isElementVisible(el)
          );
          const hits = rowCands
            .map((el) => ({ el, txt: ENGINE.normalizeText(el.innerText || el.textContent || "") }))
            .filter((h) => /^create\s+a\s+new\s+whatsapp\s+account\b/i.test(h.txt) && h.txt.length <= 220);
          hits.sort((a, b) => a.txt.length - b.txt.length || (a.el.children?.length || 0) - (b.el.children?.length || 0));
          if (hits.length) {
            await humanTapDelay();
            hits[0].el.click();
            whatsappCreationStarted = true;
            addLog("✓ Stage 1.5 (WhatsApp): chose 'Create a new WhatsApp account' (WhatsApp Business Platform).", "ok");
            notify();
            return { ok: true, action: "clicked_create_new_whatsapp" };
          }
          addLog("Stage 1.5 (WhatsApp): tap 'Create a new WhatsApp account' in the setup options in Meta (not 'Link...').", "warn");
          notify();
          return { ok: true, whatsapp_step: true };
        }

        // A chooser that already lists this business's account -> don't duplicate.
        if (bizLow && dlgLow.includes(bizLow) && /existing account|already (have|created|connected)/.test(dlgLow) && !/display\s*name/.test(dlgLow)) {
          return proceedToStage2(`✓ A WhatsApp account for '${bizName}' already exists in Meta — skipping duplicate creation.`);
        }

        // If Meta first asks HOW to add, choose "Create a new WhatsApp Business account".
        const createChoice = ENGINE.selectMetaRadioOption(doc, /create\s+(a\s+)?(new\s+)?whats|create\s+(a\s+)?new\s+account/i, modal);
        if (createChoice.selected) addLog("✓ Stage 1.5 (WhatsApp): chose 'Create a new WhatsApp Business account'.", "ok");

        // Fill + Category + Display-name-only, phir VERIFY + RETRY pass:
        // slow loading par values revert / dropdown options der se aate
        // hain — match na ho to dusra pass khud retry karega.
        const catLabel = profile.whatsapp_category || "Professional Services";
        const categoryOnScreen = /categor/i.test(dlgLow);
        let fillRes = { filled: [], missing_in_profile: [] };
        let catRes = { selected: false };
        let dispSelected = false;
        // User instruction: WhatsApp profile me Facebook aksar display name
        // pehle se bhar deta hai (portfolio ka naam) — use EDIT nahi karna hai,
        // sirf Category select karni hai. Pehle se bhare hue display name
        // field ka snapshot lekar autofill ke baad wahi value wapas rakh
        // denge; naam khaali ho to business name fallback bhara hi rahega.
        // (Final step ka "Account name" purane vyavhaar se hi bharta hai.)
        const nameFieldLabelRe = /display\s*name/i;
        const prefilledNameFields = [];
        try {
          for (const inp of Array.from(modal.querySelectorAll("input, textarea"))) {
            const v = String(inp.value || "").trim();
            if (!v) continue;
            let lab = "";
            try {
              const d = ENGINE.getFieldDescriptor(inp, doc);
              lab = String((d && d.label) || "");
            } catch (_e) {}
            if (!lab) lab = String(inp.getAttribute?.("aria-label") || inp.getAttribute?.("placeholder") || "");
            if (nameFieldLabelRe.test(lab)) prefilledNameFields.push({ el: inp, value: String(inp.value || "") });
          }
        } catch (_e) {}
        for (let pass = 1; pass <= 2; pass++) {
          fillRes = ENGINE.autofillVisibleFormFields(doc, currentState, { overwriteExisting, scope: modal });
          // Facebook ka pehle se bhara naam wapas (edit nahi hua) — sirf wahi
          // fields jinki value autofill ne badli ho; baaki sab pehle jaisa.
          for (const pf of prefilledNameFields) {
            if (String(pf.el.value || "") !== pf.value) {
              try { ENGINE.setReactInputValue(pf.el, pf.value); } catch (_e) {}
            }
          }
          // Category = Professional Services — a SELECT dropdown (never typed
          // into). Real Meta UI: "Category" label + subtext above an EMPTY
          // trigger box, so label-associated selection runs first.
          catRes = { selected: false };
          if (typeof ENGINE.selectCategoryFromList === "function") {
            try {
              catRes = await ENGINE.selectCategoryFromList(doc, modal, catLabel);
            } catch (_e) { catRes = { selected: false }; }
          }
          if (!catRes.selected && typeof ENGINE.selectDropdownByLabel === "function") {
            try {
              catRes = await ENGINE.selectDropdownByLabel(doc, /categor(y|ies)?/i, /professional\s+services/i, modal);
            } catch (_e) { catRes = { selected: false }; }
          }
          if (!catRes.selected) {
            catRes = await ENGINE.selectCustomDropdownOption(doc, /(categor|professional\s+services)/i, /professional\s+services/i, modal);
          }
          if (!catRes.selected) {
            const rad = ENGINE.selectMetaRadioOption(doc, /professional\s+services/i, modal);
            if (rad.selected) catRes = { selected: true, label: rad.label };
          }
          // Visibility choice = Display name only (when Meta asks)
          const dispRes = ENGINE.selectMetaRadioOption(doc, /display\s+name\s+only/i, modal);
          if (dispRes.selected) dispSelected = true;
          await ENGINE.sleep(600);
          const nameOk =
            !bizName ||
            Array.from(modal.querySelectorAll("input")).some(
              (i) => ENGINE.normalizeText(i.value || "") === ENGINE.normalizeText(bizName)
            ) ||
            // Facebook ka pehle se bhara display name bhi OK hai (edit nahi karna).
            prefilledNameFields.some((pf) => String(pf.el.value || "").trim().length > 0);
          const catOk = !categoryOnScreen || catRes.selected;
          if (nameOk && catOk) break;
          if (pass === 1) addLog("Stage 1.5 verify: kuch fields abhi match nahi (slow loading?) — dobara fill/select try kar rahe hain...", "warn");
        }
        for (const f of fillRes.filled || []) {
          if (/whatsapp|display name|account name|phone|business name/i.test(f.label)) {
            // Jiska naam Facebook se pehle se bhara tha, use humne edit nahi kiya.
            if (prefilledNameFields.length && nameFieldLabelRe.test(f.label || "")) continue;
            addLog(`✓ Stage 1.5 (WhatsApp): Filled ${f.label} = ${f.value}${f.replaced ? ` (replaced '${f.replaced}')` : ""}`, "ok");
          }
        }
        if (prefilledNameFields.length) {
          addLog(`✓ Stage 1.5 (WhatsApp): Display name Facebook se pehle se bhara tha ('${prefilledNameFields[0].value}') — use edit nahi kiya, sirf Category select ki.`, "ok");
        }
        if (catRes.selected) addLog(`✓ Stage 1.5 (WhatsApp): Category = ${catRes.label || catLabel} (selected from dropdown)`, "ok");
        else if (categoryOnScreen) addLog(`Stage 1.5 (WhatsApp): Category dropdown se '${catLabel}' select nahi ho paya — Meta me Category par tap karke option chunein; Auto-Pilot next tick me dobara try karega.`, "warn");
        if (dispSelected) addLog("✓ Stage 1.5 (WhatsApp): selected 'Display name only'.", "ok");

        // Never fabricate the phone number WhatsApp will verify.
        if ((fillRes.missing_in_profile || []).some((m) => m.key === "mobile_number")) {
          addLog("⚠️ WhatsApp needs your genuine mobile number (from the Udyam PDF) — it is missing from your profile, so nothing was fabricated. Add it in the dashboard, then resume Auto-Pilot.", "warn");
          mode = "paused";
          notify();
          return { ok: false, reason: "whatsapp_phone_missing" };
        }

        if (autoAdvance && categoryOnScreen && !catRes.selected) {
          // Meta keeps Continue greyed until a category is chosen — do not
          // tap it pointlessly; the next tick retries the dropdown select.
          addLog("Stage 1.5 (WhatsApp): Category select hone tak Continue nahi dabayenge (Meta use grey rakhta hai).", "info");
        } else if (autoAdvance) {
          const adv = await clickAdvanceWithRetry(
            [/^next$/i, /^continue$/i, /^finish$/i, /^create(\s+(a\s+)?(whats(apps)?\s+)?account)?$/i, /^create\s+whatsapp.*$/i],
            modal
          );
          if (adv.clicked) {
            if (/^finish$/i.test(adv.text || "")) whatsappFinishClicked = true;
            addLog(`→ Stage 1.5 (WhatsApp): Clicked '${adv.text}'. If Meta asks for a code/CAPTCHA next, Auto-Pilot pauses for you automatically.`, "info");
          } else {
            addLog("Stage 1.5 (WhatsApp): details are filled — click 'Next'/'Create' in Meta to continue (any code/CAPTCHA step stays manual).", "info");
          }
        } else {
          addLog("Stage 1.5 (WhatsApp): details filled — review and click 'Next'/'Create' in Meta when ready.", "info");
        }
        notify();
        return { ok: true, whatsapp_step: true };
      }

      // ---- No dialog: WhatsApp accounts list page ----
      const listsBusiness = Boolean(bizLow && pageLow.includes(bizLow) && /\+91|phone|connected|active/.test(pageLow));
      // Screenshot-confirmed accounts-list detail pane: "Display name <business>".
      // If that exact display name is already listed and creation was not
      // started in this run, the account already exists — never duplicate it.
      const alreadyListed = Boolean(
        bizLow &&
          (pageLow.includes(`display name ${bizLow}`) ||
            pageLow.includes(`display name: ${bizLow}`) ||
            pageLow.includes(`display name - ${bizLow}`))
      );
      if (!whatsappCreationStarted && alreadyListed) {
        return proceedToStage2(`✓ A WhatsApp account with display name '${bizName}' already exists in Meta — no duplicate created.`);
      }
      // Accounts-list row detection (user screenshot: number row with the
      // business name under it; the portfolio header is excluded by
      // requiring the exact name AFTER the "WhatsApp accounts" heading).
      // If such a row exists, the account is already created — do NOT click
      // "+ Add" again (no duplicates); hand over to BM verification.
      let bizRowListed = false;
      if (bizLow && !whatsappCreationStarted) {
        try {
          const waHeading = Array.from(doc.querySelectorAll("h1, h2, h3, h4, div, span")).find(
            (el) => ENGINE.isElementVisible(el) && /^whats\s*app\s+accounts?$/i.test(ENGINE.normalizeText(el.textContent || ""))
          );
          bizRowListed = Array.from(doc.querySelectorAll("div, span"))
            .filter((el) => ENGINE.isElementVisible(el) && ENGINE.normalizeText(el.textContent || "").toLowerCase() === bizLow)
            .some((el) => !waHeading || (typeof ENGINE.isAfterInDocument === "function" ? ENGINE.isAfterInDocument(doc, waHeading, el) : true));
        } catch (_e) { bizRowListed = false; }
      }
      if (!whatsappCreationStarted && bizRowListed) {
        return proceedToStage2(`✓ A WhatsApp account for '${bizName}' is already listed in Meta — no duplicate created.`);
      }
      // Finish was clicked in the creation wizard (Messaging account step):
      // creation is submitted even though a display-name-only account may
      // show no phone number in the list.
      if (whatsappFinishClicked) {
        return proceedToStage2(`✓ WhatsApp account creation finished in Meta for '${bizName}'.`);
      }
      if (whatsappCreationStarted && listsBusiness) {
        return proceedToStage2(`✓ WhatsApp account for '${bizName}' is now created/listed in Meta.`);
      }
      if (whatsappCreationStarted && !listsBusiness) {
        const waBtn = typeof ENGINE.findWhatsAppAddButton === "function" ? ENGINE.findWhatsAppAddButton(doc) : null;
        const addBtn =
          (waBtn && waBtn.element ? { text: waBtn.text, element: waBtn.element } : null) ||
          ENGINE.findVisibleMetaButtons(doc, doc.body).find((b) => /^\+?\s*add\b/i.test(b.text) && !b.disabled);
        if (addBtn && addBtn.element) {
          // VERIFY: pehle wala Add tap dialog nahi khola (slow net) — bounded
          // re-tap karke dobara check karenge, loop-create nahi karenge.
          waAddVerifyAttempts += 1;
          if (waAddVerifyAttempts <= 2) {
            await humanTapDelay();
            if (typeof ENGINE.tapElementRobust === "function") ENGINE.tapElementRobust(addBtn.element, { pointer: waAddVerifyAttempts >= 2 });
            else addBtn.element.click();
            addLog(`Stage 1.5 (WhatsApp) verify: 'Add' tap ke baad creation dialog nahi khula — dobara tap kiya (attempt ${waAddVerifyAttempts})...`, "warn");
            notify();
            return { ok: true, action: "clicked_add_whatsapp_retry" };
          }
          mode = "paused";
          addLog("WhatsApp creation seems unfinished (no account for your business is listed yet). Click 'Add'/'Create WhatsApp account' in Meta once more, or resume Auto-Pilot — it will not loop-create duplicates.", "warn");
          notify();
          return { ok: false, reason: "whatsapp_unfinished" };
        }
      }
      // Start creation from the list page — the CORRECT "+ Add" button
      // (engine finder: scoring-based — "+ Add"-prefix label (duplicated
      // sr-text safe), after WhatsApp accounts heading / near the phone
      // search box, primary-styled; existing-account rows blacklisted).
      const waAdd = typeof ENGINE.findWhatsAppAddButton === "function" ? ENGINE.findWhatsAppAddButton(doc) : null;
      if (waAdd && waAdd.element) {
        await humanTapDelay();
        if (typeof ENGINE.tapElementRobust === "function") ENGINE.tapElementRobust(waAdd.element);
        else waAdd.element.click();
        whatsappCreationStarted = true;
        addLog(`Stage 1.5 (WhatsApp): Clicked '${waAdd.text}' (+ Add) to start creating your WhatsApp Business account (name: ${bizName || "business name from PDF"}) — choose 'Create a new WhatsApp account' in Meta; Auto-Pilot then fills it.`, "ok");
        notify();
        return { ok: true, action: "clicked_add_whatsapp" };
      }
      const genericAdd = await clickMetaButtonDelayed(/^\+?\s*add\b/i, { scope: doc.body });
      if (genericAdd.clicked) {
        whatsappCreationStarted = true;
        addLog("Stage 1.5 (WhatsApp): Clicked 'Add' — choose 'Create a new WhatsApp Business account' in Meta; Auto-Pilot then fills it.", "ok");
        notify();
        return { ok: true, action: "clicked_add_whatsapp" };
      }
      if (listsBusiness) {
        return proceedToStage2(`✓ A WhatsApp account for '${bizName}' already exists in Meta — no duplicate created.`);
      }
      addLog("Stage 1.5 (WhatsApp): could not find the 'Add'/'Create WhatsApp account' button automatically — click it in Meta once (WhatsApp accounts page), then Auto-Pilot fills the business name, Professional Services category and 'Display name only' for you.", "warn");
      notify();
      return { ok: false, reason: "no_add_whatsapp_btn" };
    }

    /**
     * Core step executor: inspects the live Meta DOM and executes the exact next safe action.
     */
    /** Verify pass: har editable field ki current value profile se compare
     *  karo. Slow net par form adhoora render hota hai / React value revert
     *  kar deta hai — mismatch count caller ko retry karne deta hai. */
    function countFieldMismatches(scopeEl) {
      const profile = ENGINE.flattenProfileForAutofill(currentState);
      const controls = ENGINE.collectEditableControls(doc, scopeEl);
      let checked = 0;
      let mismatches = 0;
      const mismatchLabels = [];
      for (const el of controls) {
        if (String(el.tagName || "").toUpperCase() === "SELECT") continue; // country select alag se verified hota hai
        const desc = ENGINE.getFieldDescriptor(el, doc);
        const m = ENGINE.matchProfileValueForFieldDescriptor(desc, profile);
        if (!m || !m.value || m.missing_key || m.skipped_sensitive || m.skip_optional_line2) continue;
        checked += 1;
        const curRaw = el.value !== undefined && el.value !== null ? String(el.value) : el.textContent || "";
        const cur = ENGINE.normalizeText(curRaw);
        if (cur.toLowerCase() !== ENGINE.normalizeText(m.value).toLowerCase()) {
          mismatches += 1;
          mismatchLabels.push(m.label || desc.label || "?");
        }
      }
      return { checked, mismatches, mismatchLabels };
    }

    async function tick(force = false, singleShot = false) {
      if (!ENGINE || !doc) return { ok: false };
      if (busy) return { ok: true, skipped: "busy" };
      if (!force && !singleShot && !isRunningMode() && mode !== "paused_for_manual") return { ok: true, skipped: "inactive" };

      busy = true;
      try {
        await refreshProfileState();
        await checkPendingCreatePortfolio();
        const scope = ENGINE.getActiveFormScope(doc);
        const fullPageText = (doc.body && doc.body.innerText) || "";
        const ctx = ENGINE.detectMetaPageContext(fullPageText, (doc.location && doc.location.href) || "", doc);
        const modal = ENGINE.findActiveMetaModal(doc);
        lastContext = ctx;

        // 1. HARD STOP: OTP or CAPTCHA always pauses cleanly and NEVER auto-fills/bypasses!
        if (ctx.must_stop_manual) {
          if (mode !== "paused_for_manual") {
            modeBeforeManualPause = mode;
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
          mode =
            modeBeforeManualPause === "running_stage1" ||
            modeBeforeManualPause === "running_full" ||
            modeBeforeManualPause === "running_stage2" ||
            modeBeforeManualPause === "running_whatsapp"
              ? modeBeforeManualPause
              : "running_stage2";
          modeBeforeManualPause = null;
          lastFingerprint = "";
          addLog("✓ Manual OTP/CAPTCHA completed! Auto-Pilot automatically resumed.", "ok");
        }

        if (!force && !singleShot && !isRunningMode()) {
          notify();
          return { ok: true, skipped: "not_running" };
        }

        // Countdown navigation chal raha hai (3s) — is beech koi step dobara
        // mat chalao. Yahi re-entry Stage-1 Edit re-tap/refill loop banati
        // thi ("MASTER ruk ja rha / bahut time"). 20s expiry safety ke liye:
        // navigation fail ho jaye to pilot dobara check karega, hamesha ke
        // liye atka nahi rahega.
        if (advancePending) {
          if (Date.now() - advancePendingAt < 20000) {
            notify();
            return { ok: true, skipped: "advancing" };
          }
          advancePending = false;
          addLog("Stage advance: navigation der se hui lagti hai — Auto-Pilot dobara check kar raha hai...", "warn");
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

        if (ctx.screen_id !== "bm_verify_contact") contactBlankWebsiteNextAttempts = 0;
        if (ctx.screen_id !== "bm_verify_upload_docs") uploadCutPhaseDone = false;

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

        // Standalone WhatsApp mode launched from the popup/panel button:
        // only act on WhatsApp creation screens (never hijack other flows).
        if (
          mode === "running_whatsapp" &&
          ctx.screen_id !== "whatsapp_accounts" &&
          ctx.screen_id !== "whatsapp_create_dialog"
        ) {
          if (ctx.screen_id === "business_info_page" || ctx.screen_id === "security_center_home") {
            startCountdownThenNavigate(
              ENGINE.buildMetaUrlPreservingBusinessId(ENGINE.WHATSAPP_ACCOUNTS_URL, (doc.location && doc.location.href) || ""),
              "✓ WhatsApp account banane ke liye WhatsApp accounts page khol rahe hain..."
            );
            notify();
            return { ok: true, action: "whatsapp_navigate", context: ctx };
          }
          addLog("WhatsApp creation: open the WhatsApp accounts page (Settings → WhatsApp accounts, or tap '💬 Create WhatsApp Account' again) — Auto-Pilot starts there automatically.", "warn");
          notify();
          return { ok: false, reason: "whatsapp_wrong_page", context: ctx };
        }

        // =========================================================
        // STAGE 1: BUSINESS INFO PAGE (Screenshot 01-32-00 + Edit Modal)
        // =========================================================
        if (ctx.screen_id === "business_info_page") {
          const activePortfolio = ENGINE.detectActivePortfolioName(doc);
          portfolioWarning = "";
          const expectedPfName = profile.pilot_config.expected_portfolio_name || "";
          const expectedPfJunk = /delete|portfolio\s+info/i.test(expectedPfName) || expectedPfName.length > 60;
          if (expectedPfName && !expectedPfJunk && activePortfolio) {
            if (activePortfolio.toLowerCase() !== expectedPfName.toLowerCase()) {
              portfolioWarning = `Wrong Business Portfolio selected! Meta shows '${activePortfolio}', expected '${profile.pilot_config.expected_portfolio_name}'. Select the right portfolio in Meta first.`;
              mode = "paused";
              addLog(portfolioWarning, "err");
              notify();
              return { ok: false, reason: "portfolio_mismatch" };
            }
          }

          // Check if Business Details Edit modal/drawer is ALREADY open.
          // Use the engine's SCOPED editor detection: the old heuristic (any
          // 2+ inputs anywhere on the page + summary text like "Legal business
          // name") misfired on the closed Settings page, so the editor was
          // never auto-opened and the user had to tap Edit manually. Now the
          // editor counts as open only when its scoped container (dialog or
          // inline drawer) actually holds >=2 editable inputs.
          const s1Inputs = ENGINE.collectEditableControls(doc, modal || doc.body);
          const looksLikeBizEditModal =
            s1Inputs.length >= 2 &&
            /legal\s+business\s+name|street\s+address|business\s+phone|pin\s*code/i.test(
              (modal && (modal.innerText || modal.textContent)) || fullPageText
            );
          let editScope = ENGINE.findBusinessDetailsEditScope ? ENGINE.findBusinessDetailsEditScope(doc) : null;
          const editorInputCount = editScope ? ENGINE.collectEditableControls(doc, editScope).length : 0;
          let editorOpen = Boolean((modal && looksLikeBizEditModal) || editorInputCount >= 2);
          let fillScope = editScope || modal || undefined;
          if (editorOpen) stage1EditAttempts = 0;

          // MASTER re-run par Stage 1 pehle se verified-save hai to dobara
          // Edit kholkar refill karna hi "bahut time" aur loop ki wajah tha.
          // Flag (MARK_STAGE1_SAVED) set hai + editor band hai → seedha
          // WhatsApp step par countdown-navigate karo.
          const stage1AlreadySaved = Boolean(
            currentState && currentState.workflow_progress && currentState.workflow_progress.stage1_business_info_saved
          );
          // Flag reset/missing ho tab bhi: info page par saved values (business
          // naam + Udyam number) dikh rahe hon to dobara refill time waste hai.
          const pageShowsSavedInfo = (() => {
            try {
              if (editorOpen) return false;
              const t = ENGINE.normalizeText(fullPageText || "").toLowerCase();
              const bn = ENGINE.normalizeText(profile.business_name || "").toLowerCase();
              const un = ENGINE.normalizeText(profile.udyam_registration_number || "").toLowerCase();
              return Boolean(bn && un && t.includes(bn) && t.includes(un));
            } catch (_e) { return false; }
          })();
          if (!editorOpen && (stage1AlreadySaved || pageShowsSavedInfo) && mode === "running_full") {
            addLog("✓ Stage 1 (Business Info) pehle se saved hai — dobara fill nahi karenge, seedha WhatsApp account step par badhte hain.", "ok");
            startCountdownThenNavigate(
              ENGINE.buildMetaUrlPreservingBusinessId(ENGINE.WHATSAPP_ACCOUNTS_URL, (doc.location && doc.location.href) || ""),
              "✓ Stage 1 already saved! Next: creating your WhatsApp Business account, then BM verification"
            );
            notify();
            return { ok: true, action: "stage1_skipped_advance" };
          }

          if (!editorOpen) {
            if (stage1EditAttempts >= 3) {
              mode = "paused";
              addLog("Stage 1: Auto-Pilot tapped the Business details Edit button 3 times but the editor did not open in Meta (this layout's pencil control may need a direct tap). Please tap the pencil/Edit icon next to Business details once — Auto-Pilot fills automatically as soon as it opens.", "warn");
              notify();
              return { ok: false, reason: "edit_open_failed" };
            }
            const editBtn = ENGINE.findBusinessDetailsEditButton(doc);
            if (editBtn) {
              stage1EditAttempts += 1;
              addLog(`Stage 1: Clicking 'Business details -> Edit' in Meta... (attempt ${stage1EditAttempts})`, "info");
              editBtn.scrollIntoView?.({ behavior: "smooth", block: "center" });
              await humanTapDelay();
              // Robust tap: pointer sequence + click on the button AND its
              // inner clickable child (Comet handlers often sit inside;
              // a bare outer .click() can miss on the mobile layout).
              if (typeof ENGINE.tapElementRobust === "function") {
                ENGINE.tapElementRobust(editBtn, { pointer: stage1EditAttempts >= 2 });
              } else {
                editBtn.click();
              }
              // Wait for the editor to actually OPEN (slow phones can take
              // seconds; re-clicking meanwhile can toggle the drawer shut).
              // ~15 x 400ms = up to 6s in a real browser. If it opens, fall
              // through and fill in this SAME tick.
              let openedScope = null;
              let wrongEditorOpen = false;
              let wrongScope = null;
              let bestScope = null;
              let bestN = 0;
              const bizEditorTextRe = /business\s+details|legal\s+business\s+name|legal\s+name|street\s+address/i;
              for (let w = 0; w < 15 && !openedScope && !wrongEditorOpen; w++) {
                await ENGINE.sleep(400);
                const s2 = ENGINE.findBusinessDetailsEditScope ? ENGINE.findBusinessDetailsEditScope(doc) : null;
                const n2 = s2 ? ENGINE.collectEditableControls(doc, s2).length : 0;
                const s2Txt = s2 ? ENGINE.normalizeText(s2.innerText || s2.textContent || "") : "";
                const s2IsBiz = Boolean(s2 && bizEditorTextRe.test(s2Txt));
                if (s2IsBiz && n2 > bestN) { bestN = n2; bestScope = s2; }
                if (s2 && n2 >= 2 && !s2IsBiz) {
                  wrongEditorOpen = true; wrongScope = s2;
                  break;
                }
                if (s2IsBiz && n2 >= 4) {
                  openedScope = s2;
                  break;
                }
                const m2 = ENGINE.findActiveMetaModal ? ENGINE.findActiveMetaModal(doc) : null;
                if (m2 && m2 !== s2) {
                  const mn = ENGINE.collectEditableControls(doc, m2).length;
                  const m2IsBiz = bizEditorTextRe.test(ENGINE.normalizeText(m2.innerText || m2.textContent || ""));
                  if (m2IsBiz && mn > bestN) { bestN = mn; bestScope = m2; }
                  if (mn >= 2 && !m2IsBiz) {
                    wrongEditorOpen = true; wrongScope = m2;
                    break;
                  }
                  if (m2IsBiz && mn >= 4) {
                    openedScope = m2;
                    break;
                  }
                }
                if (!openedScope && ENGINE.isBusinessDetailsEditorOpen(doc)) {
                  const fb = s2 || m2 || (ENGINE.findActiveMetaModal ? ENGINE.findActiveMetaModal(doc) : null);
                  if (fb && bizEditorTextRe.test(ENGINE.normalizeText(fb.innerText || fb.textContent || ""))) {
                    const fn2 = ENGINE.collectEditableControls(doc, fb).length;
                    if (fn2 > bestN) { bestN = fn2; bestScope = fb; }
                  }
                }
              }
              if (!openedScope && !wrongEditorOpen && bestScope) openedScope = bestScope;
              if (wrongEditorOpen) {
                addLog("Stage 1: The wrong editor opened (not Business details) — closing it and retrying the correct Edit button...", "warn");
                try {
                  const closeBtn = Array.from((wrongScope || doc.body).querySelectorAll('button, [role="button"], a[role="button"]')).find(
                    (b) =>
                      ENGINE.isElementVisible(b) &&
                      /^(cancel|close|back)$/i.test(ENGINE.normalizeText(b.innerText || b.textContent || ""))
                  );
                  if (closeBtn) {
                    if (typeof ENGINE.tapElementRobust === "function") ENGINE.tapElementRobust(closeBtn);
                    else closeBtn.click();
                  }
                } catch (_e) {}
              }
              if (openedScope) {
                addLog("✓ Stage 1: Business details editor opened — filling now...", "ok");
                stage1EditAttempts = 0;
                editorOpen = true;
                editScope = openedScope;
                fillScope = editScope || modal || undefined;
              } else {
                // Editor did not open yet: retry automatically (bounded to
                // 3 attempts above, then an honest pause message).
                if (isRunningMode() && stage1EditAttempts < 3 && typeof setTimeout === "function") {
                  setTimeout(() => {
                    tick(true).catch(() => {});
                  }, 1500);
                }
                return { ok: true, action: "clicked_business_info_edit" };
              }
            } else {
              let diagTxt = "";
              try {
                const d = ENGINE.diagnoseCurrentMetaPage(doc);
                diagTxt = ` (diagnose: editor_open=${d.editor_open}, edit_found=${d.edit_button_found}, editable_inputs=${d.editable_inputs}, headings=${d.heading_candidates}, editButtons=${d.edit_like_buttons})`;
              } catch (_e) {}
              addLog(`Stage 1: Could not find 'Business details -> Edit' button automatically${diagTxt} — click the pencil/Edit icon next to Business details in Meta (Auto-Pilot fills as soon as the editor opens).`, "warn");
              return { ok: false, reason: "no_edit_btn" };
            }
          }

          // Loop guard: ek hi run me Stage-1 fill cycles 3 se zyada hon to
          // honest pause — kabhi infinite refill nahi (user report: MASTER
          // "ruk ja raha / bahut time le raha" isi loop se lagta tha).
          stage1FillCycles += 1;
          if (stage1FillCycles > 3) {
            mode = "paused";
            addLog("⚠️ Stage 1 fill 3 baar try kiya par aage nahi badh paya — loop rok diya hai taaki time waste na ho. Meta ke editor me jo field error dikhe use sahi karke 'Fill Business Information' dabayein, Auto-Pilot wahi se aage badhega.", "err");
            notify();
            return { ok: false, reason: "stage1_loop_guard" };
          }

          // Fill & overwrite + VERIFY + RETRY: slow net par inputs der se
          // render hote hain / React value revert kar deta hai. Har pass ke
          // baad values wapas padhkar compare — mismatch ho to scope
          // dobara collect karke phir fill (bounded 3 passes).
          let fillRes = { filled: [], missing_in_profile: [] };
          let verifyInfo = { checked: 0, mismatches: -1, mismatchLabels: [] };
          for (let pass = 1; pass <= 3; pass++) {
            const liveScope = (ENGINE.findBusinessDetailsEditScope ? ENGINE.findBusinessDetailsEditScope(doc) : null) || fillScope;
            fillRes = ENGINE.autofillVisibleFormFields(doc, currentState, {
              overwriteExisting: overwriteExisting !== false,
              scope: liveScope,
            });
            lastMissingFields = fillRes.missing_in_profile || [];
            await ENGINE.sleep(700);
            try {
              verifyInfo = countFieldMismatches(liveScope);
            } catch (_e) {
              verifyInfo = { checked: 0, mismatches: -1, mismatchLabels: [] };
            }
            if (verifyInfo.mismatches > 0 && pass < 3) {
              addLog(`Stage 1 verify (pass ${pass}/${verifyInfo.checked} checked): ${verifyInfo.mismatches} mismatch (${verifyInfo.mismatchLabels.slice(0, 4).join(", ")}) — dobara fill retry kar rahe hain...`, "warn");
              await ENGINE.sleep(900);
            } else {
              addLog(`Stage 1 verify (pass ${pass}): ${verifyInfo.checked} fields checked, ${verifyInfo.mismatches < 0 ? "verify n/a" : verifyInfo.mismatches + " mismatch"}`, "info");
            }
            if (verifyInfo.mismatches === 0) break;
          }

          for (const f of fillRes.filled || []) {
            addLog(`✓ Filled ${f.label} = ${f.value}${f.replaced ? ` (replaced '${f.replaced}')` : ""}`, "ok");
          }
          if ((fillRes.missing_in_profile || []).length) {
            addLog(
              `⚠️ Missing genuine details (not fabricated): ${fillRes.missing_in_profile.map((m) => m.label).join(", ")}`,
              "warn"
            );
          }

          // Country is a SELECTION list (tap the India radio row), not a
          // type-in field: when this editor's Country dropdown is not already
          // showing India, open it and tap the India row (scrolling the list
          // when needed). Already-India is detected without opening the list.
          try {
            const countryRes = typeof ENGINE.selectCountryIndia === "function"
              ? await ENGINE.selectCountryIndia(doc, fillScope)
              : await ENGINE.selectCustomDropdownOption(doc, /country|select|india/i, /^india$/i, fillScope);
            if (countryRes.selected) {
              if (!countryRes.alreadySelected) addLog(`✓ Stage 1: Country = ${countryRes.label} (selected from the Country list)`, "ok");
            } else {
              addLog("Stage 1: Country is not set to India yet — tap 'India' in the Country selection list in Meta (Auto-Pilot retries on the next step).", "warn");
            }
          } catch (_e) {}

          if (autoAdvance) {
            let saveRes = { clicked: false };
            let saveConfirmed = false;
            let saveHadError = false;
            const visibleAlertText = () => {
              try {
                const pools = [];
                if (fillScope && typeof fillScope.querySelectorAll === "function") {
                  pools.push(...Array.from(fillScope.querySelectorAll('[role="alert"], [role="status"]')));
                }
                if (doc && doc.body && typeof doc.body.querySelectorAll === "function") {
                  pools.push(...Array.from(doc.body.querySelectorAll('[role="alert"]')));
                }
                for (const el of pools) {
                  if (!ENGINE.isElementVisible(el)) continue;
                  const tt = ENGINE.normalizeText(el.innerText || el.textContent || "");
                  if (tt) return tt;
                }
              } catch (_e) {}
              return "";
            };
            for (let sTry = 1; sTry <= 2 && !saveConfirmed; sTry++) {
              saveRes = await clickAdvanceWithRetry([/^save(\s+changes)?$/i], fillScope);
              if (!saveRes.clicked) break;
              addLog(`✓ Stage 1: 'Save' tap kiya (attempt ${sTry}) — verify kar rahe hain ki save hua...`, "info");
              await ENGINE.sleep(800);
              for (let w = 0; w < 12 && !saveConfirmed; w++) {
                if (!ENGINE.isBusinessDetailsEditorOpen(doc)) {
                  saveConfirmed = true;
                } else {
                  // Success toast ("…saved") dikha to editor-khula detection ke
                  // bawajood CONFIRMED mano — success text ko error samajhna
                  // hi loop ki jad tha.
                  try {
                    const at = visibleAlertText();
                    if (at && /saved|successfully|updated/i.test(at) && !/error|failed|invalid/i.test(at)) saveConfirmed = true;
                  } catch (_e) {}
                  if (!saveConfirmed) await ENGINE.sleep(300);
                }
              }
              if (!saveConfirmed && sTry === 2) {
                try {
                  // Asli save-error = visible alert jisme text ho, YA khaali
                  // required field par aria-invalid. Bhare hue field par sirf
                  // aria-invalid flag aksar stale Meta state hota hai (verify
                  // pass values pehle hi match kar chuka hai) — use error
                  // mat mano, saved mankar aage badho.
                  const atNow = visibleAlertText();
                  if (atNow && /error|invalid|required|failed|please\s+(enter|select|correct)|correct\s+the/i.test(atNow)) {
                    saveHadError = true;
                  } else if (fillScope && typeof fillScope.querySelectorAll === "function") {
                    const invalids = Array.from(fillScope.querySelectorAll('[aria-invalid="true"]')).filter((el) =>
                      ENGINE.isElementVisible(el)
                    );
                    saveHadError = invalids.some((el) => {
                      if (ENGINE.normalizeText(el.value || el.textContent || "")) return false;
                      let lab = "";
                      try {
                        const desc = ENGINE.getFieldDescriptor ? ENGINE.getFieldDescriptor(el, doc) : null;
                        lab = String((desc && desc.label) || el.getAttribute?.("aria-label") || "");
                      } catch (_e) {}
                      return !/optional|line\s*2/i.test(lab);
                    });
                  }
                } catch (_e) {}
                if (!saveHadError) {
                  saveConfirmed = true;
                  addLog("Stage 1 verify: Save tap confirm hai (bina field-error ke editor khula detect hua — slow net par band hona der se dikhta hai), saved mankar aage badhte hain.", "info");
                }
              }
            }
            if (saveConfirmed) {
              addLog("✓ Stage 1: Save verified — Business Info saved!", "ok");
              await sendBg({ type: "MARK_STAGE1_SAVED" });
              stage1SaveFailures = 0;
              stage1FillCycles = 0;
              await ENGINE.sleep(400);
              if (mode === "running_stage1") {
                mode = "completed_stage1";
                addLog("✓ Stage 1 complete! Your Business Info is saved.", "ok");
              } else if (mode === "running_full") {
                // MASTER hamesha aage badhta hai — auto_navigate config gate
                // par nirbhar nahi (wahi band hone par Stage-1 refill loop
                // ban raha tha). Order: Business Info → WhatsApp → BM Verify.
                if (profile.pilot_config.create_whatsapp_before_verify) {
                  startCountdownThenNavigate(
                    ENGINE.buildMetaUrlPreservingBusinessId(ENGINE.WHATSAPP_ACCOUNTS_URL, (doc.location && doc.location.href) || ""),
                    "✓ Stage 1 saved! Next: creating your WhatsApp Business account, then BM verification"
                  );
                } else {
                  startCountdownThenNavigate(
                    ENGINE.buildMetaUrlPreservingBusinessId(ENGINE.STAGE2_SECURITY_CENTER_URL, (doc.location && doc.location.href) || ""),
                    "✓ Stage 1 saved! Opening Stage 2: Security Centre BM Verify"
                  );
                }
              }
            } else if (saveRes.clicked) {
              stage1SaveFailures += 1;
              if (stage1SaveFailures >= 2) {
                mode = "paused";
                addLog("⚠️ Stage 1 verify: Save ke baad editor me field error 2 baar dikha — loop rok diya hai taaki time waste na ho. Meta me red-highlighted field dekho/sahi karo, phir 'Fill Business Information' dabao — Auto-Pilot wahi se aage badhega.", "err");
              } else {
                addLog("⚠️ Stage 1 verify: Save ke baad editor me field error dikh raha hai — Meta me red-highlighted field sahi karke dobara 'Fill Business Information' dabayein (Auto-Pilot retry karega).", "warn");
              }
            }
          } else {
            addLog("Stage 1 fields filled — review and click 'Save' in Meta, or click 'Run This Step Now'.", "ok");
          }
          notify();
          return { ok: true, stage1_filled: fillRes.filled.length };
        }

        // =========================================================
        // STAGE 1.5: WHATSAPP BUSINESS ACCOUNT CREATION
        // (after Stage 1 Business Info, before Stage 2 BM verification)
        // =========================================================
        if (ctx.screen_id === "whatsapp_accounts" || ctx.screen_id === "whatsapp_create_dialog") {
          return runWhatsAppStep(ctx, modal, fullPageText, autoAdvance, overwriteExisting, profile);
        }

        // =========================================================
        // STAGE 2: SECURITY CENTRE MAIN PAGE (Screenshot 01-33-22)
        // =========================================================
        if (ctx.screen_id === "security_center_home") {
          const openModalGuard = ENGINE.findActiveMetaModal ? ENGINE.findActiveMetaModal(doc) : null;
          if (openModalGuard) {
            addLog("Stage 2: A verification modal is open — Auto-Pilot waits for that screen instead of tapping the button behind it.", "info");
            notify();
            return { ok: false, reason: "modal_open_on_home", context: ctx };
          }
          // BUTTON-FIRST (no BM-verification status guessing — removed per user
          // report: page text containing "verified" wrongly claimed
          // submitted/verified while Meta offered a Continue button).
          // Tap the primary blue button Meta actually shows: "Start
          // verification", "Continue", or any other primary blue action.
          // While Meta is still loading (button present but disabled, e.g.
          // skeleton sheet), wait with random human delays and re-check a
          // few times instead of concluding anything from page text.
          let lastPrimary = null;
          for (let attempt = 0; attempt < 6; attempt++) {
            const primary =
              (typeof ENGINE.findPrimaryMetaButton === "function" && ENGINE.findPrimaryMetaButton(doc, doc.body)) || null;
            if (primary) lastPrimary = primary;
            if (primary && !primary.disabled && primary.element) {
              await humanTapDelay();
              try {
                if (typeof MouseEvent !== "undefined" && typeof primary.element.dispatchEvent === "function") {
                  primary.element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
                  primary.element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
                }
              } catch (_e) {}
              primary.element.click();
              addLog(`Stage 2: Clicked '${primary.text}' — the Business Verification button in Security Centre...`, "ok");
              const action = /^start\s+verification$/i.test(primary.text)
                ? "clicked_start_verification"
                : /^continue/i.test(primary.text)
                  ? "clicked_continue_verification"
                  : "clicked_primary_button";
              return { ok: true, action, button_text: primary.text, context: ctx };
            }
            if (attempt < 5) await ENGINE.sleep(randomTapDelayMs());
          }
          if (lastPrimary && lastPrimary.disabled) {
            addLog(`Stage 2: Found Meta's blue '${lastPrimary.text}' button but it is still disabled/loading — Auto-Pilot will keep retrying as soon as Meta enables it (or tap it yourself once it turns solid blue).`, "warn");
          } else {
            addLog("Stage 2: Could not find a primary blue button ('Start verification' / 'Continue' / other blue action) in Security Centre yet — scroll to Business Verification in Meta, or tap its blue button once; Auto-Pilot then continues from the next screen.", "warn");
          }
          return { ok: false, reason: "no_primary_button", context: ctx };
        }

        // =========================================================
        // STAGE 2: MODAL 1 — WELCOME "Verify <Portfolio>" (01-33-36)
        // =========================================================
        if (ctx.screen_id === "bm_verify_welcome") {
          const res = await clickMetaButtonDelayed(/^get\s+started$/i, { scope: modal || undefined });
          if (res.clicked) {
            addLog("Stage 2: Clicked 'Get started' on BM Verify welcome modal.", "ok");
            return { ok: true, action: "clicked_get_started" };
          }
        }

        // =========================================================
        // STAGE 2: MODAL 2 — SELECT A COUNTRY = INDIA (01-33-43)
        // =========================================================
        if (ctx.screen_id === "bm_verify_country") {
          const dropRes = await ENGINE.selectCustomDropdownOption(doc, /country|select|india/i, /^india$/i, modal);
          if (dropRes.selected) {
            addLog(`✓ Stage 2: Country = ${dropRes.label}`, "ok");
          } else {
            addLog("Stage 2: Please select Country = 'India' in Meta dropdown.", "warn");
          }
          if (autoAdvance && dropRes.selected) {
            const nx = await clickAdvanceWithRetry([/^next$/i, /^continue$/i], modal || undefined);
            if (nx.clicked) addLog(`→ Clicked '${nx.text}' (Country).`, "info");
            else addLog("Country is set to India, but Meta's Next button is not enabled/found yet — Auto-Pilot retries automatically. If it stays, tap 'Next' in Meta once and Auto-Pilot continues from the next screen.", "warn");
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
            const nx = await clickAdvanceWithRetry([/^next$/i, /^continue$/i], modal || undefined);
            if (nx.clicked) addLog(`→ Clicked '${nx.text}' (Business Type).`, "info");
          }
          notify();
          return { ok: true };
        }

        // =========================================================
        // STAGE 2: MODAL 4 — REGISTERED vs NOT YET REGISTERED (01-33-54; dashboard Step 2 choice, default Registered)
        // =========================================================
        if (ctx.screen_id === "bm_verify_registration_status") {
          const choice = profile.pilot_config.registration_status_choice || "Registered";
          const pat = /not\s+yet/i.test(choice) ? /not\s+yet\s+registered/i : /^registered\b/i;
          const rad = ENGINE.selectMetaRadioOption(doc, pat, modal);
          if (rad.selected) {
            addLog(`✓ Stage 2: Selected Registration Status = ${choice}`, "ok");
          } else {
            addLog(`Stage 2: Please select '${choice}' in Meta.`, "warn");
          }
          if (rad.selected && !/not\s+yet/i.test(choice)) {
            // Registered chune par Meta isi screen par Registration Number
            // field khol sakta hai — visible ho to abhi bhar dein (identity
            // screen par bhi autofill ise sambhalega). Best-effort hai;
            // baaki flow bilkul pehle jaisa hi rehta hai.
            try {
              const regFill = ENGINE.autofillVisibleFormFields(doc, currentState, { overwriteExisting, scope: modal || undefined });
              for (const f of regFill.filled || []) {
                addLog(`✓ Stage 2: Filled ${f.label} = ${f.value}`, "ok");
              }
            } catch (_e) {}
          }
          if (autoAdvance && rad.selected) {
            const nx = await clickAdvanceWithRetry([/^next$/i, /^continue$/i], modal || undefined);
            if (nx.clicked) addLog(`→ Clicked '${nx.text}' (Registration Status).`, "info");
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

          const missingFields = fillRes.missing_in_profile || [];
          const nonWebsiteMissing = missingFields.filter((m) => m.key !== "website");
          if (nonWebsiteMissing.length) {
            addLog(
              `⚠️ Missing genuine details required on this screen: ${nonWebsiteMissing.map((m) => m.label).join(", ")}. Add genuine value in HUD before continuing.`,
              "warn"
            );
            mode = "paused";
            notify();
            return { ok: true, missing_fields: missingFields };
          }

          // The website is NOT printed on the Udyam certificate. v3.2.29
          // (user rule): PDF blank ho to filler business-name slug ki
          // carrd website derive karta hai (stale yopmail.com cleared).
          // Tap Next as before; only if Meta bounces back to this same
          // screen do we pause and ask for a genuine https:// website —
          // derived website par bhi wahi anti-loop pause lagta hai.
          const derivedSlugHere =
            !profile.website && profile.business_name
              ? String(profile.business_name).toLowerCase().replace(/[^a-z0-9]+/g, "")
              : "";
          const blankWebsiteHere =
            ctx.screen_id === "bm_verify_contact" &&
            !profile.website &&
            (missingFields.some((m) => m.key === "website") || derivedSlugHere.length >= 3);
          if (blankWebsiteHere && contactBlankWebsiteNextAttempts >= 1) {
            mode = "paused";
            addLog("⚠️ Meta returned to the Phone & Website screen after Next — Meta requires a genuine HTTPS website here (the business-name derived website was not accepted). Enter your real https:// website manually here or in the dashboard, then resume Auto-Pilot.", "warn");
            notify();
            return { ok: true, missing_website: true, missing_fields: missingFields };
          }
          if (blankWebsiteHere) {
            addLog(derivedSlugHere.length >= 3
              ? `⚠️ No website on your Udyam PDF — derived https://${derivedSlugHere}.carrd.co from your business name (your rule; stale yopmail.com cleared). Tapping Next — if Meta requires a real website, Auto-Pilot will pause and tell you.`
              : "⚠️ No genuine website on your Udyam PDF (any stale yopmail.com was cleared). Tapping Next with the website blank — if Meta requires one, Auto-Pilot will pause and tell you.", "warn");
          }

          if (autoAdvance) {
            const nx = await clickAdvanceWithRetry([/^next$/i, /^continue$/i], modal || undefined);
            if (nx.clicked) {
              addLog(`→ Clicked '${nx.text}' (${ctx.title}).`, "info");
              if (blankWebsiteHere) contactBlankWebsiteNextAttempts += 1;
            } else addLog("Please click 'Next' in Meta to continue.", "info");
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
            const nx = await clickAdvanceWithRetry([/^next$/i, /^continue$/i], modal || undefined);
            if (nx.clicked) addLog(`→ Clicked '${nx.text}' (Select Your Business).`, "info");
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
            const nx = await clickAdvanceWithRetry([/^next$/i, /^continue$/i], modal || undefined);
            if (nx.clicked) addLog(`→ Clicked '${nx.text}' (Verification Method).`, "info");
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

          // 0) Pehle se koi document add hai to uska cut/remove (×) button
          //    dabakar hatao (user instruction) — phir fresh select as usual.
          //    Kuch add nahi hai to zones untouched: normal attach path jaise pehle tha.
          // Har baar cut (user instruction): pehle se uploaded kuch bhi ho —
          // naam same ho ya na ho — dono zones ke × dabakar hatayenge, phir
          // stored original fresh attach. Cut is modal-entry par EK baar hi
          // hoga (uploadCutPhaseDone) warna cut+attach loop ban jata; preview
          // tha par cut button na mila ho to agle tick retry hoga.
          let cutRes = { clicked: 0, zonesWithPreview: 0 };
          if (!uploadCutPhaseDone) {
            try {
              cutRes = ENGINE.removeExistingUploadPreviews(doc, modalScope, pdfPayload && pdfPayload.filename);
            } catch (_err) {}
            try {
              const shotResPre = ENGINE.removeScreenshotPreviews(doc, modalScope);
              if (shotResPre.clicked) cutRes.clicked += shotResPre.clicked;
            } catch (_err) {}
            if (cutRes.clicked > 0 || !cutRes.zonesWithPreview) uploadCutPhaseDone = true;
          }
          if (cutRes.clicked) {
            addLog(`✓ Stage 2: Pehle se added ${cutRes.clicked} document preview(s) cut/remove kar diye — ab fresh original PDF select hoga.`, "ok");
            await ENGINE.sleep(800);
          } else if (cutRes.zonesWithPreview) {
            addLog("Stage 2: Document pehle se added dikh raha hai lekin uska cut/remove (×) button nahi mila — preview par bane × icon ko ek baar khud dabayein, Auto-Pilot phir PDF attach karega.", "warn");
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

          // 2) (Pre-added documents / screenshots were already cut in step 0 —
          //    Meta resets the document-type dropdown after a cut, so the
          //    selections below run fresh on the now-empty zones.)

          // 3) Phone zone document type (same document, second area).
          const zone2Res = await ENGINE.selectZoneDocumentType(
            doc,
            /verify\s+phone\s+number/i,
            /verify\s+legal\s+business\s+name/i,
            /business\s+registration\s+or\s+licen[cs]e\s+document/i,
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

          // 4) Attach + VERIFY + RETRY: dono zones me SAME document —
          //    pehla (legal name) UDYAM Registration Certificate (MSME),
          //    dusra (phone) Business Registration or License Document.
          //    Slow net par Meta file der se accept karta hai / input.files
          //    saaf kar deta hai, isliye zone preview text se verify karke
          //    fail ho to dobara attach (bounded 2 passes).
          let attachRes = null;
          let zonesVerified = false;
          const expectedPdfName = (pdfPayload && pdfPayload.filename) || "";
          const zoneHasPdf = (zoneRoot) => {
            if (!zoneRoot || !expectedPdfName) return false;
            const zt = ENGINE.normalizeText(zoneRoot.innerText || zoneRoot.textContent || "").toLowerCase();
            if (zt.includes(expectedPdfName.toLowerCase())) return true;
            const stem = expectedPdfName.replace(/\.pdf$/i, "").toLowerCase().replace(/\s*\(\d+\)\s*$/g, "").trim();
            if (stem.length >= 12 && zt.includes(stem)) return true;
            const zInputs =
              typeof zoneRoot.querySelectorAll === "function" ? Array.from(zoneRoot.querySelectorAll('input[type="file"]')) : [];
            return zInputs.some((i) => i.files && i.files.length && /\.pdf$/i.test(i.files[0].name || ""));
          };
          for (let pass = 1; pass <= 2; pass++) {
            await ENGINE.sleep(400);
            attachRes = ENGINE.attachOriginalPdfToVisibleInput(doc, pdfPayload, modalScope);
            if (attachRes.attachedCount) {
              addLog(`✓ Stage 2: Attached original unmodified PDF (${attachRes.filename}) to ${attachRes.attachedCount} upload area(s).`, "ok");
            }
            await ENGINE.sleep(900);
            let z1 = null, z2 = null;
            try { z1 = ENGINE.findUploadZoneRoot(modalScope || doc.body, /verify\s+legal\s+business\s+name/i, /verify\s+phone\s+number/i); } catch (_e) {}
            try { z2 = ENGINE.findUploadZoneRoot(modalScope || doc.body, /verify\s+phone\s+number/i, /verify\s+legal\s+business\s+name/i); } catch (_e) {}
            const z1Ok = z1 ? zoneHasPdf(z1) : null;
            const z2Ok = z2 ? zoneHasPdf(z2) : null;
            zonesVerified = Boolean((z1 || z2) && z1Ok !== false && z2Ok !== false && (z1Ok || z2Ok));
            addLog(
              `Stage 2 verify (pass ${pass}): legal-name zone ${z1Ok ? "PDF dikha ✓" : z1Ok === false ? "PDF nahi dikha" : "zone nahi mila"}, phone zone ${z2Ok ? "PDF dikha ✓" : z2Ok === false ? "PDF nahi dikha" : "zone nahi mila"}.`,
              "info"
            );
            if (zonesVerified) break;
            if (pass === 1) addLog("Stage 2 verify: ek zone me PDF confirm nahi hua — dobara attach try kar rahe hain...", "warn");
          }
          if (attachRes && attachRes.alreadyAttachedCount) {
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
          if (!attachRes.attached && !zonesVerified) {
            addLog(attachRes.reason, "warn");
            notify();
            return { ok: true, attach_failed: true };
          }
          if (!attachRes.allPdfAttached && !zonesVerified) {
            addLog(`Partial attach: ${attachRes.reason}`, "warn");
            notify();
            return { ok: true, partial_attach: true };
          }

          if (zonesVerified && attachRes && !attachRes.allPdfAttached) {
            addLog("Stage 2 verify: dono zones me PDF confirm ho gaya (preview dikh raha hai) — Next dabayenge.", "ok");
          }

          // 6) Every area shows the original PDF — click Next only (never the
          //    "Upload" file-picker bar).
          if (autoAdvance) {
            const nxBtn = await clickAdvanceWithRetry([/^next$/i, /^continue$/i], modalScope);
            if (nxBtn.clicked) {
              addLog(`→ Clicked '${nxBtn.text}' after attaching the original PDF to all upload areas.`, "ok");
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
            const sendRes = await clickAdvanceWithRetry([/^send\s+text$/i], modal || undefined);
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
      const res = await clickMetaButtonDelayed(/^submit(\s+verification|\s+for\s+review)?$/i, {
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
      requestCreatePortfolio,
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
