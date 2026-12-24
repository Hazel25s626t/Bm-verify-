# Bm-verify- — Udyam/MSME PDF Extractor & BM Verify Autofill Assistant (Chrome Extension v2.0 + Web UI + CLI)

A **100% local** toolkit available as a **Chrome/Brave Extension (Manifest V3 v2.0)**, **Local Web UI**, and **CLI** to extract genuine business information from official 2025/2026 `udyamregistration.gov.in` MSME/Udyam Registration Certificate PDFs, manually add/edit missing details, and **1-click autofill** in the exact 2-stage Meta Business Suite workflow (`Stage 1: Business Info page in selected Business Portfolio → Stage 2: BM Verify in Security Centre` using the exact same Udyam details).

---

## Chrome / Brave Extension v2.0 (Manifest V3)

- Ready-to-install package: **`downloads/bm-verify-chrome-extension.zip`** (and unpacked source in **`chrome_extension/`**).
- **100% accurate on official 2025/2026 `udyamregistration.gov.in` PDFs:** Handles `OFFICAL ADDRESS OF ENTERPRISE` (official portal typo), wide-space `NAME OF ENTERPRISE`, `Micro`/`Small`/`Medium` classification tables, `MAJOR ACTIVITY` (never grabs `[For availing benefits...]`), 4-column address tables with split-line Indian states, Mobile & Email (only if printed), incorporation/commencement/Udyam registration dates, NIC 2/5-digit codes, DIC, and MSME-DFO.
- **Exact 2-Stage User-Triggered Autofill on `https://business.facebook.com/*`:**
  1. **Stage 1 — Business Info Page (`/latest/settings/business_info`):** Select your target Business Portfolio in Meta, click **"1-Click Fill Business Info Page"** in the visible floating **BM Verify Autofill** panel to fill Legal Business Name, Address, City, Indian State (never `INDIA`), PIN Code, Phone (smart `+91` handling), and genuine HTTPS Website. Review highlighted fields and click Save in Meta.
  2. **Stage 2 — BM Verify in Security Centre (`/latest/settings/security_center`):** Click **"Saved Business Info → Proceed to BM Verify (Security Centre)"** to use the exact same saved Udyam details to guide & autofill Country (`India`), Business Type (`Sole Proprietorship`), Registration Status (`Registered`), Verification Details & Address, and **"Attach Original Udyam PDF"** (warns if a `.jpg`/`.png` screenshot is attached!).
- **How to install:** Download `downloads/bm-verify-chrome-extension.zip`, unzip it, open `chrome://extensions` (or `brave://extensions`), turn ON **Developer mode**, and click **Load unpacked**.

---

## Safety & Transparency Guarantees

- **Visible, user-triggered only — zero stealth / anti-detection evasion:** Autofill runs only when you click a button on `https://business.facebook.com/*`.
- **Never bypasses OTP or CAPTCHA:** Automatically detects OTP / confirmation code / CAPTCHA prompts and stops immediately for manual user action.
- **Never auto-clicks final Submit:** Highlights every autofilled field in green so you visually verify against your original Udyam PDF and click Submit yourself.
- **Original PDF is never modified:** Read-only extraction with SHA-256 integrity verification.
- **Never fabricates business information:** Missing details (like proprietor name or HTTPS website if absent from the certificate) remain blank until you enter genuine details manually.

---

## Quick Start

### 1. Install Dependencies
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Run Local Preview / Web UI
```bash
python3 run.py
```

### 3. Run Automated Tests
```bash
pytest -v
```
