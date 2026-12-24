# BM Verify Auto-Pilot v3.0.0 — Architecture & Engineering Plan

## Goal
Transform the Manifest V3 Chrome Extension (`chrome_extension/`) into a pro-level, genuinely automated 2-stage Meta Business Suite workflow copilot:
1. **Extract 100% accurate details locally** from the user's official Udyam/MSME certificate PDF (read-only, SHA-256 verified, zero fabrication).
2. **Stage 1 — Business Info (`https://business.facebook.com/latest/settings/business_info`):** Automatically fill & save Business Info details inside the user's selected Business Portfolio (overwriting mismatched old data such as `State: INDIA` or `yopmail.com`).
3. **Stage 2 — Security Centre BM Verify (`https://business.facebook.com/latest/settings/security_center`):** Automatically step through every real Meta Business Verification modal (`Start verification` → `Get started` → `Country: India` → `Sole Proprietorship` → `Registered` → `Tax ID & Business Name` → `Address, City, State, PIN` → `Phone & Website` → `My business isn't listed` if unmatched → `Text message (SMS)` → `UDYAM Registration Certificate (MSME)` + attach original unmodified `.pdf`), automatically pausing for manual OTP / CAPTCHA entry and resuming immediately after, then presenting a mandatory human Final Review & Approval button before clicking Submit in Meta.

## Binding Safety & Transparency Guarantees (Strictly Enforced)
- **Narrow Scope Only:** Runs exclusively on `https://business.facebook.com/*` (never `<all_urls>`).
- **Visible, Transparent UI Only:** Pro-level floating Shadow DOM HUD — zero stealth, zero anti-detection evasion.
- **Manual OTP & CAPTCHA Hard Stop:** Never fills or bypasses SMS/Email OTP codes or CAPTCHA challenges; pauses automatically and highlights the manual input, then auto-resumes once the user completes it.
- **Mandatory Human Approval Before Final Meta Submit:** Never secretly clicks final Submit verification without explicit user review and click; never claims verification succeeded until Meta officially confirms it.
- **Original PDF Unmodified & Zero Fabrication:** Original PDF stays byte-for-byte untouched (SHA-256 verified); missing genuine fields (e.g., HTTPS website or proprietor name not printed on the Udyam certificate) remain blank until entered manually by the user.

## Delivery Phases
1. **Models & Config (`js/models.js`, `js/store.js`):** Add Auto-Pilot preferences (`auto_advance_steps`, `auto_navigate_stage2`, `registration_status_choice`, `verification_method_choice`, `expected_portfolio_name`) and stage progress tracking.
2. **Real-World Meta Business Suite Engine (`js/meta_autofill_engine.js`):** Calibrated directly to all 20 user Meta Business Suite screenshots — detects exact modals (even without `role="dialog"`), overwrites stale wrong values (`INDIA`, `yopmail.com`, old names), handles React custom dropdowns (`India`, `Uttar Pradesh`, `UDYAM Registration Certificate (MSME)`) & custom radio rows (`Sole Proprietorship`, `Registered`, `My business isn't listed`, `Text message (SMS)`), attaches original `.pdf` to hidden file inputs, strictly blocks OTP/CAPTCHA/final-Submit auto-clicks.
3. **Continuous Multi-Step Auto-Pilot Controller (`js/meta_autopilot_engine.js`, `js/content_meta_autofill.js`):** SPA `MutationObserver`-driven state machine that drives Stage 1 (Business Info) → Stage 2 (Security Centre BM Verify) smoothly step-by-step, pauses cleanly on OTP/CAPTCHA, auto-resumes after, and presents a clear Pre-Submit Review Gate.
4. **Pro-Level 3-Step Dashboard & Popup UI (`index.html`, `css/styles.css`, `js/app.js`, `popup.html`, `js/popup.js`):** Clean, modern SaaS-grade design (Linear/Stripe aesthetic) with zero clutter: Step 1 Drop Udyam PDF → Step 2 Verify & Complete Details → Step 3 Launch 2-Stage Auto-Verification.
5. **Tests, Package & Merge (`tests/test_chrome_extension.py`, `downloads/bm-verify-chrome-extension.zip`):** Comprehensive Node.js & pytest verification across all 12 real Meta screens, guardrails, and syntax checks.
