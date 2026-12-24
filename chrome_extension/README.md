# Udyam PDF Extractor & BM Verify Autofill — Chrome Extension (v2.1.0)

**All-in-One Dashboard + Visible, Human-Triggered 1-Click BM Verify Autofill for `business.facebook.com`**

Version **2.1.0** fixes the missing/inactive buttons in Meta **BM Verify (Security Centre)** and upgrades the entire UI to a clean **All-in-One single-screen dashboard** where everything is visible in one place without switching hidden tabs.

---

## What's Fixed & New in v2.1.0

1. **BM Verify Section Buttons Always Visible & Working on `business.facebook.com`:**
   - **On-Demand Tab Injection (`scripting` scoped strictly to `https://business.facebook.com/*`)**: Click **"Show / Inject BM Verify Autofill Panel on Active Meta Tab"** in the popup or workspace — buttons appear immediately on your open Meta tab without needing to reload!
   - **Persistent Top-Right Floating Panel (`document.documentElement` + self-healing watchdog)**: Never wiped out by Meta's React page transitions and never hidden behind Meta's bottom-right chat icon.
   - **Zero False-Positive Lockouts in Security Centre**: Fixed false-positive `"Security Check"` detection so Security Centre never locks out your buttons unless an actual visible OTP input or CAPTCHA widget is on screen.
   - **All BM Verify Action Buttons Always Visible Together:**
     - `⚡ 1-Click Autofill BM Verify Form / Business Info`
     - `▶ Meta Step Button` (detects & highlights visible `Start Verification`, `Get Started`, `Edit`, `Continue`, `Next`, `Upload`, `Save` — **NEVER auto-clicks final Submit!**)
     - `✅ Select Safe Choices` (selects/highlights `India`, `Sole Proprietorship`, `Registered`, `My business isn't listed`)
     - `📎 Attach Udyam PDF` (attaches your original unmodified `.pdf` even to Meta's visually hidden `<input type="file">`, or highlights Meta's visible Upload button in blue!)
     - `🔍 Check Screen vs PDF` (audits live visible Meta page text against your extracted Udyam certificate)
     - `🎯 Fill Input` (manual picker for any Meta input whose label is hidden from the DOM)

2. **All-in-One Unified UI ("Everything at Once Place"):**
   - No more switching across 4 hidden tabs! Everything is visible together in a clean 3-card Command Center + 2-column workspace:
     1. **Original Udyam PDF Upload & SHA-256 Verification**
     2. **BM Verify & Business Info Direct Action Buttons (Inject Panel, Open Stage 1, Open Stage 2, 1-Click Autofill, Attach Original PDF)**
     3. **Extracted Udyam Details + Inline Manual Add/Edit + Custom Fields**
     4. **Meta Business Info & BM Verify (Steps 2–5) Action + 1-Click Copy Table**
     5. **Live Consistency Audit & Step 6 Mandatory Human Review Gate**

3. **Verified 2025/2026 Official Udyam PDF Extraction (22 Fields, Zero Fabrication):**
   - Verified directly on official 2025/2026 `UDYAM REGISTRATION CERTIFICATE` PDFs (including `Print _ Udyam Registration Certificate (23).pdf`) with full parity between Python and JS extractors.

4. **Exact 2-Stage Workflow Enforced:**
   - **Stage 1 — Business Info Page (`/latest/settings/business_info`):** Select your target Business Portfolio in Meta → 1-click autofill Business Info → review & Save in Meta.
   - **Stage 2 — BM Verify in Security Centre (`/latest/settings/security_center`):** Proceed to Business Verification using the exact same saved Udyam PDF details → attach original unmodified Udyam PDF → stop & complete OTP/CAPTCHA and final Submit manually.

---

## Installation Steps (`chrome://extensions`)

1. Uninstall/remove any older version of this extension in `chrome://extensions`.
2. Extract `downloads/bm-verify-chrome-extension.zip` to a permanent folder on your computer.
3. Open Google Chrome → go to `chrome://extensions`.
4. Turn ON **Developer mode** (top-right corner).
5. Click **Load unpacked** → select the extracted `chrome_extension` folder.
6. Pin **BM Verify Autofill** to your Chrome toolbar.

---

## Safety & Transparency Guarantees

- **100% Local PDF Processing:** Original Udyam/MSME certificate PDF is read strictly locally and never modified (SHA-256 verified).
- **Narrow Scope Only:** Runs exclusively on `https://business.facebook.com/*` — never accesses other websites.
- **No Stealth / No Anti-Detection:** Visible user-triggered assistant only.
- **Zero CAPTCHA / OTP Bypass:** Always pauses if an active OTP input or CAPTCHA appears.
- **Never Auto-Submits Final Verification:** You review every green-highlighted field and click Save / Next / Submit manually in Meta. Submission and successful verification are separate outcomes confirmed only by Meta.
- **Zero Fabricated Data:** Missing fields (such as a genuine HTTPS website or proprietor name not printed on the certificate) stay blank until you add genuine details manually.
