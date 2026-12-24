# BM Verify Auto-Pilot & Udyam PDF Extractor (v3.0.0 PRO — Chrome/Brave Extension + Local Web UI + CLI)

A **100% local-first** automation toolkit engineered to extract genuine business information from official 2025/2026 `udyamregistration.gov.in` MSME/Udyam Registration Certificate PDFs, allow instant manual add/edit of genuine details, and run a **visible 2-stage Auto-Pilot** on Meta Business Suite (`https://business.facebook.com/*`):

1. **Stage 1 — Business Info (`/latest/settings/business_info`):** Opens the exact `Business details → Edit` button (never Portfolio Name `Edit`), overwrites stale values (like `State: INDIA` and `Website: https://yopmail.com/`) with exact Udyam certificate details, and saves.
2. **Stage 2 — Security Centre BM Verify (`/latest/settings/security_center`):** Automatically drives all 13 real BM Verify modals from the exact same extracted PDF profile (`Start verification` → `Get started` → Country `India` → `Sole Proprietorship` → `Registered` → Identity → Address/City/State/PIN → +91 Phone & genuine HTTPS Website → `My business isn't listed` → `Text message (SMS)` → `UDYAM Registration Certificate (MSME)` + attach **original unmodified `.pdf`** → `Send text`), **hard-pauses for manual OTP/CAPTCHA input and auto-resumes right after**, and **stops at the Final Review & Mandatory User Approval Gate** before clicking Submit in Meta.

See [`PLAN_V3.md`](PLAN_V3.md) for the complete v3.0.0 architecture, calibrated 13-screen flow map, and safety guarantees.

---

## Chrome / Brave Extension v3.0.0 PRO (Manifest V3)

- Ready-to-install package: **`downloads/bm-verify-chrome-extension.zip`** (and unpacked source in **`chrome_extension/`**).
- **Pro-Level UI:**
  - **3-Step Command Center (`chrome_extension/index.html`):** `1 Drop Udyam PDF` → `2 Verify & Configure Auto-Pilot` → `3 Launch 2-Stage Auto-Verification`.
  - **Floating On-Page Auto-Pilot HUD (`chrome_extension/js/content_meta_autofill.js`):** Shadow DOM HUD mounted cleanly on `document.documentElement` with live activity feed, 2-stage tracker, quick edit/copy/PDF tools, and clear OTP / Final Review banners.
  - **Compact 320px Command Popup (`chrome_extension/popup.html`).**
- **How to install:** Download `downloads/bm-verify-chrome-extension.zip`, unzip it, open `chrome://extensions` (or `brave://extensions`), turn ON **Developer mode**, click **Load unpacked**, and select `bm-verify-chrome-extension`.

---

## Safety & Compliance Guarantees

- **Narrow Host Scope Only:** Runs exclusively on `https://business.facebook.com/*` — never `<all_urls>`.
- **Visible, User-Triggered Only:** Zero stealth or anti-detection evasion; runs inside your own logged-in browser tab.
- **Zero OTP / CAPTCHA Bypass:** Hard-pauses whenever an OTP confirmation code or CAPTCHA challenge appears, and auto-resumes only after you complete it manually.
- **Mandatory Final Review & Approval Gate:** Never auto-clicks final Submit in Meta without your explicit review and click. Submission and successful verification are separate outcomes confirmed only by Meta.
- **Original PDF Untouched & Zero Fabricated Data:** Original Udyam PDF is SHA-256 verified and never altered; missing details (such as a genuine HTTPS website not printed on the certificate) stay blank until entered genuinely; demo data is blocked on Meta.

---

## Quick Start & Tests

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python3 run.py       # Local preview on http://localhost:5000
pytest -v            # Full Python + Node.js 15-screen Meta DOM test suite (17/17)
```
