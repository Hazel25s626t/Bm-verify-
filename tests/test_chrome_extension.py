"""Automated tests for the Manifest V3 Chrome Extension (security, syntax,
client-side extractor/validator/editor logic via Node.js, and download endpoint).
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
    assert set(manifest["permissions"]) == {"storage", "sidePanel"}
    assert "content_scripts" not in manifest
    assert "host_permissions" not in manifest

    # Verify every referenced file exists
    assert (EXT_DIR / manifest["action"]["default_popup"]).exists()
    assert (EXT_DIR / manifest["side_panel"]["default_path"]).exists()
    assert (EXT_DIR / manifest["background"]["service_worker"]).exists()
    assert (EXT_DIR / manifest["icons"]["16"]).exists()
    assert (EXT_DIR / manifest["icons"]["48"]).exists()
    assert (EXT_DIR / manifest["icons"]["128"]).exists()
    assert (EXT_DIR / "vendor" / "pdf.min.mjs").exists()
    assert (EXT_DIR / "vendor" / "pdf.worker.min.mjs").exists()


def test_extension_js_modules_pass_syntax_and_logic_in_node() -> None:
    js_files = sorted((EXT_DIR / "js").glob("*.js")) + [EXT_DIR / "background.js"]
    for js_file in js_files:
        res = subprocess.run(["node", "--check", str(js_file)], capture_output=True, text=True, check=False)
        assert res.returncode == 0, f"Syntax error in {js_file}: {res.stderr}"

    # Execute core extension ES module logic directly in Node.js
    script = """
import assert from 'node:assert/strict';
import { extractUdyamFromText } from './chrome_extension/js/extractor.js';
import { buildInitialState, updateFieldInState, resetFieldToPdf, addCustomFieldToState, updateCustomFieldInState, deleteCustomFieldFromState } from './chrome_extension/js/store.js';
import { validateProfile } from './chrome_extension/js/validator.js';
import { buildMetaMappingGuide, buildMarkdownExport } from './chrome_extension/js/checklist.js';

const sampleText = `
भारत सरकार / GOVERNMENT OF INDIA
MINISTRY OF MICRO, SMALL AND MEDIUM ENTERPRISES
UDYAM REGISTRATION CERTIFICATE
1. UDYAM REGISTRATION NUMBER: UDYAM-BR-10-0012345
2. NAME OF ENTERPRISE: KUMAR ENTERPRISES
3. NAME OF PROPRIETOR / PROMOTER: RAVI KUMAR
4. OFFICIAL ADDRESS OF ENTERPRISE:
8, HASAN BAZAR, PIRO
BIHAR - 802203
5. MAJOR ACTIVITY: SERVICES
6. TYPE OF ENTERPRISE: MICRO
`;

const { extracted_fields } = extractUdyamFromText(sampleText);
assert.equal(extracted_fields.business_name, 'KUMAR ENTERPRISES');
assert.equal(extracted_fields.udyam_registration_number, 'UDYAM-BR-10-0012345');
assert.equal(extracted_fields.proprietor_name, 'RAVI KUMAR');
assert.equal(extracted_fields.city_district, 'PIRO');
assert.equal(extracted_fields.state, 'BIHAR');
assert.equal(extracted_fields.pin_code, '802203');
assert.equal(extracted_fields.website, '');
assert.equal(extracted_fields.mobile_number, '');

// Test manual add, edit, reset, custom fields, and validator guardrails
const st = buildInitialState();
st.original_pdf = { filename: 'udyam.pdf', sha256: 'a'.repeat(64), readable: true, hash_verified: true };
st.original_extracted = { ...extracted_fields };
for (const [k, v] of Object.entries(extracted_fields)) {
  if (st.fields[k]) {
    st.fields[k].value = v;
    st.fields[k].extracted_value = v;
    st.fields[k].source = v ? 'pdf' : 'missing';
  }
}

// Reject State='INDIA' and disposable website='https://yopmail.com/'
updateFieldInState(st, 'state', 'INDIA');
updateFieldInState(st, 'website', 'https://yopmail.com/');
updateFieldInState(st, 'mobile_number', '9625091838');
const badAudit = validateProfile(st);
assert.ok(badAudit.errors.some((e) => e.code === 'invalid_state_india'));
assert.ok(badAudit.errors.some((e) => e.code === 'invalid_or_missing_website'));

// Fix manually and verify pass
resetFieldToPdf(st, 'state');
assert.equal(st.fields.state.value, 'BIHAR');
assert.equal(st.fields.state.source, 'pdf');
updateFieldInState(st, 'website', 'https://kumarenterprises.in');
const cf = addCustomFieldToState(st, 'GSTIN', '10ABCDE1234F1Z5');
updateCustomFieldInState(st, cf.id, 'GST Number', '10ABCDE1234F1Z5');
assert.equal(st.custom_fields.length, 1);
deleteCustomFieldFromState(st, cf.id);
assert.equal(st.custom_fields.length, 0);

const goodAudit = validateProfile(st);
assert.equal(goodAudit.errors.length, 0);
assert.equal(goodAudit.is_valid, true);
const guide = buildMetaMappingGuide(st);
assert.equal(guide.step2_business_portfolio.url, 'https://business.facebook.com/latest/settings/business_info');
const md = buildMarkdownExport(st, goodAudit);
assert.ok(md.includes('KUMAR ENTERPRISES'));
assert.ok(md.includes('UDYAM-BR-10-0012345'));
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
        assert "bm-verify-chrome-extension/vendor/pdf.min.mjs" in names
        assert "bm-verify-chrome-extension/vendor/pdf.worker.min.mjs" in names

    app = create_app(data_dir=tmp_path / "data")
    client = app.test_client()
    assert client.get("/").status_code == 200
    assert client.get("/server-mode").status_code == 200
    dl = client.get("/downloads/bm-verify-chrome-extension.zip")
    assert dl.status_code == 200
    assert len(dl.data) > 100_000
