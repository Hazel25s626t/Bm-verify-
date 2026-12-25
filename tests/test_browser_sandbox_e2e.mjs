/**
 * v3.1.0 real-browser sandbox E2E (jsdom DOM + the REAL extension ES modules).
 * Run:  NODE_PATH=/tmp/sandbox-test/node_modules node tests/test_browser_sandbox_e2e.mjs
 * Needs the user's Udyam PDF at PDF_PATH (or UDYAM_PDF env). Never touches Meta/Facebook.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(HERE, "..", "chrome_extension");
const PDF_PATH = process.env.UDYAM_PDF || "/tmp/arena-coding-uploads/Print _ Udyam Registration Certificate (23).pdf";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

// In-memory storage for chrome.storage / localStorage stand-ins in Node.
const mem = {};
globalThis.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
};

const S = await import(path.join(EXT, "js/store.js"));
const EX = await import(path.join(EXT, "js/extractor.js"));
const V = await import(path.join(EXT, "js/validator.js"));

console.log("=== 1. Real Udyam PDF -> extraction (PDF.js, read-only) ===");
const pdfBuf = fs.readFileSync(PDF_PATH);
const pdfFile = new File([pdfBuf], path.basename(PDF_PATH), { type: "application/pdf" });
const extracted = await EX.extractUdyamFromPdfFile(pdfFile);
const f = extracted.extracted_fields;
check("metadata.page_count = 2", extracted.metadata.page_count === 2, JSON.stringify(extracted.metadata.page_count));
check("sha256 matches original file", extracted.metadata.sha256 === "7239d838aa9c7cf40b38a12d2f2d48ff48bc4a0b82956fbe26f7ba64c6c07613");
check("business_name = A J TRADERS", f.business_name === "A J TRADERS", f.business_name);
check("udyam number", f.udyam_registration_number === "UDYAM-UP-50-0250812", f.udyam_registration_number);
check("full multi-line address_line", f.address_line === "MISHRPUR CHAURAHA, RAJU GUPTA MARKET, MISHRPUR, BAKSHI KA TALAB, KURSI ROAD", f.address_line);
check("state = UTTAR PRADESH", f.state === "UTTAR PRADESH", f.state);
check("city = LUCKNOW", f.city_district === "LUCKNOW", f.city_district);
check("pin = 226026", f.pin_code === "226026", f.pin_code);
check("mobile = 9305314868", f.mobile_number === "9305314868", f.mobile_number);
check("nic_5_digit complete (wrapped 3 lines)", f.nic_5_digit === "47990 - Other retail sale not in stores, stalls or markets", f.nic_5_digit);
check("website not invented", f.website === "", f.website);

console.log("=== 2. Store ingest (import + phone formatter path) ===");
let st = S.buildInitialState();
st = await S.ingestPdfFile(st, extracted, { filename: pdfFile.name, size_bytes: pdfFile.size, sha256: extracted.metadata.sha256, pages: extracted.metadata.page_count, base64: "" });
const prof = S.toProfileDict(st);
check("profile business_name", prof.business_name === "A J TRADERS");
check("profile phone_intl +91", prof.phone_intl === "+919305314868", prof.phone_intl);
check("original_pdf.page_count stored", st.original_pdf.page_count === 2);
check("extraction notes carried", Array.isArray(st.extraction_notes) && st.extraction_notes.length >= 1);
const val = V.validateProfile ? V.validateProfile(prof) : null;
check("validator runs", val !== null);

console.log("=== 3. Business Info page in jsdom (Meta-like DOM) ===");
const html = `<!doctype html><html><body>
  <div id="top"><span>PAINT &amp; PINOT LTD</span> <span>ID: 2627501471006225</span>
    <div class="pf"><span>Primary Page: None</span></div>
    <div tabindex="0" id="portfolio-edit"><span>Edit portfolio</span></div>
  </div>
  <input placeholder="Search settings" id="settings-search">
  <section id="biz">
    <h2>Business details</h2>
    <div>Legal business name PAINT &amp; PINOT LTD</div>
    <div>Address 8,HASAN BAZAR / PIRO, INDIA 802203 / India</div>
    <div>Business phone +919625091838</div>
    <div>Website https://yopmail.com/</div>
    <div tabindex="0" id="biz-edit"><span>Edit</span></div>
  </section>
  <div id="drawer-host"></div>
</body></html>`;
const dom = new JSDOM(html, { url: "https://business.facebook.com/latest/settings/business_info?business_id=2627501471006225", runScripts: "outside-only", pretendToBeVisual: true });
const win = dom.window;
const doc = win.document;
const engineCode = fs.readFileSync(path.join(EXT, "js/meta_autofill_engine.js"), "utf8");
vm.runInContext(engineCode, vm.createContext(win) && dom.getInternalVMContext());
const ENG = win.BmVerifyAutofillEngine;
check("engine loaded in sandbox", Boolean(ENG && ENG.findBusinessDetailsEditButton));

const btn = ENG.findBusinessDetailsEditButton(doc);
check("Edit button = Business details Edit (not 'Edit portfolio')", btn && btn.id === "biz-edit", btn ? btn.id : "null");

const before = ENG.autofillVisibleFormFields(doc, st, { overwriteExisting: true });
check("no drawer -> honest needs_open_business_edit (not 'already filled')", before.status === "needs_open_business_edit" && !/already filled/i.test(before.message), before.status + " " + before.message);
check("diagnose says editor closed", ENG.diagnoseCurrentMetaPage(doc).editor_open === false);

// Simulate Meta React: clicking Edit opens an inline slide-over drawer (no role=dialog)
doc.getElementById("biz-edit").addEventListener("click", () => {
  const host = doc.getElementById("drawer-host");
  host.innerHTML = `<div class="drawer"><h3>Edit business details</h3>
    <label>Legal business name</label><div><input name="legal" value="PAINT &amp; PINOT LTD"></div>
    <label>Address line 1</label><div><input name="addr1" value=""></div>
    <label>Town / city</label><div><input name="city" value=""></div>
    <label>State / Province</label><div><input name="state" value="INDIA"></div>
    <label>Postal code</label><div><input name="pin" value=""></div>
    <label>Phone number</label><div><input name="phone" value="+919625091838"></div>
    <label>Website (optional)</label><div><input name="web" value="https://yopmail.com/"></div>
    <button>Save</button></div>`;
});
btn.click();
check("drawer opened after Edit", ENG.isBusinessDetailsEditorOpen(doc));
const scope = ENG.findBusinessDetailsEditScope(doc);
check("editor scope found inside drawer", scope && scope.classList.contains("drawer"));

const res = ENG.autofillVisibleFormFields(doc, st, { overwriteExisting: true, scope });
const val2 = (name) => doc.querySelector(`input[name="${name}"]`).value;
check("Legal name kept/filled", val2("legal") === "A J TRADERS", val2("legal"));
check("Address line 1 filled from PDF", val2("addr1") === "MISHRPUR CHAURAHA, RAJU GUPTA MARKET, MISHRPUR, BAKSHI KA TALAB, KURSI ROAD", val2("addr1"));
check("City filled", val2("city") === "LUCKNOW", val2("city"));
check("State is real state, not INDIA", val2("state") === "UTTAR PRADESH", val2("state"));
check("PIN filled", val2("pin") === "226026", val2("pin"));
check("Phone +91 filled (PDF mobile)", /919305314868$|^9305314868$/.test(val2("phone").replace(/\D/g, "")) && val2("phone").replace(/\D/g, "").endsWith("9305314868"), val2("phone"));
check("yopmail website cleared (no invented website)", val2("web") === "", val2("web"));
check("Settings search never touched", doc.getElementById("settings-search").value === "");
check("fill reported filled entries", res.filled.length >= 5, String(res.filled.length));
check("no false 'already filled' message", !/already filled/i.test(res.message), res.message);

console.log("=== 4. Stage-2 URL keeps business_id ===");
const u = ENG.buildMetaUrlPreservingBusinessId("https://business.facebook.com/latest/settings/security_center", "https://business.facebook.com/latest/settings/business_info?business_id=2627501471006225");
check("business_id preserved on Stage 2", u.includes("business_id=2627501471006225"), u);

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
