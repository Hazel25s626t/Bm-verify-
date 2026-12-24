# Udyam PDF Extractor & BM Autofill Assistant (Manifest V3 — Chrome / Brave Extension v2.0.0)

100% local official **MSME / Udyam Certificate PDF extractor** + **user-triggered 1-click autofill assistant** for **Meta Business Suite (`https://business.facebook.com/*`)** (India · Sole Proprietorship).

## What's New in v2.0.0

1. **Fixed & Verified Against Official 2025/2026 `udyamregistration.gov.in` Certificates**
   - Accurately parses official Udyam PDFs including:
     - `UDYAM REGISTRATION NUMBER` (e.g. `UDYAM-UP-50-0250812`)
     - `NAME OF ENTERPRISE` (wide-space same-line format, e.g. `A J TRADERS`)
     - `TYPE OF ENTERPRISE *` classification table (`Micro` / `Small` / `Medium`)
     - `MAJOR ACTIVITY` (extracts `TRADING`, never grabs the `[For availing benefits...]` note)
     - `OFFICAL ADDRESS OF ENTERPRISE` (supports official government spelling `OFFICAL`, 4-column address tables, split-line states like `UTTAR\nPRADESH`, street/premises/village/block/city/district/PIN)
     - `Mobile` and `Email` printed on the certificate (never fabricates if absent; warns if email has a typo like `@gmal.com`)
     - `DATE OF INCORPORATION / REGISTRATION`, `DATE OF COMMENCEMENT`, `DATE OF UDYAM REGISTRATION`, `NIC 2-Digit`, `NIC 5-Digit`, `DIC`, `MSME-DFO` / `MSME-DI`.
   - Original PDF stays completely unmodified (SHA-256 verified).

2. **2-Stage User-Triggered Autofill Workflow on `business.facebook.com`**
   - Requests narrow permission ONLY for `https://business.facebook.com/*` (never `<all_urls>` or login pages).
   - Renders a clean, visible collapsible **"BM Verify Autofill"** floating panel (Shadow DOM) at the bottom-right of `https://business.facebook.com/latest/settings/...` with an explicit 2-stage stepper:
     - **Stage 1 — Business Info Page (`/latest/settings/business_info`):** Select your target Business Portfolio in Meta, click **"1-Click Fill Business Info Page"** to fill Legal Business Name, Address, City/District, Indian State (never `INDIA`), PIN Code, Phone (smart `+91` detection), and Genuine HTTPS Website from your Udyam PDF. Review and click Save in Meta.
     - **Stage 2 — BM Verify in Security Centre (`/latest/settings/security_center`):** Click **"Saved Business Info → Proceed to BM Verify (Security Centre)"** (uses the exact same saved Udyam details) to guide & autofill Country (`India`), Business Type (`Sole Proprietorship`), Registration Status (`Registered`), Verification Details & Address, and **"Attach Original Udyam PDF"** (with screenshot `.jpg/.png` warning!).
   - Highlights every filled field in green so you visually verify every value before clicking Next/Submit yourself.
   - Includes inline **"Edit Details"** so you can add genuine missing fields (like real HTTPS website or proprietor name if not printed on the Udyam PDF) right from Meta and immediately autofill.

3. **Strict Safety & Transparency Guarantees**
   - **Zero stealth / anti-detection / fingerprint spoofing.** The panel is completely visible and runs ONLY on explicit user clicks.
   - **Never bypasses OTP or CAPTCHA.** Automatically detects OTP / confirmation code / CAPTCHA screens and stops immediately for manual user action.
   - **Never auto-clicks final Submit.** Always pauses for your side-by-side manual review and manual Submit click.
   - **Never fabricates data or uploads PDFs to external servers.** Everything stays 100% locally in `chrome.storage.local` and IndexedDB inside your browser.

## Installation in Chrome or Brave (Desktop)

1. Download `bm-verify-chrome-extension.zip` and extract (unzip) it to a folder on your computer.
2. Open `chrome://extensions` (in Chrome) or `brave://extensions` (in Brave).
3. Turn ON **Developer mode** (top-right corner).
4. Click **Load unpacked** and select the unzipped folder (containing `manifest.json`).
5. Click the **BM Verify Autofill** extension icon in your browser toolbar:
   - Click **Upload Udyam PDF / Edit Details** to extract your official Udyam certificate locally and add any genuine missing details (such as your real `https://` business website).
   - Click **Open Meta Business Suite & Autofill** to open `https://business.facebook.com/latest/settings/business_info`.
   - Use the visible floating **BM Verify Autofill** panel on each Meta screen to autofill fields, attach your original PDF, and review before clicking Next/Submit yourself.
