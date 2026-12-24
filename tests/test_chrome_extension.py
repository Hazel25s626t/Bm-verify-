"""Automated tests for the Manifest V3 Chrome Extension v2.1.0 (security, syntax,
official Udyam 2026 extractor, BM Verify Security Centre autofill fixes, All-in-One
unified UI verification, and download endpoints).
"""

from __future__ import annotations

import json
import subprocess
import zipfile
from pathlib import Path

from bm_verify.webapp import create_app

REPO_ROOT = Path(__file__).resolve().parent.parent
EXT_DIR = REPO_ROOT / "chrome_extension"
ZIP_PATH = REPO_ROOT / "downloads" / "bm-verify-chrome-extension.zip"


def test_manifest_v3_security_and_files() -> None:
    manifest_path = EXT_DIR / "manifest.json"
    assert manifest_path.exists()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    assert manifest["manifest_version"] == 3
    assert manifest["version"] == "2.1.0"
    assert set(manifest["permissions"]) == {"storage", "sidePanel", "activeTab", "scripting", "unlimitedStorage"}
    # Narrowly scoped ONLY to business.facebook.com — NEVER <all_urls> or wildcard facebook.com!
    assert manifest["host_permissions"] == ["https://business.facebook.com/*"]
    assert len(manifest["content_scripts"]) == 1
    assert manifest["content_scripts"][0]["matches"] == ["https://business.facebook.com/*"]
    assert "js/meta_autofill_engine.js" in manifest["content_scripts"][0]["js"]
    assert "js/content_meta_autofill.js" in manifest["content_scripts"][0]["js"]

    # Verify every referenced file exists
    assert (EXT_DIR / manifest["action"]["default_popup"]).exists()
    assert (EXT_DIR / manifest["side_panel"]["default_path"]).exists()
    assert (EXT_DIR / manifest["background"]["service_worker"]).exists()
    assert (EXT_DIR / manifest["icons"]["16"]).exists()
    assert (EXT_DIR / manifest["icons"]["48"]).exists()
    assert (EXT_DIR / manifest["icons"]["128"]).exists()
    assert (EXT_DIR / "vendor" / "pdf.min.mjs").exists()
    assert (EXT_DIR / "vendor" / "pdf.worker.min.mjs").exists()

    # Verify on-demand tab injection + persistent DOM host + unified all-in-one UI
    bg_src = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "chrome.scripting.executeScript" in bg_src
    assert "INJECT_OR_SHOW_PANEL_ACTIVE_TAB" in bg_src
    assert "<all_urls>" not in bg_src

    content_src = (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    assert "document.documentElement" in content_src
    assert "SHOW_PANEL_EXPANDED" in content_src
    assert "PING_PANEL" in content_src
    assert "setInterval(" in content_src  # self-healing watchdog

    idx_html = (EXT_DIR / "index.html").read_text(encoding="utf-8")
    assert "btn-inject-panel-now" in idx_html
    assert "btn-open-stage1" in idx_html
    assert "btn-open-stage2" in idx_html
    assert "panel-extract" not in idx_html  # no hidden tab-switcher panels!


def test_extension_js_modules_pass_syntax_and_logic_in_node() -> None:
    js_files = sorted((EXT_DIR / "js").glob("*.js")) + [EXT_DIR / "background.js"]
    for js_file in js_files:
        res = subprocess.run(["node", "--check", str(js_file)], capture_output=True, text=True, check=False)
        assert res.returncode == 0, f"Syntax error in {js_file}: {res.stderr}"

    # Execute core extension ES modules + autofill engine directly in Node.js
    script = """
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { extractUdyamFromText } from './chrome_extension/js/extractor.js';
import { buildInitialState, updateFieldInState, resetFieldToPdf, addCustomFieldToState, updateCustomFieldInState, deleteCustomFieldFromState } from './chrome_extension/js/store.js';
import { validateProfile } from './chrome_extension/js/validator.js';
import { buildMetaMappingGuide, buildMarkdownExport } from './chrome_extension/js/checklist.js';

const require = createRequire(import.meta.url);
const engine = require('./chrome_extension/js/meta_autofill_engine.js');

// 1. Test official 2026 Udyam certificate extraction (including 'OFFICAL ADDRESS' & visual rows)
const rawOfficial2026 = `
UDYAM REGISTRATION CERTIFICATE
UDYAM REGISTRATION
UDYAM-UP-50-0250812
NUMBER
NAME OF ENTERPRISE A J TRADERS
SNo. Classifcation Year Enterprise Type Classifcation Date
TYPE OF ENTERPRISE * 1 2026-27 Micro 13/04/2026
TRADING
MAJOR ACTIVITY
[For availing benefts of Priority Sector Lending(PSL) ONLY]
SOCIAL CATEGORY OF
ENTREPRENEUR OBC
OFFICAL ADDRESS OF
ENTERPRISE
DATE OF INCORPORATION / REGISTRATION OF 02/03/2021
ENTERPRISE
DATE OF COMMENCEMENT OF PRODUCTION/BUSINESS 02/03/2021
NATIONAL INDUSTRY CLASSIFICATION CODE(S)
DATE OF UDYAM
12/01/2026
REGISTRATION
1. District Industries
LUCKNOW ( UTTAR PRADESH )
Centre:
2. MSME-DFO: KANPUR ( UTTAR PRADESH )
`;

const visualOfficial2026 = `
UDYAM REGISTRATION | NUMBER UDYAM-UP-50-0250812
NAME OF ENTERPRISE A J TRADERS
TYPE OF ENTERPRISE * | 1 2026-27 Micro 13/04/2026
MAJOR ACTIVITY TRADING [For availing benefits of Priority Sector Lending(PSL) ONLY]
Flat/Door/Block No. | MISHRPUR CHAURAHA | Name of Premises/ Building | RAJU GUPTA MARKET
Village/Town MISHRPUR Block BAKSHI KA TALAB
OFFICAL ADDRESS OF | ENTERPRISE | Road/Street/Lane KURSI | ROAD City LUCKNOW
State UTTAR PRADESH District LUCKNOW , Pin 226026
Mobile 9305314868 Email: sample.traders@gmal.com
DATE OF UDYAM | REGISTRATION 12/01/2026
1. District Industries Centre: | LUCKNOW ( UTTAR PRADESH )
2. MSME-DFO: KANPUR ( UTTAR PRADESH )
`;

const { extracted_fields: ef } = extractUdyamFromText(rawOfficial2026, visualOfficial2026);
assert.equal(ef.business_name, 'A J TRADERS');
assert.equal(ef.udyam_registration_number, 'UDYAM-UP-50-0250812');
assert.equal(ef.enterprise_type, 'Micro');
assert.equal(ef.major_activity, 'TRADING');
assert.equal(ef.state, 'UTTAR PRADESH');
assert.equal(ef.city_district, 'LUCKNOW');
assert.equal(ef.pin_code, '226026');
assert.equal(ef.mobile_number, '9305314868');
assert.equal(ef.official_email, 'sample.traders@gmal.com');
assert.equal(ef.website, '');
assert.equal(ef.date_of_udyam_registration, '12/01/2026');

// 2. Test manual add/edit/reset/custom fields & validator guardrails
const st = buildInitialState();
st.mode = 'pdf';
st.original_pdf = { filename: 'udyam.pdf', sha256: 'a'.repeat(64), readable: true, hash_verified: true };
st.original_extracted = { ...ef };
for (const [k, v] of Object.entries(ef)) {
  if (st.fields[k]) {
    st.fields[k].value = v;
    st.fields[k].extracted_value = v;
    st.fields[k].source = v ? 'pdf' : 'missing';
  }
}
updateFieldInState(st, 'state', 'INDIA');
updateFieldInState(st, 'website', 'https://yopmail.com/');
assert.ok(validateProfile(st).errors.some((e) => e.code === 'invalid_state_india'));
assert.ok(validateProfile(st).errors.some((e) => e.code === 'invalid_or_missing_website'));
resetFieldToPdf(st, 'state');
assert.equal(st.fields.state.value, 'UTTAR PRADESH');
updateFieldInState(st, 'website', 'https://ajtraders.in');
const cf = addCustomFieldToState(st, 'GSTIN', '09ABCDE1234F1Z5');
updateCustomFieldInState(st, cf.id, 'GST Number', '09ABCDE1234F1Z5');
assert.equal(st.custom_fields.length, 1);
deleteCustomFieldFromState(st, cf.id);
assert.equal(st.custom_fields.length, 0);
assert.equal(validateProfile(st).is_valid, true);

// 3. Test 2-Stage Meta Autofill Engine + BM Verify Security Centre fixes
const ctxStage1 = engine.detectMetaPageContext('Business portfolio info Legal business name Street address Town/city State PIN code', 'https://business.facebook.com/latest/settings/business_info');
assert.equal(ctxStage1.stage, 1);
assert.equal(ctxStage1.type, 'business_portfolio_info');
assert.equal(ctxStage1.can_autofill, true);

// CRITICAL FIX: Generic 'Security check' text in Security Centre sidebar MUST NOT falsely block autofill!
const fakeSecurityDocNoOtp = {
  querySelector: () => null,
  location: { href: 'https://business.facebook.com/latest/settings/security_center' },
};
const ctxSecNoFalseBlock = engine.detectMetaPageContext('Security Centre Security Check Business Verification Start verification', 'https://business.facebook.com/latest/settings/security_center', fakeSecurityDocNoOtp);
assert.equal(ctxSecNoFalseBlock.stage, 2);
assert.equal(ctxSecNoFalseBlock.type, 'security_center');
assert.equal(ctxSecNoFalseBlock.must_stop_manual, false);
assert.equal(ctxSecNoFalseBlock.can_autofill, true);

// Real visible OTP input MUST stop autofill!
const fakeOtpEl = { disabled: false, readOnly: false, type: 'text', getAttribute: (k) => (k === 'autocomplete' ? 'one-time-code' : ''), closest: () => null };
const fakeDocWithOtp = {
  querySelector: (sel) => (String(sel).includes('one-time-code') ? fakeOtpEl : null),
  location: { href: 'https://business.facebook.com/latest/settings/security_center' },
};
const ctxRealOtp = engine.detectMetaPageContext('Enter the confirmation code We sent a code to +91 93053', 'https://business.facebook.com/latest/settings/security_center', fakeDocWithOtp);
assert.equal(ctxRealOtp.must_stop_manual, true);
assert.equal(ctxRealOtp.can_autofill, false);

const ctxStatus = engine.detectMetaPageContext('Not yet registered Registered', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxStatus.type, 'verification_status');
assert.equal(ctxStatus.stage, 2);

const ctxUpload = engine.detectMetaPageContext('Upload documents Verify legal business name certificate.jpg', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxUpload.type, 'document_upload');
assert.equal(ctxUpload.can_attach_pdf, true);
assert.equal(ctxUpload.has_screenshot_warning, true);

// Real CAPTCHA challenge MUST stop autofill
const ctxCaptcha = engine.detectMetaPageContext('Solve this captcha verify you are human', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxCaptcha.must_stop_manual, true);
assert.equal(ctxCaptcha.can_autofill, false);

// Field matching & guardrails
const flat = engine.flattenProfileForAutofill(st);
assert.equal(flat.phone_10digit, '9305314868');
assert.equal(flat.phone_intl, '+91 9305314868');

const mBiz = engine.matchProfileValueForFieldDescriptor({ label: 'Legal business name', type: 'text' }, flat);
assert.equal(mBiz.value, 'A J TRADERS');
const mState = engine.matchProfileValueForFieldDescriptor({ label: 'State/Province/Region', type: 'text' }, flat);
assert.equal(mState.value, 'UTTAR PRADESH');
const mPhone91 = engine.matchProfileValueForFieldDescriptor({ label: 'Phone number', hasAdjacentCountryCode91: true, type: 'tel' }, flat);
assert.equal(mPhone91.value, '9305314868');
const mPhoneIntl = engine.matchProfileValueForFieldDescriptor({ label: 'Business phone', hasAdjacentCountryCode91: false, type: 'tel' }, flat);
assert.equal(mPhoneIntl.value, '+91 9305314868');
const mReg = engine.matchProfileValueForFieldDescriptor({ label: 'Business Tax ID/Registration Number', type: 'text' }, flat);
assert.equal(mReg.value, 'UDYAM-UP-50-0250812');

// Sensitive OTP/Password fields MUST be skipped!
const mOtp = engine.matchProfileValueForFieldDescriptor({ label: 'Enter confirmation code (OTP)', type: 'text' }, flat);
assert.equal(mOtp.skipped_sensitive, true);
const mPwd = engine.matchProfileValueForFieldDescriptor({ label: 'Password', type: 'password' }, flat);
assert.equal(mPwd.skipped_sensitive, true);

// Deep label extraction (3 levels up in Meta Business Suite DOM when input has empty id/name/placeholder!)
const labelSpan = { textContent: 'State/Province/Region', contains: () => false };
const lvl1 = { textContent: 'State/Province/Region', querySelector: (s) => (s === 'span, div' ? labelSpan : null), parentElement: null };
const lvl2 = { textContent: 'State/Province/Region', querySelector: () => null, parentElement: lvl1 };
const lvl3 = { textContent: 'State/Province/Region', querySelector: () => null, parentElement: lvl2 };
lvl1.parentElement = lvl3;
const bareInput = { id: '', name: '', type: 'text', placeholder: '', getAttribute: () => '', previousElementSibling: null, closest: () => lvl2, parentElement: lvl2 };
const descDeep = engine.matchProfileValueForFieldDescriptor({
  label: 'State/Province/Region',
  placeholder: '',
  ariaLabel: '',
  name: '',
  id: '',
  nearbyText: '',
  type: bareInput.type,
}, flat);
assert.equal(descDeep.value, 'UTTAR PRADESH');

// Hidden <input type="file" style="display:none"> inside Meta Upload button MUST be found and attached!
globalThis.File = globalThis.File || class File { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts?.type; } };
globalThis.DataTransfer = globalThis.DataTransfer || class DataTransfer { constructor() { this._items = []; this.items = { add: (f) => this._items.push(f) }; } get files() { return this._items; } };
let attachedFiles = null;
const hiddenFileInput = {
  type: 'file',
  disabled: false,
  readOnly: false,
  style: { display: 'none' },
  closest: () => null,
  dispatchEvent: () => true,
  set files(v) { attachedFiles = v; },
  get files() { return attachedFiles; },
};
const uploadBtnEl = { innerText: 'Upload Document', textContent: 'Upload Document', disabled: false, getAttribute: () => '', closest: () => null };
const submitBtnEl = { innerText: 'Submit Verification', textContent: 'Submit Verification', disabled: false, getAttribute: () => '', closest: () => null };
const fakeUploadDoc = {
  body: { innerText: 'Upload documents Verify legal business name', querySelectorAll: (s) => (String(s).includes('file') ? [hiddenFileInput] : String(s).includes('button') ? [uploadBtnEl, submitBtnEl] : []) },
  querySelector: () => null,
  querySelectorAll: (s) => (String(s).includes('file') ? [hiddenFileInput] : String(s).includes('button') ? [uploadBtnEl, submitBtnEl] : []),
  location: { href: 'https://business.facebook.com/latest/settings/security_center' },
};
const tinyPdfB64 = Buffer.from('%PDF-1.4 sample').toString('base64');
const attachRes = engine.attachOriginalPdfToVisibleInput(fakeUploadDoc, { filename: 'udyam.pdf', base64: tinyPdfB64, sha256: 'abc' });
assert.equal(attachRes.attached, true);
assert.equal(attachRes.filename, 'udyam.pdf');

const detectedBtns = engine.findVisibleMetaButtons(fakeUploadDoc);
assert.equal(detectedBtns.length, 2);
assert.equal(detectedBtns.find((b) => b.text === 'Upload Document').is_final_submit, false);
assert.equal(detectedBtns.find((b) => b.text === 'Submit Verification').is_final_submit, true);

// Demo data MUST be refused for autofill!
const demoSt = buildInitialState();
demoSt.is_demo = true;
demoSt.fields.business_name.value = 'SAMPLE ENTERPRISES (DEMO ONLY)';
const fakeDoc = { querySelector: () => null, body: { innerText: '', querySelectorAll: () => [] }, location: { href: 'https://business.facebook.com/latest/settings/business_info' } };
const demoRes = engine.autofillVisibleFormFields(fakeDoc, demoSt);
assert.equal(demoRes.ok, false);
assert.equal(demoRes.guardrail_stopped, true);

console.log('NODE_EXTENSION_TESTS_OK');
"""
    res = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"Node test failed:\nSTDOUT: {res.stdout}\nSTDERR: {res.stderr}"
    assert "NODE_EXTENSION_TESTS_OK" in res.stdout


def test_extension_zip_and_webapp_download_routes(tmp_path: Path) -> None:
    assert ZIP_PATH.exists()
    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        names = set(zf.namelist())
        assert "bm-verify-chrome-extension/manifest.json" in names
        assert "bm-verify-chrome-extension/index.html" in names
        assert "bm-verify-chrome-extension/js/meta_autofill_engine.js" in names
        assert "bm-verify-chrome-extension/js/content_meta_autofill.js" in names
        assert "bm-verify-chrome-extension/vendor/pdf.min.mjs" in names
        assert "bm-verify-chrome-extension/vendor/pdf.worker.min.mjs" in names

    app = create_app(data_dir=tmp_path / "data")
    client = app.test_client()
    home_html = client.get("/").get_data(as_text=True)
    assert "btn-inject-panel-now" in home_html
    assert "btn-open-stage2" in home_html
    assert client.get("/server-mode").status_code == 200
    dl = client.get("/downloads/bm-verify-chrome-extension.zip")
    assert dl.status_code == 200
    assert len(dl.data) > 100_000
