# Udyam PDF Extractor & Meta Verification Companion — Chrome / Brave Extension (Manifest V3)

A **100% local-only Chrome extension** that extracts genuine business details from your original Indian MSME/Udyam Registration Certificate PDF, lets you **manually add and edit extracted details**, audits consistency, and provides copy-ready fields and a Step 6 pre-submission gate for Meta Business Portfolio, WhatsApp Business Account, and Business Verification (India · Sole Proprietorship).

---

## Security & Privacy Guarantees

- **Zero permissions on `facebook.com` or `business.facebook.com`**
  - Contains **no `content_scripts`**, **no `host_permissions`**, and **no browser automation**.
  - It never reads, clicks, fills, or automates Meta pages — keeping your account safe from Meta detection.
- **100% local processing inside Chrome/Brave**
  - Uses bundled `pdfjs-dist` to extract text from your PDF locally in the extension.
  - Uses Web Crypto API (`SHA-256`) + IndexedDB locally to fingerprint and re-verify your original PDF is unmodified.
  - Stores your edited profile strictly in `chrome.storage.local` on your device. Nothing is ever uploaded to any server.
- **Never fabricates business information**
  - Missing fields stay blank until you enter genuine details manually. Placeholder domains (`example.com`, `yopmail.com`, `http://`) and dummy phone/Udyam numbers are flagged and rejected.
- **Never modifies your original PDF, never stores passwords, never bypasses CAPTCHA/OTP, and never auto-submits.**

---

## How to Install (Load Unpacked)

### Desktop (Google Chrome, Brave Desktop, Microsoft Edge)
1. Download `bm-verify-chrome-extension.zip` and **unzip/extract** it to a permanent folder on your computer.
2. Open your browser's Extensions page:
   - Chrome: `chrome://extensions`
   - Brave: `brave://extensions`
   - Edge: `edge://extensions`
3. Turn ON **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
5. Pin **Udyam PDF Extractor & Meta Verification Companion** to your toolbar. Click its icon to open the **Full Workspace** or **Side Panel** beside your browser while filling Meta manually.

### Brave on Android (Mobile)
1. Download `bm-verify-chrome-extension.zip` and unzip it into a folder on your phone.
2. In Brave for Android, go to **Settings → Brave Shields / Extensions** (or `brave://extensions` if supported by your Brave Android version), enable **Developer mode → Load unpacked**, and select the extracted folder.
3. *(Note: If your Brave Android build does not expose "Load unpacked", you can open the extension's `index.html` file locally in Brave or use any Chromium desktop browser.)*

---

## Using the Extension
1. **Step 1A:** Upload your original MSME/Udyam certificate `.pdf` (never a browser screenshot!).
2. **Step 1B:** Review extracted fields, **manually add missing genuine details** (such as your real `https://` business website and business phone number), **edit any field** if needed, add **custom fields**, or **reset any field back to the exact PDF value**.
3. **Audit:** Check all blockers, warnings, and exact PDF-vs-profile matches.
4. **Meta Steps 2–5:** Click **Copy** beside each exact value and paste it manually into Meta Business Suite.
5. **Step 6 Gate:** Re-verify original PDF integrity, complete manual verification checkboxes, and download `business_profile.json` or `meta_verification_checklist.md`.
