/**
 * Pro-Level Floating Auto-Pilot HUD for https://business.facebook.com/* (v3.2.28).
 *
 * Modern Linear/Stripe-inspired floating Shadow DOM HUD:
 *  - Mounts on document.documentElement (never wiped by Meta React re-renders) with watchdog.
 *  - Clean, uncluttered interface driven by real-time Auto-Pilot state.
 *  - Enforces 2-Stage Flow: Stage 1 (Business Info) -> Stage 2 (Security Centre BM Verify).
 *  - Highlights & pauses cleanly for manual OTP/CAPTCHA, then auto-resumes.
 *  - Displays Pre-Submit Review Gate requiring explicit user approval before final Submit.
 */

(function () {
  "use strict";

  // Panel par version dikhao taaki screenshot se turant pata chale kaunsa
  // version install hai (purani reports me yahi sabse bada confusion tha).
  const EXT_VERSION = (() => {
    try {
      return (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || "";
    } catch (_e) {
      return "";
    }
  })();

  const ENGINE = (typeof globalThis !== "undefined" && globalThis.BmVerifyAutofillEngine) || null;
  const PILOT_MOD = (typeof globalThis !== "undefined" && globalThis.BmVerifyAutopilotEngine) || null;
  if (!ENGINE) return;

  const HOST_ID = ENGINE.ASSISTANT_HOST_ID || "bm-verify-autopilot-assistant-v3";
  if (globalThis.__bmVerifyAssistantLoaded && document.getElementById(HOST_ID)) {
    globalThis.__bmVerifyAssistantLoaded.expandAndRender();
    return;
  }

  let currentState = null;
  let activePortfolio = null; // Dashboard Scan & Select se chuna hua target portfolio {name,id}
  let panelExpanded = true;
  // Mini panel hide state: 🙈 Hide dabane par sirf chhota ⚡ dot dikhta hai;
  // wahi dot dabane par mini panel wapas. Choice pages par yaad rehti hai.
  let miniHidden = false;
  try { miniHidden = localStorage.getItem("bm_verify_mini_hidden_v1") === "1"; } catch (_e) {}
  const setMiniHidden = (v) => {
    miniHidden = Boolean(v);
    try {
      if (miniHidden) localStorage.setItem("bm_verify_mini_hidden_v1", "1");
      else localStorage.removeItem("bm_verify_mini_hidden_v1");
    } catch (_e) {}
  };
  let activeDrawer = ""; // "" | "edit" | "copy" | "tools"
  let manualStatusMsg = "";

  function sendBg(msg) {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(resp || { ok: false, error: "No response" });
        });
      } else {
        resolve({ ok: false, error: "Extension runtime unavailable" });
      }
    });
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function refreshState() {
    const res = await sendBg({ type: "GET_PROFILE_STATE" });
    if (res && res.ok && res.state) currentState = res.state;
    try {
      const pf = await sendBg({ type: "GET_PORTFOLIO_STATE" });
      if (pf && pf.ok) activePortfolio = pf.active || null;
    } catch (_e) {}
  }

  async function copyText(text, btnEl) {
    try {
      await navigator.clipboard.writeText(text);
      if (btnEl) {
        const orig = btnEl.textContent;
        btnEl.textContent = "✓";
        setTimeout(() => { btnEl.textContent = orig; }, 1100);
      }
    } catch (_e) {}
  }

  const pilot =
    PILOT_MOD && PILOT_MOD.createAutopilotController
      ? PILOT_MOD.createAutopilotController({
          document,
          sendBg,
          onUpdate: () => render(),
        })
      : null;

  const PANEL_POS_KEY = "bm_verify_panel_pos_v1";
  function loadPanelPos() {
    try {
      const raw = localStorage.getItem(PANEL_POS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed.left === "number" && typeof parsed.top === "number" ? parsed : null;
    } catch (_e) { return null; }
  }
  function savePanelPos(pos) {
    try { localStorage.setItem(PANEL_POS_KEY, JSON.stringify(pos)); } catch (_e) {}
  }
  function applyPanelPos(host, pos) {
    if (!host || !pos) return;
    const w = host.offsetWidth || 360;
    const h = host.offsetHeight || 120;
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const left = Math.min(Math.max(6, pos.left), Math.max(6, vw - w - 6));
    const top = Math.min(Math.max(6, pos.top), Math.max(6, vh - Math.min(h, vh) - 6));
    host.style.setProperty("right", "auto", "important");
    host.style.setProperty("left", `${left}px`, "important");
    host.style.setProperty("top", `${top}px`, "important");
  }
  // Drag the panel anywhere by its header/pill (like moving a tab/window).
  // Position persists across page reloads; double-click resets to top-right.
  // A drag suppresses the trailing click so buttons don't fire accidentally.
  function makePanelDraggable(host, handle) {
    if (!host || !handle || handle.__bmDragWired) return;
    handle.__bmDragWired = true;
    handle.addEventListener("pointerdown", (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      const startX = ev.clientX;
      const startY = ev.clientY;
      const rect = host.getBoundingClientRect();
      let moved = false;
      const onMove = (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 6) return;
        moved = true;
        handle.style.cursor = "grabbing";
        applyPanelPos(host, { left: rect.left + dx, top: rect.top + dy });
      };
      const onUp = () => {
        document.removeEventListener("pointermove", onMove, true);
        document.removeEventListener("pointerup", onUp, true);
        handle.style.cursor = "";
        if (moved) {
          const r2 = host.getBoundingClientRect();
          savePanelPos({ left: r2.left, top: r2.top });
          const suppress = (ce) => {
            ce.stopPropagation();
            ce.preventDefault();
            document.removeEventListener("click", suppress, true);
          };
          document.addEventListener("click", suppress, true);
          setTimeout(() => document.removeEventListener("click", suppress, true), 400);
        }
      };
      document.addEventListener("pointermove", onMove, true);
      document.addEventListener("pointerup", onUp, true);
    });
    handle.addEventListener("dblclick", () => {
      try { localStorage.removeItem(PANEL_POS_KEY); } catch (_e) {}
      host.style.setProperty("left", "auto", "important");
      host.style.setProperty("right", "16px", "important");
      host.style.setProperty("top", "72px", "important");
    });
  }

  function ensureHost() {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = HOST_ID;
      host.style.setProperty("all", "initial", "important");
      host.style.setProperty("position", "fixed", "important");
      host.style.setProperty("top", "72px", "important");
      host.style.setProperty("right", "16px", "important");
      host.style.setProperty("z-index", "2147483647", "important");
      host.style.setProperty("font-family", 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', "important");
      (document.documentElement || document.body).appendChild(host);
      host.__bmShadow = host.attachShadow({ mode: "open" });
    } else if (!host.__bmShadow) {
      host.__bmShadow = host.attachShadow({ mode: "open" });
    }
    applyPanelPos(host, loadPanelPos());
    if (!host.__bmResizeWired) {
      host.__bmResizeWired = true;
      window.addEventListener("resize", () => applyPanelPos(host, loadPanelPos()));
    }
    return host.__bmShadow;
  }

  function statusMeta(snap) {
    if (!snap.hasProfile) return { label: "Setup Required", dot: "#f59e0b", pillBg: "#fef3c7", pillFg: "#92400e" };
    if (snap.mode === "paused_for_manual") return { label: "Your Turn (OTP / CAPTCHA)", dot: "#f59e0b", pillBg: "#fef3c7", pillFg: "#92400e" };
    if (snap.mode === "awaiting_submit_approval") return { label: "Ready for Final Review", dot: "#3b82f6", pillBg: "#dbeafe", pillFg: "#1e40af" };
    if (snap.mode === "running_full" || snap.mode === "running_stage1" || snap.mode === "running_stage2" || snap.mode === "running_whatsapp") {
      return { label: "Auto-Pilot Active", dot: "#10b981", pulse: true, pillBg: "#d1fae5", pillFg: "#065f46" };
    }
    if (snap.mode === "completed_stage2") return { label: "Submitted to Meta", dot: "#10b981", pillBg: "#d1fae5", pillFg: "#065f46" };
    if (snap.mode === "paused") return { label: "Paused", dot: "#94a3b8", pillBg: "#f1f5f9", pillFg: "#334155" };
    return { label: "Ready to Automate", dot: "#10b981", pillBg: "#ecfdf5", pillFg: "#047857" };
  }

  // Only the top frame draws the HUD (prevents duplicate HUDs in Meta's hidden iframes).
  const IS_TOP_FRAME = (function () { try { return window.top === window; } catch (_e) { return false; } })();

  function render() {
    if (!IS_TOP_FRAME) return;
    if (!document.documentElement && !document.body) return;
    const shadow = ensureHost();
    const profile = ENGINE.flattenProfileForAutofill(currentState);
    const snap = pilot
      ? pilot.getSnapshot()
      : { mode: "idle", logs: [], countdownSec: 0, context: null, lastMissingFields: [], portfolioWarning: "", hasProfile: Boolean(profile.business_name), businessName: profile.business_name, regNo: profile.udyam_registration_number };
    const scope = ENGINE.getActiveFormScope(document);
    const pageText = (scope && (scope.innerText || scope.textContent)) || (document.body && document.body.innerText) || "";
    const liveCtx = ENGINE.detectMetaPageContext(pageText, window.location.href, document);
    const st = statusMeta(snap);
    const stage1Done = Boolean(currentState && currentState.workflow_progress && currentState.workflow_progress.stage1_business_info_saved);
    const isStage1 = liveCtx.stage === 1;
    const isStage2 = liveCtx.stage === 2;
    const stage1Url = ENGINE.STAGE1_BUSINESS_INFO_URL;
    const stage2Url = ENGINE.STAGE2_SECURITY_CENTER_URL;

    // Shared launcher for mini-panel + setup-state buttons: runs the mode
    // right here when already on its page, otherwise opens the right Meta
    // page (background preserves business_id + autostarts). Without a real
    // Udyam PDF it opens the dashboard instead of failing silently.
    const launchByMode = async (mode) => {
      manualStatusMsg = "";
      if (!profile.business_name || profile.is_demo) {
        manualStatusMsg = "📄 Pehle apna Udyam PDF upload karein — Pro Dashboard khul raha hai (bina PDF ke koi kaam nahi hoga).";
        panelExpanded = true;
        render();
        sendBg({ type: "OPEN_FULL_TAB" });
        return;
      }
      const hereRe = {
        running_full: /(business_info|whatsapp_accounts|security_center)/,
        running_stage1: /business_info/,
        running_whatsapp: /whatsapp_accounts/,
        running_stage2: /security_center/,
      }[mode];
      let wrongPortfolio = false;
      try {
        const curBid = new URL(location.href).searchParams.get("business_id") || "";
        wrongPortfolio = Boolean(activePortfolio && activePortfolio.id && curBid && curBid !== String(activePortfolio.id));
      } catch (_e) {}
      if (pilot && hereRe && hereRe.test(location.href) && !wrongPortfolio) {
        pilot.startPilot(mode);
      } else {
        const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode, openFreshPage: true });
        manualStatusMsg =
          r && r.ok ? "🚀 Auto-Pilot started — sahi page khul raha hai, process wahin se automatic chalega." : (r && r.error) || "Could not launch Auto-Pilot.";
        panelExpanded = true;
        render();
      }
    };
    const stopAllNow = (expand = true) => {
      if (pilot) pilot.stopPilot();
      sendBg({ type: "STOP_AUTOPILOT_ALL" });
      manualStatusMsg = "🛑 All Auto-Pilot process stopped. Alag‑alag kaam ke liye upar wale buttons kabhi bhi dabayein.";
      if (expand) panelExpanded = true;
      render();
    };
    // Mini panel / Tools se direct portfolio scan (is Facebook account ke saare BMs)
    const scanPortfoliosNow = async () => {
      manualStatusMsg = "🔍 Portfolios scan kar raha hoon — is Facebook account ke saare Business Portfolios dhundh raha hoon…";
      panelExpanded = true;
      render();
      try {
        const res = await ENGINE.scanBusinessPortfolios(document);
        const found = (res && res.candidates) || [];
        const cur = await sendBg({ type: "GET_PORTFOLIO_STATE" }).catch(() => null);
        const existing = (cur && cur.portfolios) || [];
        const setRes = await sendBg({ type: "SET_PORTFOLIOS", portfolios: [...found, ...existing] });
        if (!((cur && cur.active)) && res.current && res.current.id) {
          await sendBg({ type: "SET_ACTIVE_PORTFOLIO", portfolio: { name: res.current.name || "", id: String(res.current.id) } });
        }
        const total = (setRes && setRes.portfolios) || [...found, ...existing];
        const hintsNow = (res && res.nameHints) || [];
        manualStatusMsg = `🔍 Scan complete: is session se ${found.length} portfolio(s) mile (total saved: ${total.length}).${hintsNow.length ? ` Switcher me ${hintsNow.length} aur naam mile jinka BM ID nahi mila (${hintsNow.slice(0, 3).join(", ")}) — Dashboard → 🏢 Portfolios me hints se unke ID add karo.` : ""} Kaunsa use karna hai Dashboard → 🏢 Portfolios section me select karo — saare cards wahan dikhenge.${res.graphScan ? " 📡 Graph API se bhi saare BMs mile." : ""}${res.dangerPopup ? " ⚠️ Scan ke dauran Meta ka remove-dialog aa gaya tha — use band kar diya gaya, kuch bhi remove/delete NAHI hua." : ""}`;
      } catch (e) {
        manualStatusMsg = `Scan fail: ${String((e && e.message) || e)} — Meta tab reload karke dobara try karein.`;
      }
      await refreshState().catch(() => {});
      render();
    };

    // Panel Tools / dashboard se: PDF details se NAYA Business Portfolio banao
    const createPortfolioNow = async () => {
      panelExpanded = true;
      manualStatusMsg = "🏢 Naya Business Portfolio (PDF se) bana raha hoon — switcher me Create option dhundh raha hoon…";
      render();
      try {
        if (!pilot || typeof pilot.requestCreatePortfolio !== "function") {
          manualStatusMsg = "Pilot load nahi hua — Meta tab reload karke dobara try karein.";
        } else {
          const r = await pilot.requestCreatePortfolio();
          manualStatusMsg = (r && r.message) || "🏢 Create Portfolio flow chala — panel logs me details dekho.";
        }
      } catch (e) {
        manualStatusMsg = `Create Portfolio fail: ${String((e && e.message) || e)}`;
      }
      await refreshState().catch(() => {});
      render();
    };

    const tapPencilOnly = async () => {
      manualStatusMsg = "✏️ Business details wala pencil (Edit) tap kar raha hoon…";
      panelExpanded = true;
      render();
      const ok = await openBusinessEditAndWait(9000);
      await refreshState().catch(() => {});
      if (ok) {
        manualStatusMsg = "✏️ Pencil tap ho gaya — Business details editor khul gaya hai. Ab '📋 Fill Business Information' dabayein (Auto-Pilot chal raha ho to fill khud ho jayega).";
      } else {
        let diag = "";
        try {
          const d = ENGINE.diagnoseCurrentMetaPage(document);
          diag = ` (headings=${d.heading_candidates}, editButtons=${d.edit_like_buttons})`;
        } catch (_e) {}
        manualStatusMsg = `✏️ Pencil tap nahi hua${diag} — sahi pencil "Business details" section ke saamne wala Edit hai; ek baar khud tap karke dekhein, editor khulte hi Fill dabayein.`;
      }
      render();
    };

    const showActiveTabNow = async () => {
      manualStatusMsg = "📺 Extension wala tab saamne la raha hoon…";
      panelExpanded = true;
      render();
      const r = await sendBg({ type: "SHOW_ACTIVE_META_TAB" });
      manualStatusMsg =
        r && r.ok ? "📺 Yehi tab hai jahan extension work kar raha hai — panel yahin dikhega." : (r && r.error) || "Meta tab nahi mila.";
      render();
    };

    if (!panelExpanded && miniHidden) {
      shadow.innerHTML = `
        <style>
          .mini-dot {
            width: 52px; height: 52px; border-radius: 50%;
            border: 2px solid rgba(129,140,248,0.9); background: #0b1120; color: #fff;
            font-size: 22px; line-height: 1; cursor: pointer;
            box-shadow: 0 8px 24px rgba(15,23,42,0.45);
            display: flex; align-items: center; justify-content: center; touch-action: none;
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          }
          .mini-dot:active { background: #1e1b4b; }
        </style>
        <button class="mini-dot" id="hud-mini-dot" type="button" title="BM Verify Pilot wapas dikhao — tap = mini panel, drag = jagah badlo">⚡</button>
      `;
      const dotEl = shadow.getElementById("hud-mini-dot");
      if (dotEl) {
        dotEl.addEventListener("click", () => {
          setMiniHidden(false);
          render();
        });
        try { makePanelDraggable(shadow.host, dotEl); } catch (_e) {}
      }
      return;
    }

    if (!panelExpanded) {
      shadow.innerHTML = `
        <style>
          .launcher {
            display: inline-flex; align-items: center; gap: 8px;
            background: #0b1120; color: #f8fafc; border: 1.5px solid rgba(99,102,241,0.6);
            border-radius: 999px; padding: 9px 15px; cursor: grab; touch-action: none; user-select: none;
            font-size: 13.5px; font-weight: 700; box-shadow: 0 12px 30px rgba(15,23,42,0.35);
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          }
          .dot { width: 9px; height: 9px; border-radius: 50%; background: ${st.dot}; ${st.pulse ? "box-shadow:0 0 0 4px rgba(16,185,129,0.3);" : ""} }
          .mini-card { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
          .mini-chips { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; max-width: min(94vw, 360px); }
          .mini-chip {
            border-radius: 999px; border: 1px solid rgba(99,102,241,0.55);
            background: #0b1120; color: #f8fafc; font-size: 13px; font-weight: 700;
            padding: 10px 14px; min-height: 42px; line-height: 1.2; cursor: pointer; box-shadow: 0 6px 16px rgba(15,23,42,0.28);
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          }
          .mini-chip:hover { background: #1e1b4b; }
          .chip-master { background: linear-gradient(135deg, #7c3aed, #4f46e5); border-color: rgba(167,139,250,0.8); }
          .chip-master:hover { background: #6d28d9; }
          .mini-stop { border-color: rgba(220,38,38,0.75); background: #450a0a; }
          .mini-grip { opacity: .65; font-size: 13px; }
        </style>
        <div class="mini-card">
          <button class="launcher" id="hud-expand" type="button" title="Tap = panel kholo · Drag = panel kahin bhi le jao · Double-click = default jagah">
            <span class="dot"></span>
            <span>⚡ BM Verify Pilot · ${escHtml(st.label)}${EXT_VERSION ? ` · v${EXT_VERSION}` : ""}</span>
            <span class="mini-grip">⠿</span>
          </button>
          <div class="mini-chips">
            <button class="mini-chip chip-master hud-mini-task" data-mode="running_full" type="button" title="MASTER — Run All in Order (Business Info → WhatsApp → BM Verification)">🚀 MASTER</button>
            <button class="mini-chip hud-mini-task" data-mode="running_stage1" type="button" title="Fill Business Information">📋 Fill Info</button>
            <button class="mini-chip" id="hud-pencil-mini" type="button" title="Business details wala pencil (Edit) tap karo">✏️ Pencil</button>
            <button class="mini-chip" id="hud-pf-mini" type="button" title="Saare Business Portfolios (BMs) scan karo aur select karo">🏢 Portfolios</button>
            <button class="mini-chip hud-mini-task" data-mode="running_whatsapp" type="button" title="Create WhatsApp Account">💬 WhatsApp</button>
            <button class="mini-chip hud-mini-task" data-mode="running_stage2" type="button" title="Start Business Verification">🛡️ BM Verify</button>
            <button class="mini-chip hud-show-tab" type="button" title="Show Active Tab — extension wala tab saamne lao">📺 Tab</button>
            <button class="mini-chip" id="hud-mini-hide" type="button" title="Mini panel chhupao — chhota ⚡ button dabakar wapas aayega">🙈 Hide</button>
            <button class="mini-chip mini-stop" id="hud-mini-stop" type="button" title="Stop All Process">🛑 Stop</button>
          </div>
        </div>
      `;
      shadow.getElementById("hud-expand").addEventListener("click", () => {
        panelExpanded = true;
        render();
      });
      try { makePanelDraggable(shadow.host, shadow.getElementById("hud-expand")); } catch (_e) {}
      shadow.querySelectorAll(".hud-mini-task").forEach((b) => {
        b.addEventListener("click", (ev) => {
          ev.stopPropagation();
          launchByMode(b.getAttribute("data-mode"));
        });
      });
      const miniPencil = shadow.getElementById("hud-pencil-mini");
      if (miniPencil) {
        miniPencil.addEventListener("click", (ev) => {
          ev.stopPropagation();
          tapPencilOnly();
        });
      }
      const miniPf = shadow.getElementById("hud-pf-mini");
      if (miniPf) {
        miniPf.addEventListener("click", (ev) => {
          ev.stopPropagation();
          scanPortfoliosNow();
        });
      }
      const miniHide = shadow.getElementById("hud-mini-hide");
      if (miniHide) {
        miniHide.addEventListener("click", (ev) => {
          ev.stopPropagation();
          setMiniHidden(true);
          render();
        });
      }
      const miniStop = shadow.getElementById("hud-mini-stop");
      if (miniStop) {
        miniStop.addEventListener("click", (ev) => {
          ev.stopPropagation();
          stopAllNow(false);
        });
      }
      shadow.querySelectorAll(".hud-show-tab").forEach((b) => {
        b.addEventListener("click", (ev) => {
          ev.stopPropagation();
          showActiveTabNow();
        });
      });
      return;
    }

    // Selected target portfolio (Dashboard Scan & Select) indicator
    let targetPortfolioHtml = "";
    try {
      if (activePortfolio && activePortfolio.id) {
        const curBid = new URL(location.href).searchParams.get("business_id") || "";
        const rawTName = String(activePortfolio.name || "");
        const tName = escHtml(
          /delete|portfolio\s+info/i.test(rawTName) || rawTName.length > 60
            ? `BM ID ${activePortfolio.id}`
            : rawTName || String(activePortfolio.id)
        );
        targetPortfolioHtml =
          curBid && curBid !== String(activePortfolio.id)
            ? `<div class="target-pf-warn">⚠️ Target portfolio: <strong>${tName}</strong> — ye page dusre portfolio ka hai. Fill/Verify dabane par sahi portfolio ka page khulega.</div>`
            : `<div class="target-pf-ok">🎯 Target portfolio: <strong>${tName}</strong> ✓ isi par kaam hoga</div>`;
      }
    } catch (_e) {}

    // Contextual primary action area
    let heroActionHtml = "";
    if (!snap.hasProfile) {
      heroActionHtml = `
        <div class="callout callout-warn">
          <strong>Upload your Udyam PDF first</strong>
          <p>Open the Pro Dashboard to drop your official MSME/Udyam certificate PDF (100% local).</p>
        </div>
        <button class="btn btn-indigo" id="hud-open-dash" type="button">🚀 Open Pro Dashboard &amp; Upload PDF</button>
        <div class="grid-2">
          <button class="btn btn-master hud-task-btn" data-mode="running_full" type="button">🚀 MASTER — Run All</button>
          <button class="btn btn-red hud-stop-btn" type="button">🛑 Stop All Process</button>
          <button class="btn btn-indigo-soft hud-task-btn" data-mode="running_stage1" type="button">📋 Fill Business Information</button>
          <button class="btn btn-indigo-soft hud-task-btn" data-mode="running_whatsapp" type="button">💬 Create WhatsApp Account</button>
          <button class="btn btn-green hud-task-btn" data-mode="running_stage2" type="button">🛡️ Start Business Verification</button>
        </div>
      `;
    } else if (profile.is_demo) {
      heroActionHtml = `
        <div class="callout callout-err">
          <strong>Demo data active — blocked for Meta safety.</strong>
          <p>Upload your real Udyam PDF in the dashboard before running Auto-Pilot.</p>
        </div>
        <button class="btn btn-indigo" id="hud-open-dash" type="button">Open Dashboard &amp; Upload Real PDF</button>
        <div class="grid-2">
          <button class="btn btn-master hud-task-btn" data-mode="running_full" type="button">🚀 MASTER — Run All</button>
          <button class="btn btn-red hud-stop-btn" type="button">🛑 Stop All Process</button>
          <button class="btn btn-indigo-soft hud-task-btn" data-mode="running_stage1" type="button">📋 Fill Business Information</button>
          <button class="btn btn-indigo-soft hud-task-btn" data-mode="running_whatsapp" type="button">💬 Create WhatsApp Account</button>
          <button class="btn btn-green hud-task-btn" data-mode="running_stage2" type="button">🛡️ Start Business Verification</button>
        </div>
      `;
    } else if (snap.mode === "paused_for_manual" || liveCtx.must_stop_manual) {
      heroActionHtml = `
        <div class="callout callout-otp">
          <div class="callout-title">🔐 Your Turn: ${escHtml(liveCtx.manual_kind === "captcha" ? "Solve CAPTCHA" : "Enter SMS Confirmation Code")}</div>
          <p>${escHtml(liveCtx.guide)}</p>
          <div class="otp-note">Auto-Pilot will automatically resume the moment you finish this step in Meta.</div>
        </div>
        <button class="btn btn-red hud-stop-btn" type="button">🛑 Stop All Process</button>
      `;
    } else if (snap.mode === "awaiting_submit_approval" || liveCtx.must_confirm_manual_submit) {
      heroActionHtml = `
        <div class="callout callout-review">
          <div class="callout-title">🛑 Final Review Before Meta Submit</div>
          <p>Verify every value in Meta matches your original Udyam PDF before submitting:</p>
          <ul class="review-list">
            <li><strong>Business:</strong> ${escHtml(profile.business_name)}</li>
            <li><strong>Udyam No.:</strong> ${escHtml(profile.udyam_registration_number)}</li>
            <li><strong>Location:</strong> ${escHtml([profile.city_district, profile.state, profile.pin_code].filter(Boolean).join(", "))}</li>
            <li><strong>Phone:</strong> ${escHtml(profile.phone_intl)}</li>
            <li><strong>Original PDF:</strong> ${escHtml(profile.original_pdf_filename || "Not attached")}</li>
          </ul>
          <p class="fine-print">Submission and successful verification are separate outcomes confirmed only by Meta.</p>
        </div>
        <button class="btn btn-green" id="hud-approve-submit" type="button">✅ I Reviewed Everything — Click Submit in Meta</button>
      `;
    } else if (snap.countdownSec > 0) {
      heroActionHtml = `
        <div class="callout callout-ok">
          <strong>${escHtml(snap.logs[0]?.text || "Opening next stage...")}</strong>
        </div>
        <button class="btn btn-ghost" id="hud-cancel-cd" type="button">⏸ Pause Auto-Navigation</button>
        <button class="btn btn-red hud-stop-btn" type="button">🛑 Stop All Process</button>
      `;
    } else if (
      snap.mode === "running_full" ||
      snap.mode === "running_stage1" ||
      snap.mode === "running_stage2" ||
      snap.mode === "running_whatsapp"
    ) {
      heroActionHtml = `
        <div class="run-banner">
          <span class="pulse-dot"></span>
          <span><strong>Auto-Pilot Running</strong> · ${escHtml(liveCtx.title)}</span>
        </div>
        <div class="grid-2">
          <button class="btn btn-amber" id="hud-pause" type="button">⏸ Pause Auto-Pilot</button>
          <button class="btn btn-red hud-stop-btn" type="button">🛑 Stop All Process</button>
        </div>
        <button class="btn btn-slate" id="hud-step-now" type="button">⏭ Run This Step Now</button>
      `;
    } else if (snap.mode === "completed_stage1") {
      heroActionHtml = `
        <div class="callout callout-ok">
          <strong>✓ Stage 1 (Business Info) Saved!</strong>
          <p>Ready to proceed to Stage 2: BM Verify in Security Centre using the exact same Udyam PDF details.</p>
        </div>
        <button class="btn btn-green" id="hud-start-stage2" type="button">🛡️ Start Business Verification</button>
        <button class="btn btn-indigo-soft" id="hud-start-whatsapp" type="button">💬 Create WhatsApp Account First (Stage 1.5)</button>
      `;
    } else if (snap.mode === "completed_stage2") {
      heroActionHtml = `
        <div class="callout callout-ok">
          <strong>✓ Submitted to Meta — Awaiting Official Meta Confirmation</strong>
          <p>Meta will review your submission and notify you in Security Centre. Do not edit verified details until Meta confirms.</p>
        </div>
        <button class="btn btn-slate" id="hud-audit-btn" type="button">🔍 Check Status on Screen</button>
      `;
    } else {
      heroActionHtml = `
        ${
          snap.portfolioWarning
            ? `<div class="callout callout-err"><strong>Portfolio Check:</strong> ${escHtml(snap.portfolioWarning)}</div>`
            : ""
        }
        <button class="btn btn-master" id="hud-master-run" type="button">🚀 MASTER — Run All in Order<br />1 · Business Info → 2 · WhatsApp → 3 · BM Verification</button>
        <button class="btn btn-indigo" id="hud-fill-business-info" type="button">📋 Fill Business Information</button>
        <button class="btn btn-indigo-soft" id="hud-start-whatsapp" type="button">💬 Create WhatsApp Account</button>
        <button class="btn btn-green" id="hud-start-bm-verify" type="button">🛡️ Start Business Verification</button>
        <button class="btn btn-red hud-stop-btn" type="button">🛑 Stop All Process</button>
        <button class="btn btn-indigo-soft" id="hud-step-now" type="button">⏭ Run Current Meta Screen Only</button>
      `;
    }

    // Optional clean drawers
    let drawerHtml = "";
    if (activeDrawer === "edit") {
      drawerHtml = `
        <div class="drawer">
          <div class="drawer-title">Quick Edit Genuine Details (Auto-Saved Locally)</div>
          <div class="fld"><label>Business Name (Udyam)</label><input id="ed-business_name" value="${escHtml(profile.business_name)}" /></div>
          <div class="fld"><label>Udyam Reg. Number</label><input id="ed-udyam_registration_number" value="${escHtml(profile.udyam_registration_number)}" /></div>
          <div class="fld"><label>HTTPS Business Website (Genuine)</label><input id="ed-website" value="${escHtml(profile.website)}" placeholder="https://your-real-business.in" /></div>
          <div class="fld"><label>Business Phone (+91)</label><input id="ed-mobile_number" value="${escHtml(profile.mobile_number)}" /></div>
          <div class="fld"><label>Street Address</label><input id="ed-address_line" value="${escHtml(profile.address_line || profile.business_address)}" /></div>
          <div class="grid-3">
            <div class="fld"><label>City</label><input id="ed-city_district" value="${escHtml(profile.city_district)}" /></div>
            <div class="fld"><label>State</label><input id="ed-state" value="${escHtml(profile.state)}" /></div>
            <div class="fld"><label>PIN</label><input id="ed-pin_code" value="${escHtml(profile.pin_code)}" /></div>
          </div>
          <button class="btn btn-indigo sm" id="ed-save" type="button">Save &amp; Close</button>
        </div>
      `;
    } else if (activeDrawer === "copy") {
      const items = [
        ["Business Name", profile.business_name],
        ["Udyam No.", profile.udyam_registration_number],
        ["Street Address", profile.address_line || profile.business_address],
        ["City", profile.city_district],
        ["State", profile.state],
        ["PIN Code", profile.pin_code],
        ["Phone (+91)", profile.phone_intl],
        ["Website", profile.website],
        ["Email", profile.official_email],
      ].filter(([, v]) => Boolean(v));
      drawerHtml = `
        <div class="drawer">
          <div class="drawer-title">1-Click Copy Genuine Udyam Details</div>
          ${items
            .map(
              ([lbl, val], i) => `
            <div class="copy-row">
              <div><div class="copy-k">${escHtml(lbl)}</div><div class="copy-v">${escHtml(val)}</div></div>
              <button class="mini-btn" data-ci="${i}" type="button">Copy</button>
            </div>`
            )
            .join("")}
        </div>
      `;
      shadow.__copyItems = items;
    } else if (activeDrawer === "tools") {
      drawerHtml = `
        <div class="drawer">
          <div class="drawer-title">🧰 Tools</div>
          <div class="tool-group-title">Run — sab kaam order mein ya alag‑alag</div>
          <button class="btn btn-master sm hud-task-btn" data-mode="running_full" type="button">🚀 MASTER — Run All in Order</button>
          <div class="grid-2">
            <button class="btn btn-indigo-soft sm hud-task-btn" data-mode="running_stage1" type="button">📋 Fill Business Information</button>
            <button class="btn btn-indigo-soft sm hud-task-btn" data-mode="running_whatsapp" type="button">💬 Create WhatsApp Account</button>
            <button class="btn btn-green sm hud-task-btn" data-mode="running_stage2" type="button">🛡️ Start Business Verification</button>
            <button class="btn btn-red sm hud-stop-btn" type="button">🛑 Stop All Process</button>
          </div>
          <div class="tool-group-title">Is page par actions</div>
          <div class="grid-2">
            <button class="btn btn-slate sm" id="tl-edit-biz-now" type="button">🏢 Edit Business Info Now</button>
            <button class="btn btn-slate sm" id="tl-pencil-tap" type="button">✏️ Tap Business Details Pencil</button>
            <button class="btn btn-slate sm" id="tl-scan-pf" type="button">🔍 Scan Portfolios (BMs)</button>
            <button class="btn btn-slate sm" id="tl-create-pf" type="button">➕ Create Portfolio from PDF</button>
            <button class="btn btn-slate sm" id="tl-fill-once" type="button">⚡ Fill Visible Inputs</button>
            <button class="btn btn-slate sm" id="tl-guide-choices" type="button">✅ Select Safe Options</button>
            <button class="btn btn-slate sm" id="tl-attach-pdf" type="button">📎 Attach PDF Now</button>
          </div>
          <div class="tool-group-title">Pages par jayein</div>
          <div class="grid-2">
            <button class="btn btn-slate sm" id="tl-stage1" type="button">📋 Business Info Page</button>
            <button class="btn btn-slate sm" id="tl-stage15" type="button">💬 WhatsApp Accounts Page</button>
            <button class="btn btn-slate sm" id="tl-stage2" type="button">🛡️ Business Verification Page</button>
            <button class="btn btn-slate sm hud-show-tab" id="tl-show-tab" type="button">📺 Show Active Tab</button>
          </div>
          <div class="tool-group-title">Check / Diagnose</div>
          <div class="grid-2">
            <button class="btn btn-slate sm" id="tl-diagnose" type="button">🔍 Why didn't it edit?</button>
            <button class="btn btn-slate sm" id="tl-audit" type="button">📋 Audit Screen vs PDF</button>
          </div>
          <div class="fine-print">💡 Panel ko header (⠿) pakad kar kahin bhi ghaseet sakte hain — jagah yaad rahegi. Header par double‑click = wapas default (upar‑right).</div>
        </div>
      `;
    }

    const isRunningNow = ["running_full", "running_stage1", "running_stage2", "running_whatsapp"].includes(snap.mode);
    const quickActionsHtml =
      isRunningNow || snap.mode === "awaiting_submit_approval"
        ? ""
        : `
          <div class="qa-box">
            <div class="qa-title">Quick Actions — sab kaam, order ya alag‑alag</div>
            <button class="btn btn-master hud-task-btn" data-mode="running_full" type="button">🚀 MASTER — Run All in Order (Info → WhatsApp → Verify)</button>
            <div class="grid-2">
              <button class="btn btn-indigo-soft hud-task-btn" data-mode="running_stage1" type="button">📋 Fill Business Information</button>
              <button class="btn btn-indigo-soft hud-task-btn" data-mode="running_whatsapp" type="button">💬 Create WhatsApp Account</button>
              <button class="btn btn-green hud-task-btn" data-mode="running_stage2" type="button">🛡️ Start Business Verification</button>
              <button class="btn btn-red hud-stop-btn" type="button">🛑 Stop All Process</button>
            </div>
            <button class="btn btn-ghost hud-show-tab" type="button">📺 Show Active Tab — extension wala tab saamne lao</button>
          </div>`;

    const recentLogs = (snap.logs || []).slice(0, 4);
    const logsHtml = recentLogs.length
      ? `<div class="log-box">${recentLogs
          .map((l) => `<div class="log-line ${l.level}"><span class="log-t">${escHtml(l.ts)}</span> ${escHtml(l.text)}</div>`)
          .join("")}</div>`
      : `<div class="log-hint">Current screen: <strong>${escHtml(liveCtx.title)}</strong></div>`;

    shadow.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .hud {
          width: 368px; max-height: 84vh; overflow-y: auto;
          background: #ffffff; color: #0f172a;
          border: 1px solid #cbd5e1; border-radius: 14px;
          box-shadow: 0 20px 50px rgba(15, 23, 42, 0.26), 0 2px 8px rgba(15, 23, 42, 0.08);
          font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12.5px; line-height: 1.4;
        }
        .hdr {
          background: linear-gradient(135deg, #0b1120 0%, #1e1b4b 100%);
          color: #f8fafc; padding: 11px 13px;
          display: flex; align-items: center; justify-content: space-between;
          border-radius: 13px 13px 0 0;
        }
        .brand { display: flex; align-items: center; gap: 8px; }
        .brand-ico {
          width: 26px; height: 26px; border-radius: 7px;
          background: linear-gradient(135deg, #4f46e5, #10b981);
          display: inline-flex; align-items: center; justify-content: center;
          font-weight: 800; font-size: 13px; color: #fff;
        }
        .brand-name { font-weight: 700; font-size: 13.5px; letter-spacing: -0.01em; }
        .brand-sub { font-size: 10.5px; color: #94a3b8; }
        .hdr-actions { display: flex; gap: 5px; }
        .h-btn {
          background: rgba(255,255,255,0.1); color: #e2e8f0; border: 1px solid rgba(255,255,255,0.16);
          border-radius: 6px; padding: 3px 7px; cursor: pointer; font-size: 11px; font-weight: 600;
        }
        .h-btn:hover { background: rgba(255,255,255,0.2); color: #fff; }
        .body { padding: 12px; display: flex; flex-direction: column; gap: 9px; }
        .top-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
        .status-pill {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700;
          background: ${st.pillBg}; color: ${st.pillFg};
        }
        .dot { width: 8px; height: 8px; border-radius: 50%; background: ${st.dot}; flex-shrink: 0; }
        .pulse-dot {
          width: 9px; height: 9px; border-radius: 50%; background: #10b981;
          box-shadow: 0 0 0 4px rgba(16,185,129,0.28); flex-shrink: 0;
        }
        .biz-card {
          background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 8px 10px;
        }
        .biz-name { font-weight: 700; font-size: 13.5px; color: #0f172a; }
        .target-pf-ok { margin-top: 6px; font-size: 11.5px; color: #166534; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 5px 8px; }
        .target-pf-warn { margin-top: 6px; font-size: 11.5px; color: #92400e; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 5px 8px; }
        .biz-meta { font-size: 11.3px; color: #475569; margin-top: 2px; }
        .pipeline { display: flex; align-items: center; gap: 5px; }
        .p-step {
          flex: 1; text-align: center; padding: 5px 6px; border-radius: 8px;
          font-size: 11px; font-weight: 700; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569;
        }
        .p-step.active { background: #eef2ff; border-color: #6366f1; color: #3730a3; }
        .p-step.done { background: #ecfdf5; border-color: #10b981; color: #047857; }
        .p-arrow { color: #94a3b8; font-weight: 800; font-size: 11px; }
        .btn {
          width: 100%; border-radius: 9px; border: 1px solid transparent;
          padding: 9px 11px; font-weight: 700; font-size: 12.5px; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        }
        .btn-green { background: linear-gradient(135deg, #059669, #10b981); color: #fff; box-shadow: 0 4px 12px rgba(16,185,129,0.22); }
        .btn-green:hover { background: linear-gradient(135deg, #047857, #059669); }
        .btn-indigo { background: linear-gradient(135deg, #4f46e5, #6366f1); color: #fff; }
        .btn-indigo-soft { background: #eef2ff; color: #3730a3; border-color: #c7d2fe; }
        .btn-indigo-soft:hover { background: #e0e7ff; }
        .btn-amber { background: #d97706; color: #fff; }
        .btn-red { background: linear-gradient(135deg, #dc2626, #ef4444); color: #fff; box-shadow: 0 4px 12px rgba(220,38,38,0.22); }
        .btn-red:hover { background: #b91c1c; }
        .btn-master { background: linear-gradient(135deg, #7c3aed, #4f46e5); color: #fff; box-shadow: 0 4px 14px rgba(124,58,237,0.32); font-size: 13px; padding: 11px; line-height: 1.35; }
        .btn-master:hover { background: #6d28d9; }
        .hdr { cursor: grab; touch-action: none; user-select: none; }
        .hdr-grip { color: #94a3b8; font-size: 15px; line-height: 1; cursor: grab; padding-right: 2px; }
        .qa-box { border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px; background: #f8fafc; display: flex; flex-direction: column; gap: 6px; }
        .qa-title { font-size: 10.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #64748b; }
        .tool-group-title { font-size: 10.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #64748b; margin-top: 4px; }
        .btn-slate { background: #f1f5f9; color: #1e293b; border-color: #cbd5e1; }
        .btn-slate:hover { background: #e2e8f0; }
        .btn-ghost { background: #fff; color: #334155; border-color: #cbd5e1; }
        .btn.sm { padding: 7px 8px; font-size: 11.5px; }
        .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
        .grid-3 { display: grid; grid-template-columns: 1fr 1fr 78px; gap: 5px; }
        .run-banner {
          background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46;
          padding: 8px 10px; border-radius: 9px; display: flex; align-items: center; gap: 8px; font-size: 12px;
        }
        .callout { border-radius: 10px; padding: 9px 10px; font-size: 12px; }
        .callout p { margin: 4px 0 0; font-size: 11.8px; }
        .callout-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
        .callout-err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
        .callout-ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
        .callout-otp { background: #fffbeb; border: 2px solid #f59e0b; color: #78350f; }
        .callout-title { font-weight: 800; font-size: 12.6px; }
        .otp-note { margin-top: 6px; font-size: 11.3px; font-weight: 600; color: #92400e; }
        .callout-review { background: #eff6ff; border: 1.5px solid #60a5fa; color: #1e3a8a; }
        .review-list { margin: 6px 0 4px; padding-left: 16px; font-size: 11.6px; }
        .fine-print { font-size: 10.8px; color: #475569; }
        .log-box {
          background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 9px; padding: 7px 9px;
          max-height: 105px; overflow-y: auto; display: flex; flex-direction: column; gap: 3px;
        }
        .log-line { font-size: 11.2px; color: #334155; }
        .log-line.ok { color: #065f46; }
        .log-line.warn { color: #92400e; }
        .log-line.err { color: #991b1b; }
        .log-t { font-family: ui-monospace, monospace; font-size: 10px; color: #94a3b8; margin-right: 4px; }
        .log-hint { font-size: 11.3px; color: #64748b; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 8px; }
        .quick-bar { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
        .q-btn {
          background: #fff; border: 1px solid #cbd5e1; color: #334155; border-radius: 7px;
          padding: 6px 4px; font-size: 11px; font-weight: 600; cursor: pointer;
        }
        .q-btn:hover, .q-btn.on { background: #eef2ff; border-color: #6366f1; color: #3730a3; }
        .drawer {
          background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 9px;
          display: flex; flex-direction: column; gap: 6px;
        }
        .drawer-title { font-weight: 700; font-size: 11.8px; color: #0f172a; }
        .fld label { display: block; font-size: 10.5px; font-weight: 600; color: #475569; margin-bottom: 2px; }
        .fld input {
          width: 100%; padding: 5px 7px; border: 1px solid #cbd5e1; border-radius: 6px;
          font-size: 11.8px; color: #0f172a; background: #fff;
        }
        .copy-row {
          display: flex; align-items: center; justify-content: space-between; gap: 6px;
          background: #fff; border: 1px solid #e2e8f0; border-radius: 7px; padding: 5px 7px;
        }
        .copy-k { font-size: 10.2px; color: #64748b; font-weight: 600; }
        .copy-v { font-size: 11.4px; color: #0f172a; word-break: break-word; }
        .mini-btn {
          background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe;
          border-radius: 5px; padding: 3px 7px; font-size: 11px; font-weight: 700; cursor: pointer;
        }
        .manual-msg { font-size: 11.5px; background: #eff6ff; color: #1e40af; border: 1px solid #bfdbfe; border-radius: 7px; padding: 6px 8px; }
        .foot { font-size: 10.2px; color: #64748b; text-align: center; padding-top: 2px; }
      </style>

      <div class="hud">
        <div class="hdr" title="Drag karke panel kahin bhi le jayein · Double-click = default jagah reset">
          <div class="brand">
            <span class="hdr-grip">⠿</span>
            <span class="brand-ico">⚡</span>
            <div>
              <div class="brand-name">BM Verify Auto-Pilot</div>
              <div class="brand-sub">Udyam PDF → Business Info → BM Verify${EXT_VERSION ? ` · v${EXT_VERSION}` : ""}</div>
            </div>
          </div>
          <div class="hdr-actions">
            <button class="h-btn" id="hud-scan" type="button" title="Re-scan screen">↻</button>
            <button class="h-btn" id="hud-min" type="button" title="Minimize">—</button>
          </div>
        </div>

        <div class="body">
          <div class="top-row">
            <span class="status-pill"><span class="dot"></span>${escHtml(st.label)}</span>
            <span style="font-size:11px;color:#64748b">${isStage2 ? "Security Centre" : "Business Suite"}</span>
          </div>

          <div class="pipeline">
            <div class="p-step ${isStage1 ? "active" : stage1Done ? "done" : ""}">${stage1Done ? "✓ 1 · Business Info" : "1 · Business Info"}</div>
            <span class="p-arrow">→</span>
            <div class="p-step ${isStage2 ? "active" : ""}">2 · BM Verify</div>
          </div>

          ${
            snap.hasProfile
              ? `<div class="biz-card">
                  <div class="biz-name">${escHtml(snap.businessName || "(Name missing)")}</div>
                  <div class="biz-meta">${escHtml(snap.regNo || "No Reg. No.")} · ${escHtml([profile.city_district, profile.state].filter(Boolean).join(", ") || "Address missing")}</div>
                  ${targetPortfolioHtml}
                </div>`
              : ""
          }

          ${heroActionHtml}
          ${quickActionsHtml}
          ${manualStatusMsg ? `<div class="manual-msg">${escHtml(manualStatusMsg)}</div>` : ""}
          ${logsHtml}

          <div class="quick-bar">
            <button class="q-btn ${activeDrawer === "edit" ? "on" : ""}" id="q-edit" type="button">✏️ Edit</button>
            <button class="q-btn ${activeDrawer === "copy" ? "on" : ""}" id="q-copy" type="button">📋 Copy</button>
            <button class="q-btn" id="q-pdf" type="button" title="Original Udyam PDF Preview — Dashboard me khulta hai (Meta par attach karne ke liye Tools → Attach PDF Now)">👁 PDF</button>
            <button class="q-btn ${activeDrawer === "tools" ? "on" : ""}" id="q-tools" type="button">⚙ Tools</button>
          </div>

          ${drawerHtml}

          <div class="foot">Visible Auto-Pilot · Never bypasses OTP/CAPTCHA · Manual approval before Submit</div>
        </div>
      </div>
    `;

    try { makePanelDraggable(shadow.host, shadow.querySelector(".hdr")); } catch (_e) {}

    // Wire header controls
    shadow.getElementById("hud-min").addEventListener("click", () => {
      panelExpanded = false;
      render();
    });
    shadow.getElementById("hud-scan").addEventListener("click", async () => {
      manualStatusMsg = "Re-scanning Meta screen…";
      await refreshState();
      render();
    });

    // Wire hero action buttons
    const openDashBtn = shadow.getElementById("hud-open-dash");
    if (openDashBtn) openDashBtn.addEventListener("click", () => sendBg({ type: "OPEN_FULL_TAB" }));

    const startS2Btn = shadow.getElementById("hud-start-stage2");
    if (startS2Btn) {
      startS2Btn.addEventListener("click", () => launchByMode("running_stage2"));
    }

    const startWaBtn = shadow.getElementById("hud-start-whatsapp");
    if (startWaBtn) {
      startWaBtn.addEventListener("click", async () => {
        manualStatusMsg = "";
        if (/whatsapp_accounts/.test(location.href) && pilot) {
          pilot.startPilot("running_whatsapp");
        } else {
          // Opens WhatsApp accounts in this portfolio (business_id preserved)
          // and Auto-Pilot starts there automatically via pending autostart.
          const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_whatsapp", openFreshPage: true });
          manualStatusMsg =
            r && r.ok
              ? "💬 Opening WhatsApp accounts — creation starts automatically there."
              : (r && r.error) || "Could not open WhatsApp accounts.";
          render();
        }
      });
    }

    const masterBtn = shadow.getElementById("hud-master-run");
    if (masterBtn) {
      masterBtn.addEventListener("click", async () => {
        manualStatusMsg = "";
        // MASTER: every process one-by-one in order — ① Business Info
        // ② WhatsApp Account ③ BM Verification. Run it right here when we are
        // already on one of those pages; otherwise open Business Info fresh
        // (the pilot then carries running_full across each page navigation).
        if (pilot && /(business_info|whatsapp_accounts|security_center)/.test(location.href)) {
          pilot.startPilot("running_full");
        } else {
          const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_full", openFreshPage: true });
          manualStatusMsg =
            r && r.ok
              ? "🚀 MASTER started — Business Info → WhatsApp → BM Verification, one by one automatically."
              : (r && r.error) || "Could not start MASTER Auto-Pilot.";
          render();
        }
      });
    }

    const fillBizBtn = shadow.getElementById("hud-fill-business-info");
    if (fillBizBtn) {
      fillBizBtn.addEventListener("click", async () => {
        manualStatusMsg = "";
        if (/business_info/.test(location.href) && pilot) {
          pilot.startPilot("running_stage1");
        } else {
          const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_stage1", openFreshPage: true });
          manualStatusMsg =
            r && r.ok ? "📋 Opening Business Information — filling starts automatically there." : (r && r.error) || "Could not open Business Information.";
          render();
        }
      });
    }

    const startBmBtn = shadow.getElementById("hud-start-bm-verify");
    if (startBmBtn) {
      startBmBtn.addEventListener("click", async () => {
        manualStatusMsg = "";
        if (/security_center/.test(location.href) && pilot) {
          pilot.startPilot("running_stage2");
        } else {
          const r = await sendBg({ type: "LAUNCH_AUTOPILOT_FLOW", mode: "running_stage2", openFreshPage: true });
          manualStatusMsg =
            r && r.ok
              ? "🛡️ Opening Security Centre — verification starts automatically there (Start verification / Continue / primary blue button)."
              : (r && r.error) || "Could not open Security Centre.";
          render();
        }
      });
    }

    shadow.querySelectorAll(".hud-stop-btn").forEach((b) => {
      b.addEventListener("click", () => stopAllNow(true));
    });

    shadow.querySelectorAll(".hud-task-btn").forEach((b) => {
      b.addEventListener("click", () => launchByMode(b.getAttribute("data-mode")));
    });

    shadow.querySelectorAll(".hud-show-tab").forEach((b) => {
      b.addEventListener("click", () => showActiveTabNow());
    });

    const stepNowBtn = shadow.getElementById("hud-step-now");
    if (stepNowBtn) {
      stepNowBtn.addEventListener("click", async () => {
        manualStatusMsg = "";
        if (pilot) await pilot.executeSingleStepNow();
        else {
          const r = ENGINE.autofillVisibleFormFields(document, currentState);
          manualStatusMsg = r.message;
          render();
        }
      });
    }

    const pauseBtn = shadow.getElementById("hud-pause");
    if (pauseBtn) pauseBtn.addEventListener("click", () => pilot && pilot.pausePilot());

    const cancelCdBtn = shadow.getElementById("hud-cancel-cd");
    if (cancelCdBtn) cancelCdBtn.addEventListener("click", () => pilot && pilot.cancelCountdown());

    const approveBtn = shadow.getElementById("hud-approve-submit");
    if (approveBtn) {
      approveBtn.addEventListener("click", async () => {
        if (pilot) await pilot.approveAndClickFinalSubmit();
      });
    }

    const auditBtn = shadow.getElementById("hud-audit-btn");
    if (auditBtn) {
      auditBtn.addEventListener("click", () => {
        const res = ENGINE.auditVisiblePageAgainstProfile(document, currentState);
        manualStatusMsg = res.findings.join(" · ");
        render();
      });
    }

    // Quick bar
    shadow.getElementById("q-edit").addEventListener("click", () => {
      activeDrawer = activeDrawer === "edit" ? "" : "edit";
      render();
    });
    shadow.getElementById("q-copy").addEventListener("click", () => {
      activeDrawer = activeDrawer === "copy" ? "" : "copy";
      render();
    });
    shadow.getElementById("q-tools").addEventListener("click", () => {
      activeDrawer = activeDrawer === "tools" ? "" : "tools";
      render();
    });
    shadow.getElementById("q-pdf").addEventListener("click", async () => {
      const pdfRes = await sendBg({ type: "GET_ORIGINAL_PDF_BASE64" });
      if (!pdfRes || !pdfRes.ok) {
        manualStatusMsg = (pdfRes && pdfRes.error) || "Upload your original Udyam PDF first.";
      } else {
        manualStatusMsg = "👁 Original PDF preview Dashboard me khol rahe hain…";
        await sendBg({ type: "OPEN_PDF_PREVIEW" }).catch(() => null);
      }
      render();
    });

    // Drawer bindings
    if (activeDrawer === "edit") {
      shadow.getElementById("ed-save").addEventListener("click", async () => {
        const payload = {
          business_name: shadow.getElementById("ed-business_name").value,
          udyam_registration_number: shadow.getElementById("ed-udyam_registration_number").value,
          website: shadow.getElementById("ed-website").value,
          mobile_number: shadow.getElementById("ed-mobile_number").value,
          address_line: shadow.getElementById("ed-address_line").value,
          city_district: shadow.getElementById("ed-city_district").value,
          state: shadow.getElementById("ed-state").value,
          pin_code: shadow.getElementById("ed-pin_code").value,
        };
        const res = await sendBg({ type: "SAVE_QUICK_FIELDS", fields: payload });
        if (res && res.ok) {
          currentState = res.state;
          activeDrawer = "";
          manualStatusMsg = "✓ Details saved & synced.";
        } else {
          manualStatusMsg = (res && res.error) || "Save failed.";
        }
        render();
      });
    } else if (activeDrawer === "copy") {
      const items = shadow.__copyItems || [];
      shadow.querySelectorAll("[data-ci]").forEach((b) => {
        b.addEventListener("click", () => {
          const pair = items[Number(b.getAttribute("data-ci"))];
          if (pair) copyText(pair[1], b);
        });
      });
    } else if (activeDrawer === "tools") {
      shadow.getElementById("tl-stage1").addEventListener("click", () => launchByMode("running_stage1"));
      shadow.getElementById("tl-edit-biz-now").addEventListener("click", async () => {
        manualStatusMsg = "Opening Business details → Edit…";
        render();
        const ok = await openBusinessEditAndWait(8000);
        if (!ok) {
          manualStatusMsg = ENGINE.diagnoseCurrentMetaPage(document).hint;
          render();
          return;
        }
        await refreshState();
        const r = ENGINE.autofillVisibleFormFields(document, currentState);
        manualStatusMsg = r.message;
        render();
      });
      const pencilToolBtn = shadow.getElementById("tl-pencil-tap");
      if (pencilToolBtn) pencilToolBtn.addEventListener("click", () => tapPencilOnly());
      const scanPfBtn = shadow.getElementById("tl-scan-pf");
      if (scanPfBtn) scanPfBtn.addEventListener("click", () => scanPortfoliosNow());
      const createPfBtn = shadow.getElementById("tl-create-pf");
      if (createPfBtn) createPfBtn.addEventListener("click", () => createPortfolioNow());
      shadow.getElementById("tl-diagnose").addEventListener("click", () => {
        const d = ENGINE.diagnoseCurrentMetaPage(document);
        manualStatusMsg = d.hint;
        render();
      });
      shadow.getElementById("tl-stage2").addEventListener("click", () => launchByMode("running_stage2"));
      shadow.getElementById("tl-stage15").addEventListener("click", () => launchByMode("running_whatsapp"));
      shadow.getElementById("tl-attach-pdf").addEventListener("click", async () => {
        const pdfRes = await sendBg({ type: "GET_ORIGINAL_PDF_BASE64" });
        if (!pdfRes || !pdfRes.ok) {
          manualStatusMsg = (pdfRes && pdfRes.error) || "Upload your original Udyam PDF first.";
        } else {
          const r = ENGINE.attachOriginalPdfToVisibleInput(document, pdfRes);
          manualStatusMsg = r.reason;
        }
        render();
      });
      shadow.getElementById("tl-fill-once").addEventListener("click", async () => {
        await refreshState();
        if (/\/settings\/business_info/i.test(location.href) && !ENGINE.isBusinessDetailsEditorOpen(document)) {
          await openBusinessEditAndWait(8000);
        }
        const r = ENGINE.autofillVisibleFormFields(document, currentState);
        manualStatusMsg = r.message;
        render();
      });
      shadow.getElementById("tl-guide-choices").addEventListener("click", () => {
        const hits = ENGINE.highlightSafeChoices(document, currentState, { autoClick: true });
        manualStatusMsg = hits.length ? `Selected: ${hits.map((h) => h.label).join(", ")}` : "No preset radio choices visible right now.";
        render();
      });
      shadow.getElementById("tl-audit").addEventListener("click", () => {
        const r = ENGINE.auditVisiblePageAgainstProfile(document, currentState);
        manualStatusMsg = r.findings.join(" | ");
        render();
      });
    }
  }

  /** Click Business details → Edit and wait (up to timeoutMs) for the React drawer to render inputs. */
  async function openBusinessEditAndWait(timeoutMs) {
    if (ENGINE.isBusinessDetailsEditorOpen(document)) return true;
    const t0 = Date.now();
    for (let attempt = 0; attempt < 2; attempt++) {
      const btn = ENGINE.findBusinessDetailsEditButton(document);
      if (!btn) return false;
      try { btn.scrollIntoView?.({ behavior: "smooth", block: "center" }); } catch (_e) {}
      try {
        if (typeof ENGINE.tapElementRobust === "function") ENGINE.tapElementRobust(btn, { pointer: attempt > 0 });
        else btn.click();
      } catch (_e) { return false; }
      const waitUntil = Math.min(t0 + timeoutMs, Date.now() + 3500);
      while (Date.now() < waitUntil) {
        await new Promise((r) => setTimeout(r, 300));
        if (ENGINE.isBusinessDetailsEditorOpen(document)) return true;
      }
      if (ENGINE.isBusinessDetailsEditorOpen(document)) return true;
    }
    return ENGINE.isBusinessDetailsEditorOpen(document);
  }

  globalThis.__bmVerifyAssistantLoaded = {
    expandAndRender: async () => {
      panelExpanded = true;
      await refreshState();
      if (pilot) await pilot.refreshProfileState();
      render();
    },
  };

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "DIAGNOSE_PAGE") {
        const d = ENGINE.diagnoseCurrentMetaPage(document);
        if (IS_TOP_FRAME) {
          manualStatusMsg = d.hint;
          render();
        }
        sendResponse({ ok: true, diagnosis: d });
        return true;
      }
      if (msg.type === "SCAN_PORTFOLIOS") {
        (async () => {
          try {
            const res = await ENGINE.scanBusinessPortfolios(document);
            sendResponse({ ok: true, current: res.current, candidates: res.candidates, nameHints: res.nameHints || [], bmToken: res.bmToken || "", dangerPopup: Boolean(res.dangerPopup) });
          } catch (e) {
            sendResponse({ ok: false, error: String((e && e.message) || e) });
          }
        })();
        return true;
      }
      if (msg.type === "CREATE_PORTFOLIO_FROM_PDF") {
        (async () => {
          try {
            await createPortfolioNow();
            sendResponse({ ok: true });
          } catch (e) {
            sendResponse({ ok: false, error: String((e && e.message) || e) });
          }
        })();
        return true;
      }
      if (msg.type === "PING_PANEL") {
        sendResponse({ ok: true, mounted: true });
        return true;
      }
      if (msg.type === "SHOW_PANEL_EXPANDED") {
        setMiniHidden(false);
        panelExpanded = true;
        refreshState().then(() => {
          render();
          sendResponse({ ok: true });
        });
        return true;
      }
      if (msg.type === "START_AUTOPILOT_ON_TAB") {
        panelExpanded = true;
        refreshState().then(() => {
          if (pilot) pilot.startPilot(msg.mode || "running_full");
          else render();
          sendResponse({ ok: true });
        });
        return true;
      }
      if (msg.type === "STOP_AUTOPILOT_ON_TAB") {
        panelExpanded = true;
        if (pilot) pilot.stopPilot();
        manualStatusMsg = "🛑 All Auto-Pilot process stopped.";
        render();
        sendResponse({ ok: true, stopped: true });
        return true;
      }
      if (msg.type === "RUN_AUTOFILL_NOW") {
        panelExpanded = true;
        if (pilot) pilot.executeSingleStepNow().then((r) => sendResponse(r));
        else {
          refreshState().then(() => {
            const r = ENGINE.autofillVisibleFormFields(document, currentState);
            render();
            sendResponse(r);
          });
        }
        return true;
      }
      if (msg.type === "ATTACH_PDF_NOW") {
        panelExpanded = true;
        refreshState().then(async () => {
          const pdfRes = await sendBg({ type: "GET_ORIGINAL_PDF_BASE64" });
          const r = pdfRes && pdfRes.ok
            ? ENGINE.attachOriginalPdfToVisibleInput(document, pdfRes)
            : { attached: false, reason: pdfRes?.error || "Upload your original Udyam PDF first." };
          manualStatusMsg = r.reason;
          render();
          sendResponse(r);
        });
        return true;
      }
    });
  }

  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.bm_verify_extension_state_v1 && changes.bm_verify_extension_state_v1.newValue) {
        currentState = changes.bm_verify_extension_state_v1.newValue;
        render();
      }
      if (area === "local" && changes.bm_active_portfolio_v1) {
        activePortfolio = changes.bm_active_portfolio_v1.newValue || null;
        render();
      }
    });
  }

  // Self-healing watchdog so HUD never disappears across Meta SPA route transitions
  setInterval(() => {
    if (IS_TOP_FRAME && !document.getElementById(HOST_ID) && (document.documentElement || document.body)) {
      render();
    }
  }, 2000);

  refreshState().then(async () => {
    render();
    const pendingRes = await sendBg({ type: "CONSUME_PENDING_AUTOSTART" });
    if (pendingRes && pendingRes.ok && pendingRes.pending && pilot) {
      panelExpanded = true;
      pilot.startPilot(pendingRes.pending.mode || "running_full");
    }
  });
})();
