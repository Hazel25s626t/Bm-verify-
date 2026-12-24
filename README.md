# Bm-verify- — Udyam/MSME PDF Extractor & Meta Business Verification Companion (Chrome Extension + Web UI + CLI)

A **100% local-only** companion available as a **Chrome/Brave Extension (Manifest V3)**, **Local Web UI**, and **CLI** to extract genuine business information from your original Indian MSME/Udyam Registration Certificate PDF, **manually add and edit extracted details**, verify strict character-for-character consistency across Meta Business Portfolio, WhatsApp Business Account, and Business Verification (India · Sole Proprietorship), and export structured profiles and checklists.

---

## Chrome / Brave Extension (Manifest V3)

- Ready-to-install package: **`downloads/bm-verify-chrome-extension.zip`** (and unpacked source in **`chrome_extension/`**).
- **Zero permissions on `facebook.com` or `business.facebook.com`** — zero `content_scripts`, zero `host_permissions`, zero browser automation (keeps your account safe from Meta detection).
- Runs 100% locally inside Chrome/Brave using bundled `pdfjs-dist` + Web Crypto API SHA-256 + `chrome.storage.local`.
- **How to install:** Download `downloads/bm-verify-chrome-extension.zip`, unzip it, open `chrome://extensions` (or `brave://extensions`), turn ON **Developer mode**, and click **Load unpacked** (see `chrome_extension/README.md` for mobile Brave notes).

---

## Safety & Privacy Guarantees

- **No browser automation & no anti-detection evasion:** Complete all Meta portal actions manually in your own regular browser to stay safe from Meta automation/bot detection.
- **Original PDF is never modified:** Uploaded or loaded MSME/Udyam certificate PDFs are read strictly read-only and fingerprinted with SHA-256 so you can re-verify integrity at Step 5.
- **Never fabricates business information:** Missing fields (such as mobile number or website on the certificate) remain explicitly blank until you enter genuine details manually. Placeholder/fake domains (`example.com`, `http://`, etc.) and dummy phone/Udyam numbers are rejected.
- **No credential storage, no CAPTCHA/OTP bypass, no automatic submission:** Works 100% locally with zero external CDNs or third-party calls.

---

## Features

1. **Multi-Engine Udyam/MSME PDF Extractor (Step 1)**
   - Handles official `udyamregistration.gov.in` certificates, bilingual Hindi/English labels, tabular MSME forms, and scanned/image-only PDF detection.
   - Extracts exact Business Name, Udyam Registration Number (`UDYAM-XX-00-0000000`), Proprietor/Owner Name, Official Address (plus Street, City/District, State, 6-digit PIN code), Mobile Number (only if printed), Business Activity / NIC codes, Enterprise Type, Constitution, Dates, DIC, and MSME-DI.
2. **Full Manual Add & Edit Controls**
   - Edit any extracted field inline or in bulk.
   - Manually add missing genuine fields (e.g., HTTPS website, business phone number, email).
   - Add, edit, and remove **custom fields** (e.g., GSTIN, Trade Name, Shop & Establishment Number).
   - Tracks exact provenance per field (`From PDF`, `Manually Added`, `Edited (Differs from PDF)`, `Fixed Selection`, `Synced`, `Missing`) with one-click **Reset to PDF** and live mismatch warnings if an edited value diverges from the original certificate.
   - Also supports **Blank / Manual Entry** mode if you want to type details manually without uploading a PDF first.
3. **Consistency & Pre-Submission Audit**
   - Verifies fixed selections (`Country: India`, `Business type: Sole Proprietorship`), genuine HTTPS website, valid Indian phone/PIN/Udyam formats, exact PDF-vs-profile consistency, WhatsApp name consistency, and original PDF SHA-256 integrity.
4. **Steps 2–6 Meta Mapping & Mandatory Human Gate**
   - Copy-ready tables for Business Portfolio Info, WhatsApp Business Account (`Professional Services`), Meta Security Centre Business Verification, Document Upload verification, and Step 6 Mandatory Pre-Submission Gate.

---

## Quick Start

### 1. Install Dependencies

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Run Local Web UI

```bash
python3 run.py
```

Open `http://localhost:5000` (or the live preview in Arena).

### 3. Run via CLI

```bash
# Extract from original Udyam/MSME certificate PDF (read-only)
python3 -m bm_verify extract /path/to/original_udyam.pdf

# View working profile vs original PDF values
python3 -m bm_verify show

# Manually add or edit any field
python3 -m bm_verify edit website "https://your-real-business.in"
python3 -m bm_verify edit mobile_number "98XXXXXXXX"
python3 -m bm_verify add-field "GSTIN" "YOUR_GSTIN"

# Reset an edited field back to original PDF value
python3 -m bm_verify reset-field business_name

# Run consistency & pre-submission audit (verifies original PDF SHA-256 too)
python3 -m bm_verify validate

# Export JSON profile and Markdown verification checklist
python3 -m bm_verify export --json-out business_profile.json --md-out meta_verification_checklist.md
```

### 4. Run Automated Tests

```bash
pytest -v
```
