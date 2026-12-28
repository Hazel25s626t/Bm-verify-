/**
 * Exhaustive DOM Simulation Test Suite for BM Verify Auto-Pilot v3.0.0.
 *
 * Simulates EVERY real Meta Business Suite & Security Centre BM Verify screen
 * observed across the 20 real user screenshots (01-32-00 through 01-36-51)
 * and verifies exact field overwriting, safe intermediate advancement, original
 * unmodified PDF attachment, and every safety guardrail (OTP pause/resume,
 * CAPTCHA pause, Final Submit human gate, demo block, strict host scope).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "..", "chrome_extension");

// Minimal, faithful DOM simulator supporting real Meta Business Suite patterns
function createFakeDOM(htmlBuilder, href = "https://business.facebook.com/latest/settings/business_info") {
  function makeEl(tag, attrs = {}, children = []) {
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: attrs.id || "",
      name: attrs.name || "",
      placeholder: attrs.placeholder || "",
      autocomplete: attrs.autocomplete || "",
      value: attrs.value || "",
      checked: Boolean(attrs.checked),
      disabled: Boolean(attrs.disabled),
      type: attrs.type || "",
      files: attrs.files || [],
      style: {},
      dataset: { ...(attrs.dataset || {}) },
      _attrs: { ...attrs },
      _listeners: {},
      _text: attrs.text || "",
      clickCount: 0,
      clicked: false,
      get innerText() {
        return (this._text ? [this._text] : []).concat(this.children.map((c) => c.innerText || c.textContent || "")).filter(Boolean).join(" ");
      },
      set innerText(v) { this._text = v; },
      get textContent() {
        return (this._text ? [this._text] : []).concat(this.children.map((c) => c.textContent || "")).filter(Boolean).join(" ");
      },
      set textContent(v) { this._text = v; },
      children: [],
      parentElement: null,
      getAttribute(k) { return this._attrs[k] ?? null; },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      matches(sel) { return matchesSelector(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      focus() { this._focused = true; },
      dispatchEvent(ev) {
        const list = this._listeners[ev.type] || [];
        for (const fn of list) fn(ev);
        if (ev.type === "input" && typeof this.oninput === "function") this.oninput(ev);
        if (ev.type === "change" && typeof this.onchange === "function") this.onchange(ev);
        return true;
      },
      addEventListener(t, fn) {
        this._listeners[t] = this._listeners[t] || [];
        this._listeners[t].push(fn);
      },
      scrollIntoView() { this._scrolled = true; },
      click() {
        this.clickCount += 1;
        this.clicked = true;
        if (this.type === "radio" || this.getAttribute("role") === "radio") {
          // Uncheck sibling radios with same name or role
          const p = this.parentElement || this;
          for (const sib of (p.children || [])) {
            if (sib !== this && sib.getAttribute("role") === "radio") sib._attrs["aria-checked"] = "false";
          }
          this._attrs["aria-checked"] = "true";
          this.checked = true;
        }
        if (typeof this.onclick === "function") this.onclick();
        this.dispatchEvent({ type: "click", target: this });
      },
      getBoundingClientRect() { return { top: 100, left: 100, width: 240, height: 36, bottom: 136, right: 340 }; },
    };
    for (const ch of children) {
      if (ch) {
        ch.parentElement = el;
        el.children.push(ch);
      }
    }
    return el;
  }

  function matchesSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    return String(sel)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .some((part) => {
        // Support simple compound selectors: tag, #id, .cls, [attr=val], [attr*=val i]
        const attrMatches = [...part.matchAll(/\[([a-zA-Z0-9_-]+)(?:([*^$]?=)(?:"([^"]*)"|'([^']*)'|([^\s\]"']+))(\s+i)?)?\]/g)];
        let rest = part.replace(/\[[^\]]*\]/g, "");
        for (const m of attrMatches) {
          const aName = m[1];
          const op = m[2];
          const aVal = m[3] ?? m[4] ?? m[5];
          const ci = Boolean(m[6]);
          const actual = el.getAttribute(aName);
          if (actual === null) return false;
          const lhs = ci ? actual.toLowerCase() : actual;
          const rhs = ci ? String(aVal).toLowerCase() : String(aVal);
          if (op === "=" && lhs !== rhs) return false;
          if (op === "*=" && !lhs.includes(rhs)) return false;
          if (op === "^=" && !lhs.startsWith(rhs)) return false;
          if (op === "$=" && !lhs.endsWith(rhs)) return false;
        }
        const idM = rest.match(/#([a-zA-Z0-9_-]+)/);
        if (idM) {
          if (el.getAttribute("id") !== idM[1]) return false;
          rest = rest.replace(idM[0], "");
        }
        const clsMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
        if (clsMatches.length) {
          const clsStr = el.getAttribute("class") || "";
          for (const cm of clsMatches) {
            if (!clsStr.split(/\s+/).includes(cm[1])) return false;
            rest = rest.replace(cm[0], "");
          }
        }
        rest = rest.trim();
        if (rest) {
          const tagM = rest.match(/^[a-zA-Z0-9_-]+$/);
          if (!tagM || el.tagName !== tagM[0].toUpperCase()) return false;
        }
        return true;
      });
  }

  const body = makeEl("body", {});
  const docEl = makeEl("html", {}, [body]);
  body.parentElement = docEl;
  const doc = {
    body,
    documentElement: docEl,
    location: { href },
    _activeElement: null,
    get activeElement() { return this._activeElement; },
    set activeElement(v) { this._activeElement = v; },
    getElementById(id) {
      return docEl.querySelectorAll("[id]").find((n) => n.getAttribute("id") === id) || null;
    },
    querySelector(sel) {
      if (sel === "h1, h2, h3, [role='heading'], [role='dialog']") {
        return docEl.querySelectorAll("h1, h2, h3, [role='heading'], [role='dialog']")[0] || null;
      }
      return docEl.querySelector(sel);
    },
    querySelectorAll(sel) {
      return docEl.querySelectorAll(sel);
    },
    createElement(tag) { return makeEl(tag); },
  };
  if (htmlBuilder) htmlBuilder({ makeEl, body, doc, docEl });
  return { doc, makeEl };
}

// Load engine scripts into a clean VM context
function loadEnginesInVM() {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    Blob,
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    Date,
    Math,
    RegExp,
    Array,
    Object,
    String,
    Boolean,
    Number,
    JSON,
    Uint8Array,
    DataTransfer: class DataTransfer {
      constructor() { this._files = []; }
      get items() { return { add: (f) => this._files.push(f) }; }
      get files() { return this._files; }
    },
    File: class File {
      constructor(parts, name, opts = {}) { this.parts = parts; this.name = name; this.type = opts.type || ""; }
    },
    KeyboardEvent: class KeyboardEvent {
      constructor(type, init) { this.type = type; Object.assign(this, init); }
    },
    Event: class Event {
      constructor(type, init) { this.type = type; Object.assign(this, init); }
    },
    MutationObserver: class MutationObserver { observe() {} disconnect() {} },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(EXT_DIR, "js", "meta_autofill_engine.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT_DIR, "js", "meta_autopilot_engine.js"), "utf8"), ctx);
  return { ctx, engine: sandbox.BmVerifyAutofillEngine, pilotMod: sandbox.BmVerifyAutopilotEngine };
}

function makeRealUdyamState(website = "https://ajtraders.in") {
  return {
    mode: "pdf",
    is_demo: false,
    original_pdf: { filename: "Print _ Udyam Registration Certificate (23).pdf", sha256: "7239d838aa9c", readable: true, hash_verified: true },
    fields: {
      business_name: { value: "A J TRADERS", source: "pdf" },
      udyam_registration_number: { value: "UDYAM-UP-50-0250812", source: "pdf" },
      business_address: { value: "MISHRPUR CHAURAHA, RAJU GUPTA MARKET, MISHRPUR, BAKSHI KA TALAB, KURSI ROAD, LUCKNOW, UTTAR PRADESH - 226026", source: "pdf" },
      address_line: { value: "MISHRPUR CHAURAHA, RAJU GUPTA MARKET, MISHRPUR, BAKSHI KA TALAB, KURSI ROAD", source: "pdf" },
      city_district: { value: "LUCKNOW", source: "pdf" },
      state: { value: "UTTAR PRADESH", source: "pdf" },
      pin_code: { value: "226026", source: "pdf" },
      mobile_number: { value: "9305314868", source: "pdf" },
      website: { value: website, source: website ? "manual_added" : "missing" },
      official_email: { value: "shubhamshubham74649@gmal.com", source: "pdf" },
      country: { value: "India", source: "fixed_rule" },
      business_type: { value: "Sole Proprietorship", source: "fixed_rule" },
    },
    pilot_config: {
      country: "India",
      business_type: "Sole Proprietorship",
      registration_status_choice: "Not yet registered",
      verification_method_choice: "Text message (SMS)",
      expected_portfolio_name: "",
      overwrite_mismatched_values: true,
      auto_advance_steps: true,
      auto_navigate_stage2: false,
    },
    workflow_progress: { stage1_business_info_saved: false },
  };
}

async function runTests() {
  const { engine, pilotMod } = loadEnginesInVM();
  const origSleep = engine.sleep;
  engine.sleep = async () => {}; // Instant deterministic test execution

  const state = makeRealUdyamState("https://ajtraders.in");
  const fakePdfPayload = { ok: true, filename: "Print _ Udyam Registration Certificate (23).pdf", sha256: "7239d838aa9c", base64: Buffer.from("%PDF-1.4 fake").toString("base64") };

  const makePilot = (doc, st, pdfPayload = fakePdfPayload) =>
    pilotMod.createAutopilotController({
      document: doc,
      sendBg: async (msg) => {
        if (msg.type === "GET_PROFILE_STATE") return { ok: true, state: st };
        if (msg.type === "GET_ORIGINAL_PDF_BASE64") return pdfPayload;
        if (msg.type === "MARK_STAGE1_SAVED") return { ok: true };
        return { ok: true };
      },
    });

  // TEST 1: Screenshot 01-32-00 — Stage 1 Business Info (TWO Edit buttons: Portfolio Name vs Business details!)
  {
    let portfolioEditClicked = false;
    let bizDetailsEditClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const title = makeEl("h1", { text: "PAINT & PINOT LTD" });
        const portEdit = makeEl("div", { role: "button", text: "Edit", "aria-label": "Edit portfolio name" });
        portEdit.onclick = () => { portfolioEditClicked = true; };
        const portRow = makeEl("div", { text: "PAINT & PINOT LTD Business portfolio ID: 2627501471006225" }, [portEdit]);

        const bizEdit = makeEl("div", { role: "button", text: "Edit", "aria-label": "Edit business details" });
        bizEdit.onclick = () => { bizDetailsEditClicked = true; };
        const bizDetailsSection = makeEl("div", { text: "Business details Legal business name Address Business phone Website State: INDIA Website: https://yopmail.com/" }, [bizEdit]);
        body.children.push(title, portRow, bizDetailsSection);
        body.innerText = "PAINT & PINOT LTD\nBusiness portfolio ID: 2627501471006225\nBusiness details\nLegal business name\nAddress\nBusiness phone\nWebsite\nState\nINDIA\nhttps://yopmail.com/";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    const res = await pilot.executeSingleStepNow();
    assert.equal(res.action, "clicked_business_info_edit", "Must click Business details -> Edit!");
    assert.equal(bizDetailsEditClicked, true, "Business details Edit MUST be clicked");
    assert.equal(portfolioEditClicked, false, "Portfolio Name Edit MUST NOT be clicked!");
    console.log("✓ Test 1 PASS: Stage 1 Business Info targets exact 'Business details -> Edit' (never Portfolio Name Edit)");
  }

  // TEST 2: Stage 1 Business Info Edit Modal — Overwrites stale INDIA & yopmail.com + clicks Save
  {
    const bizInp = { value: "OLD WRONG NAME", style: {}, _listeners: {} };
    const streetInp = { value: "", style: {}, _listeners: {} };
    const cityInp = { value: "", style: {}, _listeners: {} };
    const stateInp = { value: "INDIA", style: {}, _listeners: {} };
    const pinInp = { value: "", style: {}, _listeners: {} };
    const phoneInp = { value: "", style: {}, _listeners: {} };
    const webInp = { value: "https://yopmail.com/", style: {}, _listeners: {} };
    const saveBtn = { clicked: false, click() { this.clicked = true; }, scrollIntoView() {} };

    const { doc, makeEl } = createFakeDOM(
      ({ makeEl, body }) => {
        const dialog = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address City State PIN code Business phone Website" });
        const l1 = makeEl("label", { for: "i1", text: "Legal business name" });
        const i1 = makeEl("input", { id: "i1", value: "OLD WRONG NAME" });
        const l2 = makeEl("label", { for: "i2", text: "Street address" });
        const i2 = makeEl("input", { id: "i2" });
        const l3 = makeEl("label", { for: "i3", text: "Town / city" });
        const i3 = makeEl("input", { id: "i3" });
        const l4 = makeEl("label", { for: "i4", text: "State / Province / Region" });
        const i4 = makeEl("input", { id: "i4", value: "INDIA" });
        const l5 = makeEl("label", { for: "i5", text: "PIN code" });
        const i5 = makeEl("input", { id: "i5" });
        const l6 = makeEl("label", { for: "i6", text: "Business phone" });
        const i6 = makeEl("input", { id: "i6", value: "+91 9305314868" });
        const l7 = makeEl("label", { for: "i7", text: "Website" });
        const i7 = makeEl("input", { id: "i7", value: "https://yopmail.com/" });
        const sBtn = makeEl("div", { role: "button", text: "Save" });
        sBtn.click = () => { saveBtn.clicked = true; };
        dialog.children.push(l1, i1, l2, i2, l3, i3, l4, i4, l5, i5, l6, i6, l7, i7, sBtn);
        body.children.push(dialog);
        body.innerText = "Edit business details Legal business name Street address Town / city State / Province / Region PIN code Business phone Website";
        body.textContent = body.innerText;
        // Expose refs
        bizInp._el = i1; streetInp._el = i2; cityInp._el = i3; stateInp._el = i4; pinInp._el = i5; phoneInp._el = i6; webInp._el = i7;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(bizInp._el.value, "A J TRADERS");
    assert.equal(streetInp._el.value, "MISHRPUR CHAURAHA, RAJU GUPTA MARKET, MISHRPUR, BAKSHI KA TALAB, KURSI ROAD");
    assert.equal(cityInp._el.value, "LUCKNOW");
    assert.equal(stateInp._el.value, "UTTAR PRADESH", "Must overwrite stale 'INDIA' with 'UTTAR PRADESH'!");
    assert.equal(pinInp._el.value, "226026");
    assert.equal(phoneInp._el.value, "9305314868");
    assert.equal(webInp._el.value, "https://ajtraders.in", "Must overwrite stale 'yopmail.com' with genuine HTTPS website!");
    assert.equal(saveBtn.clicked, true, "Must click Save after filling Business Info modal!");
    console.log("✓ Test 2 PASS: Stage 1 Edit Modal overwrites stale INDIA & yopmail.com with genuine Udyam details + clicks Save");
  }

  // TEST 3: Screenshot 01-33-22 — Security Centre -> Click 'Start verification'
  {
    let started = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const h = makeEl("h1", { text: "Security Center" });
        const card = makeEl("div", { text: "Business Verification Couldn't be verified" });
        const btn = makeEl("div", { role: "button", text: "Start verification" });
        btn.click = () => { started = true; };
        body.children.push(h, card, btn);
        body.innerText = "Security Center Business Verification Couldn't be verified Start verification";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const res = await pilot.executeSingleStepNow();
    assert.equal(res.action, "clicked_start_verification");
    assert.equal(started, true);
    console.log("✓ Test 3 PASS: Security Centre clicks 'Start verification'");
  }

  // TEST 4: Screenshot 01-33-36 — Welcome modal -> Click 'Get started'
  {
    let gsClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Verify PAINT & PINOT LTD What's involved: Verify business details Confirm your connection Upload documents" });
        const btn = makeEl("div", { role: "button", text: "Get started" });
        btn.click = () => { gsClicked = true; };
        dlg.children.push(btn);
        body.children.push(dlg);
        body.innerText = "Verify PAINT & PINOT LTD What's involved: Get started";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const res = await pilot.executeSingleStepNow();
    assert.equal(res.action, "clicked_get_started");
    assert.equal(gsClicked, true);
    console.log("✓ Test 4 PASS: BM Verify Welcome modal clicks 'Get started'");
  }

  // TEST 5: Screenshot 01-33-43 — Select a country -> India -> Next
  {
    let nextClicked = false;
    let indiaClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select a country Let us know the location of the organization you're verifying." });
        const trigger = makeEl("div", { role: "combobox", "aria-label": "Country", text: "Select..." });
        const menu = makeEl("div", { role: "listbox" });
        const optIndia = makeEl("div", { role: "option", text: "India" });
        optIndia.click = () => { indiaClicked = true; trigger.innerText = "India"; trigger.textContent = "India"; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        menu.children.push(optIndia);
        dlg.children.push(trigger, menu, nextBtn);
        body.children.push(dlg);
        body.innerText = "Select a country Let us know the location of the organization you're verifying.";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(indiaClicked, true, "Must select 'India'");
    assert.equal(nextClicked, true, "Must click 'Next' after selecting India");
    console.log("✓ Test 5 PASS: Select a country auto-selects 'India' & clicks 'Next'");
  }

  // TEST 6: Screenshot 01-33-49 — Select your business type -> Sole Proprietorship -> Next
  {
    let propClicked = false;
    let nextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select your business type What type of business is this?" });
        const radGroup = makeEl("div", {});
        const rProp = makeEl("div", { role: "radio", "aria-label": "Sole Proprietorship – An unincorporated business owned by one individual.", text: "Sole Proprietorship" });
        rProp.click = () => { propClicked = true; rProp._attrs["aria-checked"] = "true"; };
        const rCorp = makeEl("div", { role: "radio", "aria-label": "Corporation", text: "Corporation" });
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        radGroup.children.push(rProp, rCorp);
        dlg.children.push(radGroup, nextBtn);
        body.children.push(dlg);
        body.innerText = "Select your business type What type of business is this? Sole Proprietorship Corporation";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(propClicked, true);
    assert.equal(nextClicked, true);
    console.log("✓ Test 6 PASS: Business Type selects 'Sole Proprietorship' & clicks 'Next'");
  }

  // TEST 7: Screenshot 01-33-54 — Is your business officially registered?
  // Dashboard choice explicitly 'Not yet registered' -> wahi radio tap, Next (purana branch ab bhi covered)
  {
    let regClicked = false;
    let notRegClicked = false;
    let nextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select your business type Is your business officially registered?" });
        const radGroup = makeEl("div", {});
        const rReg = makeEl("div", { role: "radio", "aria-label": "Registered My business is registered in my country", text: "Registered" });
        rReg.click = () => { regClicked = true; rReg._attrs["aria-checked"] = "true"; };
        const rNot = makeEl("div", { role: "radio", "aria-label": "Not yet registered", text: "Not yet registered" });
        rNot.click = () => { notRegClicked = true; rNot._attrs["aria-checked"] = "true"; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        radGroup.children.push(rReg, rNot);
        dlg.children.push(radGroup, nextBtn);
        body.children.push(dlg);
        body.innerText = "Select your business type Is your business officially registered? Registered Not yet registered";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(notRegClicked, true, "Dashboard choice 'Not yet registered': must click that radio");
    assert.equal(regClicked, false, "Must NOT click 'Registered' when dashboard choice is 'Not yet registered'");
    assert.equal(nextClicked, true);
    console.log("✓ Test 7 PASS: Registration Status follows dashboard choice 'Not yet registered' (not 'Registered') & clicks 'Next'");
  }

  // TEST 8: Screenshot 01-34-37 — Add business details (Identity) -> Tax ID & Business Name -> Next
  {
    let taxEl, nameEl, nextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Add business details Business details" });
        const l1 = makeEl("label", { for: "tx", text: "Business Tax ID/Registration Number" });
        taxEl = makeEl("input", { id: "tx", value: "WRONG123" });
        const l2 = makeEl("label", { for: "nm", text: "Business name" });
        nameEl = makeEl("input", { id: "nm", value: "PAINT & PINOT LTD" });
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        dlg.children.push(l1, taxEl, l2, nameEl, nextBtn);
        body.children.push(dlg);
        body.innerText = "Add business details Business details Business Tax ID/Registration Number Business name Alternative business name";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(taxEl.value, "UDYAM-UP-50-0250812");
    assert.equal(nameEl.value, "A J TRADERS");
    assert.equal(nextClicked, true);
    console.log("✓ Test 8 PASS: BM Verify Identity overwrites Tax ID (UDYAM-UP-50-0250812) & Business Name (A J TRADERS) + clicks 'Next'");
  }

  // TEST 9: Screenshot 01-34-44 — Add business details (Address) -> Street, City, State (replaces INDIA), PIN -> Next
  {
    let stEl, cityEl, pinEl, streetEl, nextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Add business details Address" });
        const l1 = makeEl("label", { for: "a1", text: "Street address" });
        streetEl = makeEl("input", { id: "a1", value: "" });
        const l2 = makeEl("label", { for: "a2", text: "Town / city" });
        cityEl = makeEl("input", { id: "a2", value: "" });
        const l3 = makeEl("label", { for: "a3", text: "State/Province/Region" });
        stEl = makeEl("input", { id: "a3", value: "INDIA" });
        const l4 = makeEl("label", { for: "a4", text: "PIN code" });
        pinEl = makeEl("input", { id: "a4", value: "" });
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        dlg.children.push(l1, streetEl, l2, cityEl, l3, stEl, l4, pinEl, nextBtn);
        body.children.push(dlg);
        body.innerText = "Add business details Address Street address Town / city State/Province/Region PIN code";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(streetEl.value, "MISHRPUR CHAURAHA, RAJU GUPTA MARKET, MISHRPUR, BAKSHI KA TALAB, KURSI ROAD");
    assert.equal(cityEl.value, "LUCKNOW");
    assert.equal(stEl.value, "UTTAR PRADESH");
    assert.equal(pinEl.value, "226026");
    assert.equal(nextClicked, true);
    console.log("✓ Test 9 PASS: BM Verify Address fills Street, City, State (replaces INDIA -> UTTAR PRADESH), PIN + clicks 'Next'");
  }

  // TEST 10: Screenshot 01-34-51 — Add business details (Contact) -> +91 Phone & Website (replaces yopmail.com) -> Next
  // PLUS test missing website guard (NEVER fabricates!)
  {
    let phEl, webEl, nextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Add business details Contact information" });
        const l1 = makeEl("label", { for: "p1", text: "Phone number" });
        phEl = makeEl("input", { id: "p1", value: "" });
        const l2 = makeEl("label", { for: "w1", text: "Website" });
        webEl = makeEl("input", { id: "w1", value: "https://yopmail.com/" });
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        dlg.children.push(l1, phEl, l2, webEl, nextBtn);
        body.children.push(dlg);
        body.innerText = "Add business details Contact information +91 Phone number Website";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(phEl.value, "9305314868");
    assert.equal(webEl.value, "https://ajtraders.in");
    assert.equal(nextClicked, true);

    // Missing website (not printed on Udyam PDF): v3.2.27 user rule — clear
    // yopmail.com aur business name ("A J TRADERS") se carrd slug derive
    // karo; TAP NEXT. Sirf Meta ke isi screen par bounce karne par pause.
    const noWebState = makeRealUdyamState("");
    webEl.value = "https://yopmail.com/";
    nextClicked = false;
    const pilot2 = makePilot(doc, noWebState);
    await pilot2.executeSingleStepNow();
    assert.equal(webEl.value, "https://ajtraders.carrd.co", "Must clear yopmail.com and derive business-name carrd website when PDF website is blank (user rule v3.2.27)");
    assert.equal(nextClicked, true, "Must tap Next on the mobile-number step even when the website is blank (not on the Udyam PDF)");
    assert.notEqual(pilot2.getSnapshot().mode, "paused", "First blank-website visit must not pause");
    nextClicked = false;
    const res3 = await pilot2.executeSingleStepNow();
    assert.equal(res3.missing_website, true, "Must pause honestly if Meta bounces back requiring a website");
    assert.equal(pilot2.getSnapshot().mode, "paused");
    assert.equal(nextClicked, false, "Must not loop-tap Next after Meta bounces back");
    console.log("✓ Test 10 PASS: Contact info overwrites yopmail.com with genuine HTTPS URL; blank PDF website derives business-name carrd slug, taps Next once, pauses only if Meta bounces back");
  }

  // TEST 11: Screenshot 01-35-46 — Select your business -> 'My business isn't listed' -> Next
  {
    let notListedClicked = false;
    let nextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select your business We found the following from public records: TAXABLE E-FILLING SERVICES" });
        const radGroup = makeEl("div", {});
        const rWrong = makeEl("div", { role: "radio", "aria-label": "TAXABLE E-FILLING SERVICES", text: "TAXABLE E-FILLING SERVICES" });
        const rNot = makeEl("div", { role: "radio", "aria-label": "My business isn't listed", text: "My business isn't listed" });
        rNot.click = () => { notListedClicked = true; rNot._attrs["aria-checked"] = "true"; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        radGroup.children.push(rWrong, rNot);
        dlg.children.push(radGroup, nextBtn);
        body.children.push(dlg);
        body.innerText = "Select your business We found the following from public records TAXABLE E-FILLING SERVICES My business isn't listed";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(notListedClicked, true, "Must select 'My business isn't listed' when public records don't match A J TRADERS!");
    assert.equal(nextClicked, true);
    console.log("✓ Test 11 PASS: Select your business picks 'My business isn't listed' instead of unrelated public record");
  }

  // TEST 12: Screenshot 01-35-54 — Verify with a document and connection check -> Text message (SMS) -> Next
  {
    let smsClicked = false;
    let nextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Verify with a document and connection check Choose a method below:" });
        const radGroup = makeEl("div", {});
        const rSms = makeEl("div", { role: "radio", "aria-label": "Text message (SMS)", text: "Text message (SMS)" });
        rSms.click = () => { smsClicked = true; rSms._attrs["aria-checked"] = "true"; };
        const rEmail = makeEl("div", { role: "radio", "aria-label": "Email", text: "Email" });
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        radGroup.children.push(rSms, rEmail);
        dlg.children.push(radGroup, nextBtn);
        body.children.push(dlg);
        body.innerText = "Verify with a document and connection check Choose a method below Text message (SMS) Email Phone call WhatsApp message Domain verification";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(smsClicked, true);
    assert.equal(nextClicked, true);
    console.log("✓ Test 12 PASS: Verification Method selects 'Text message (SMS)' & clicks 'Next'");
  }

  // TEST 13: Screenshot 01-36-04 & 01-36-20 — Upload Documents: warn on .jpg screenshot, select UDYAM dropdown, attach original .pdf!
  {
    let udyamOptClicked = false;
    let uploadedFileName = "";
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Upload documents Verify legal business name" });
        const lbl = makeEl("label", { for: "dt", text: "Select a document type" });
        const combo = makeEl("div", { role: "combobox", id: "dt", "aria-label": "Select a document type", text: "Select..." });
        const listbox = makeEl("div", { role: "listbox" });
        const optUdyam = makeEl("div", { role: "option", text: "UDYAM Registration Certificate (MSME) (Recommended)" });
        optUdyam.click = () => { udyamOptClicked = true; combo.innerText = optUdyam.innerText; combo.textContent = optUdyam.innerText; };
        const fileInp = makeEl("input", { type: "file", accept: "application/pdf,image/*" });
        fileInp.dispatchEvent = (ev) => {
          if (ev.type === "change" && fileInp.files && fileInp.files[0]) uploadedFileName = fileInp.files[0].name;
        };
        const upBtn = makeEl("div", { role: "button", text: "Upload" });
        listbox.children.push(optUdyam);
        dlg.children.push(lbl, combo, listbox, fileInp, upBtn);
        body.children.push(dlg);
        body.innerText = "Upload documents Verify legal business name Select a document type Upload";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(udyamOptClicked, true, "Must select 'UDYAM Registration Certificate (MSME)'");
    assert.equal(uploadedFileName, "Print _ Udyam Registration Certificate (23).pdf", "Must attach original unmodified .pdf!");

    // Also verify screenshot (.jpg) warning stops premature advance
    doc.body.innerText += " attached_photo.jpg";
    doc.body.textContent = doc.body.innerText;
    const rWarn = await pilot.executeSingleStepNow();
    assert.equal(rWarn.screenshot_warning, true, "Must warn when a .jpg screenshot is attached in Meta!");
    console.log("✓ Test 13 PASS: Upload Documents selects 'UDYAM Registration Certificate (MSME)', attaches original .pdf & warns on .jpg screenshot");
  }

  // TEST 13b: Screenshots 01-36-04 + 01-36-20 — TWO upload areas sharing the same
  // "Select a document type" placeholder. Zone-scoped dropdowns must set UDYAM in
  // area 1 and Business Registration in area 2, the PDF must land in BOTH hidden
  // file inputs, the "Upload" picker bars must NOT be clicked, then Next.
  {
    let udyamOptClicked = false, bizRegOptClicked = false, up1Clicked = false, up2Clicked = false, nextClicked = false;
    let attachedName1 = "", attachedName2 = "";
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const title = makeEl("div", { text: "Upload documents" });
        const heading1 = makeEl("div", { text: "Verify legal business name" });
        const combo1 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optUdyam = makeEl("div", { role: "option", text: "UDYAM Registration Certificate (MSME) Recommended" });
        optUdyam.click = () => { udyamOptClicked = true; combo1.innerText = optUdyam.innerText; combo1.textContent = optUdyam.innerText; };
        const list1 = makeEl("div", { role: "listbox" }, [optUdyam]);
        const inp1 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp1.dispatchEvent = (ev) => { if (ev.type === "change" && inp1.files && inp1.files[0]) attachedName1 = inp1.files[0].name; };
        const up1 = makeEl("div", { role: "button", text: "Upload" });
        up1.click = () => { up1Clicked = true; };
        const zone1 = makeEl("div", {}, [heading1, combo1, list1, inp1, up1]);

        const heading2 = makeEl("div", { text: "Verify phone number" });
        const combo2 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optBizReg = makeEl("div", { role: "option", text: "Business Registration or License Document" });
        optBizReg.click = () => { bizRegOptClicked = true; combo2.innerText = optBizReg.innerText; combo2.textContent = optBizReg.innerText; };
        const list2 = makeEl("div", { role: "listbox" }, [optBizReg]);
        const inp2 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp2.dispatchEvent = (ev) => { if (ev.type === "change" && inp2.files && inp2.files[0]) attachedName2 = inp2.files[0].name; };
        const up2 = makeEl("div", { role: "button", text: "Upload" });
        up2.click = () => { up2Clicked = true; };
        const zone2 = makeEl("div", {}, [heading2, combo2, list2, inp2, up2]);

        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        const dlg = makeEl("div", { role: "dialog" }, [title, zone1, zone2, nextBtn]);
        body.children.push(dlg);
        body.innerText = "Upload documents Verify legal business name Select a document type Upload Verify phone number Select a document type Upload Back Next";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r = await pilot.executeSingleStepNow();
    assert.equal(udyamOptClicked, true, "Zone 1 (legal name) must select UDYAM Registration Certificate (MSME)");
    assert.equal(bizRegOptClicked, true, "Zone 2 (phone) must select Business Registration or License Document");
    assert.equal(attachedName1, "Print _ Udyam Registration Certificate (23).pdf", "Zone 1 hidden file input must receive the original PDF");
    assert.equal(attachedName2, "Print _ Udyam Registration Certificate (23).pdf", "Zone 2 hidden file input must receive the same original PDF");
    assert.equal(up1Clicked, false, "Must NOT click the Upload file-picker bar (area 1)");
    assert.equal(up2Clicked, false, "Must NOT click the Upload file-picker bar (area 2)");
    assert.equal(nextClicked, true, "Next must be clicked once both areas show the PDF");
    assert.equal(r.attached_all_zones, true);
    console.log("✓ Test 13b PASS: Two-zone upload — zone-scoped UDYAM/Business-Reg dropdowns, PDF in BOTH inputs, Upload bars untouched, Next clicked");
  }

  // TEST 13c: Screenshot 01-36-20 — area 1 already shows an attached .jpg screenshot
  // with a trash/remove button. Auto-Pilot must remove that preview, attach the
  // original PDF to both areas, and advance (no screenshot deadlock).
  {
    let trashClicked = false, nextClicked = false;
    let attachedName1 = "", attachedName2 = "";
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const title = makeEl("div", { text: "Upload documents" });
        const heading1 = makeEl("div", { text: "Verify legal business name" });
        const combo1 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optUdyam = makeEl("div", { role: "option", text: "UDYAM Registration Certificate (MSME) Recommended" });
        optUdyam.click = () => { combo1.innerText = optUdyam.innerText; combo1.textContent = optUdyam.innerText; };
        const list1 = makeEl("div", { role: "listbox" }, [optUdyam]);
        const fileNameEl = makeEl("div", { text: "Screenshot_2026-12-25-01-36-20_photo.jpg" });
        const trashBtn = makeEl("button", { "aria-label": "Remove file" });
        trashBtn.click = () => { trashClicked = true; fileNameEl.innerText = ""; fileNameEl.textContent = ""; };
        const preview = makeEl("div", {}, [fileNameEl, trashBtn]);
        const inp1 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp1.dispatchEvent = (ev) => { if (ev.type === "change" && inp1.files && inp1.files[0]) attachedName1 = inp1.files[0].name; };
        const zone1 = makeEl("div", {}, [heading1, combo1, list1, preview, inp1]);

        const heading2 = makeEl("div", { text: "Verify phone number" });
        const combo2 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optBizReg = makeEl("div", { role: "option", text: "Business Registration or License Document" });
        optBizReg.click = () => { combo2.innerText = optBizReg.innerText; combo2.textContent = optBizReg.innerText; };
        const list2 = makeEl("div", { role: "listbox" }, [optBizReg]);
        const inp2 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp2.dispatchEvent = (ev) => { if (ev.type === "change" && inp2.files && inp2.files[0]) attachedName2 = inp2.files[0].name; };
        const zone2 = makeEl("div", {}, [heading2, combo2, list2, inp2]);

        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        const dlg = makeEl("div", { role: "dialog" }, [title, zone1, zone2, nextBtn]);
        body.children.push(dlg);
        // NOTE: no `body.textContent = body.innerText` here — the fake DOM setter
        // would bake a stale snapshot (incl. the .jpg filename) into body text
        // forever, unlike a real browser's live text after trash removal.
        body.innerText = "Upload documents Verify legal business name Select a document type Verify phone number Select a document type Back Next";
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r = await pilot.executeSingleStepNow();
    assert.equal(trashClicked, true, "Must click the preview trash/remove button for the attached .jpg screenshot");
    assert.equal(attachedName1, "Print _ Udyam Registration Certificate (23).pdf", "Zone 1 must receive the original PDF after screenshot removal");
    assert.equal(attachedName2, "Print _ Udyam Registration Certificate (23).pdf", "Zone 2 must receive the original PDF");
    assert.equal(r.screenshot_warning, undefined, "Must not deadlock on the removed screenshot");
    assert.equal(nextClicked, true, "Next must be clicked after both areas show the PDF");
    console.log("✓ Test 13c PASS: Attached .jpg screenshot preview removed via trash button, original PDF attached to both areas, Next clicked");
  }

  // TEST 14: Screenshot 01-36-37 (Send text) + Screenshot 01-36-51 (OTP HARD PAUSE & AUTO-RESUME) + CAPTCHA GUARD
  {
    let sendTextClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Confirm phone number +91 9305314868" });
        const btn = makeEl("div", { role: "button", text: "Send text" });
        btn.click = () => { sendTextClicked = true; };
        dlg.children.push(btn);
        body.children.push(dlg);
        body.innerText = "Confirm phone number IN+91 9305314868 Send text";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(sendTextClicked, true, "Must click 'Send text' when phone matches Udyam mobile 9305314868");

    // Now Meta transitions to Screenshot 01-36-51: Enter confirmation code (OTP) -> HARD PAUSE!
    doc.body.children = [];
    doc.body.innerText = "Enter confirmation code Confirmation code 6-digit code sent to +91 9305314868 Resend code Next";
    doc.body.textContent = doc.body.innerText;
    const otpRes = await pilot.executeSingleStepNow();
    assert.equal(otpRes.paused_for_manual, true, "Must HARD PAUSE on OTP screen!");
    assert.equal(pilot.getSnapshot().mode, "paused_for_manual");

    // Simulate user finishing OTP -> Meta moves to Review & Submit -> Auto-Pilot resumes & hits HARD HUMAN APPROVAL GATE!
    let submitClicked = false;
    const { doc: doc2 } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Review your information Submit for review Submit verification" });
        const subBtn = makeEl("div", { role: "button", text: "Submit verification" });
        subBtn.click = () => { submitClicked = true; };
        dlg.children.push(subBtn);
        body.children.push(dlg);
        body.innerText = "Review your information Submit for review Submit verification";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    // Before explicit approval, clicking normal step MUST NOT click Submit!
    const reviewRes = await pilotMod.createAutopilotController({
      document: doc2,
      sendBg: async () => ({ ok: true, state }),
    }).executeSingleStepNow();
    assert.equal(reviewRes.awaiting_submit_approval, true, "Must stop at Final Review & Approval Gate!");
    assert.equal(submitClicked, false, "MUST NEVER auto-click final Submit without explicit user approval!");

    // Only when user explicitly calls approveAndClickFinalSubmit() does it click Submit!
    const pilotApprove = pilotMod.createAutopilotController({
      document: doc2,
      sendBg: async () => ({ ok: true, state }),
    });
    const appRes = await pilotApprove.approveAndClickFinalSubmit();
    assert.equal(appRes.ok, true);
    assert.equal(submitClicked, true);
    console.log("✓ Test 14 PASS: Confirm Phone -> Send text -> OTP Hard Pause -> Final Review Gate (no auto-submit!) -> Explicit Approval works");
  }

  // TEST 15: CAPTCHA hard pause & Demo data hard block & Manifest security scope
  {
    const { doc } = createFakeDOM(
      ({ body }) => {
        body.innerText = "Security check Please solve this reCAPTCHA to continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const capRes = await pilot.executeSingleStepNow();
    assert.equal(capRes.paused_for_manual, true, "Must hard-pause on CAPTCHA!");

    const demoState = { ...makeRealUdyamState("https://ajtraders.in"), is_demo: true };
    const { doc: docBI } = createFakeDOM(({ body }) => { body.innerText = "Business details Edit"; body.textContent = body.innerText; });
    const pilotDemo = makePilot(docBI, demoState);
    const demoRes = await pilotDemo.executeSingleStepNow();
    assert.equal(demoRes.reason, "demo_blocked", "Must refuse to automate Meta with demo data!");

    const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
    assert.equal(manifest.version, "3.2.29");
    assert.deepEqual(manifest.host_permissions, ["https://business.facebook.com/*", "https://adsmanager.facebook.com/*", "https://www.facebook.com/*", "https://graph.facebook.com/*"]);
    assert.ok(!manifest.host_permissions.includes("<all_urls>"), "Must NOT request <all_urls>");
    console.log("✓ Test 15 PASS: CAPTCHA hard-pause, Demo data blocked, Manifest v3.2.29 strictly scoped to business.facebook.com");
  }


  // TEST 16: Security Centre — BM-verification STATUS feature removed (user report):
  //          even when page text contains "verified", a visible Continue button WINS
  {
    let continueClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const contBtn = makeEl("div", { role: "button", text: "Continue" });
        contBtn.click = () => { continueClicked = true; };
        body.children.push(contBtn); contBtn.parentElement = body;
        body.innerText = "Security Centre Business Verification Verified Your business is verified";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r = await pilot.executeSingleStepNow();
    assert.equal(continueClicked, true, "Visible Continue must be tapped even if page text says 'verified' somewhere (status guessing removed)");
    assert.equal(r.action, "clicked_continue_verification");
    assert.notEqual(pilot.getSnapshot().mode, "completed_stage2", "Must NOT falsely show Submitted-to-Meta from page text");
    console.log("✓ Test 16 PASS: no status guessing — visible Continue button tapped despite 'verified' page text");
  }

  // TEST 17: Security Centre 'Pending submission' -> Continue resumes; no button -> honest wait, no fake status
  {
    let continueClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const contBtn = makeEl("div", { role: "button", text: "Continue" });
        contBtn.click = () => { continueClicked = true; };
        body.children.push(contBtn); contBtn.parentElement = body;
        body.innerText = "Security Centre Business Verification Pending submission Continue your verification";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r = await pilot.executeSingleStepNow();
    assert.equal(continueClicked, true, "Must click 'Continue' to resume a Pending submission verification");
    assert.equal(r.action, "clicked_continue_verification");

    const { doc: doc2 } = createFakeDOM(
      ({ body }) => {
        body.innerText = "Security Centre Business Verification Pending review Submitted for review";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot2 = makePilot(doc2, state);
    const r2 = await pilot2.executeSingleStepNow();
    assert.equal(r2.ok, false, "With no primary button on screen, pilot must not invent a submitted/verified status");
    assert.equal(r2.reason, "no_primary_button");
    assert.notEqual(pilot2.getSnapshot().mode, "completed_stage2");
    console.log("✓ Test 17 PASS: 'Pending submission' resumes via Continue; no button -> honest 'no_primary_button', no fake Submitted status");
  }

  // TEST 28: Security Centre primary-blue-button priority — Resume/Proceed/other blue labels work;
  //          Cancel never tapped; disabled (loading) Continue is retried until Meta enables it
  {
    // (a) "Resume verification" wins over Cancel, despite 'verified' text on page
    let resumeClicked = false, cancelClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const resumeBtn = makeEl("button", { text: "Resume verification", class: "primary" });
        resumeBtn.click = () => { resumeClicked = true; };
        const cancelBtn = makeEl("button", { text: "Cancel" });
        cancelBtn.click = () => { cancelClicked = true; };
        body.children.push(cancelBtn, resumeBtn);
        cancelBtn.parentElement = body; resumeBtn.parentElement = body;
        body.innerText = "Security Centre Business Verification Your business is verified Cancel Resume verification";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const ra = await pilot.executeSingleStepNow();
    assert.equal(resumeClicked, true, "Must tap the primary 'Resume verification' blue button");
    assert.equal(cancelClicked, false, "Must never tap Cancel");
    assert.equal(ra.button_text, "Resume verification");

    // (b) Unknown blue primary label ("Proceed", primary class) also works
    let proceedClicked = false;
    const { doc: docB } = createFakeDOM(
      ({ makeEl, body }) => {
        const goBtn = makeEl("button", { text: "Proceed", class: "btn primary" });
        goBtn.click = () => { proceedClicked = true; };
        body.children.push(goBtn); goBtn.parentElement = body;
        body.innerText = "Security Centre Business Verification";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilotB = makePilot(docB, state);
    const rb = await pilotB.executeSingleStepNow();
    assert.equal(proceedClicked, true, "Any other primary blue button must be tapped too");
    assert.equal(rb.action, "clicked_primary_button");

    // (c) Continue present but disabled while Meta loads (skeleton sheet) -> retry until enabled
    let loadingContinueClicked = false;
    const { doc: docC } = createFakeDOM(
      ({ makeEl, body }) => {
        const contBtn = makeEl("button", { text: "Continue" });
        // Disabled for the first reads, then Meta "finishes loading" and enables it.
        // (Getter-based because the harness stubs ENGINE.sleep to instant, so a
        // real setTimeout would never fire between retry attempts.)
        let disabledReads = 0;
        Object.defineProperty(contBtn, "disabled", {
          configurable: true,
          get() { disabledReads += 1; return disabledReads <= 3; },
        });
        contBtn.click = () => { loadingContinueClicked = true; };
        body.children.push(contBtn); contBtn.parentElement = body;
        body.innerText = "Security Centre Business Verification";
        body.textContent = body.innerText;

      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilotC = makePilot(docC, state);
    const rc = await pilotC.executeSingleStepNow();
    assert.equal(loadingContinueClicked, true, "Disabled-while-loading Continue must be retried until Meta enables it, not abandoned");
    assert.equal(rc.action, "clicked_continue_verification");
    console.log("✓ Test 28 PASS: Resume/Proceed/other blue buttons tapped, Cancel untouched, loading-disabled Continue retried until enabled");
  }

  // TEST 18: Country step — Next stays disabled briefly after India selection (React settle) -> retry taps it
  {
    let nextClicked = false;
    let indiaClicked = false;
    let enabledReads = 0;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select a country Let us know the location of the organization you're verifying." });
        const trigger = makeEl("div", { role: "combobox", "aria-label": "Country", text: "Select..." });
        const menu = makeEl("div", { role: "listbox" });
        const optIndia = makeEl("div", { role: "option", text: "India" });
        optIndia.click = () => { indiaClicked = true; trigger.innerText = "India"; trigger.textContent = "India"; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        // Disabled until India is chosen, then still disabled for 2 reads
        // (simulates Meta React state settling slower than a single 320ms wait).
        Object.defineProperty(nextBtn, "disabled", {
          configurable: true,
          get() {
            if (!indiaClicked) return true;
            enabledReads += 1;
            return enabledReads <= 2;
          },
        });
        nextBtn.click = () => { nextClicked = true; };
        menu.children.push(optIndia);
        dlg.children.push(trigger, menu, nextBtn);
        body.children.push(dlg);
        body.innerText = "Select a country Let us know the location of the organization you're verifying.";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(indiaClicked, true, "Must select 'India'");
    assert.equal(nextClicked, true, "Must RETRY and click 'Next' once Meta enables it (not stop at India selection)");
    console.log("✓ Test 18 PASS: Country=India then Next tapped after retry (no stop at India selection)");
  }

  // TEST 19: Stage 1.5 WhatsApp creation dialog — business name, Professional Services, Display name only, phone, Next;
  //          then the accounts list shows the account -> WhatsApp stage completes
  {
    let dnEl, anEl, phEl, catClicked = false, dispOnlyClicked = false, nextClicked = false, dlgRef = null, bodyRef = null;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        bodyRef = body;
        const dlg = makeEl("div", { role: "dialog", text: "Create WhatsApp Business account" });
        dlgRef = dlg;
        const l1 = makeEl("label", { for: "dn", text: "Display name" });
        dnEl = makeEl("input", { id: "dn", value: "" });
        const l2 = makeEl("label", { for: "an", text: "WhatsApp Business Account Name" });
        anEl = makeEl("input", { id: "an", value: "" });
        const l3 = makeEl("label", { for: "ph", text: "Phone number" });
        phEl = makeEl("input", { id: "ph", value: "" });
        const catTrig = makeEl("div", { role: "combobox", "aria-label": "Category", text: "Select category" });
        const catMenu = makeEl("div", { role: "listbox" });
        const catOpt = makeEl("div", { role: "option", text: "Professional Services" });
        catOpt.click = () => { catClicked = true; catTrig.innerText = "Professional Services"; catTrig.textContent = "Professional Services"; };
        catMenu.children.push(catOpt);
        const dispOnly = makeEl("div", { role: "radio", "aria-label": "Display name only", text: "Display name only" });
        dispOnly.click = () => { dispOnlyClicked = true; dispOnly._attrs["aria-checked"] = "true"; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        dlg.children.push(l1, dnEl, l2, anEl, l3, phEl, catTrig, catMenu, dispOnly, nextBtn);
        body.children.push(dlg);
        body.innerText = "WhatsApp accounts Create WhatsApp Business account Display name WhatsApp Business Account Name Phone number Category Professional Services Display name only Next";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(dnEl.value, "A J TRADERS", "WhatsApp Display name must be the business name from the Udyam PDF");
    assert.equal(anEl.value, "A J TRADERS", "WhatsApp Business Account Name must be the business name from the Udyam PDF");
    assert.equal(phEl.value, "9305314868", "WhatsApp phone must be the genuine Udyam mobile number");
    assert.equal(catClicked, true, "Must select 'Professional Services' category");
    assert.equal(dispOnlyClicked, true, "Must select 'Display name only' when Meta offers it");
    assert.equal(nextClicked, true, "Must tap Next/Create after filling WhatsApp creation");

    // Meta returns to the accounts list showing the new account -> stage completes.
    bodyRef.children = bodyRef.children.filter((c) => c !== dlgRef);
    bodyRef.innerText = "WhatsApp accounts A J TRADERS +91 9305314868 Connected Active";
    bodyRef.textContent = bodyRef.innerText;
    const r2 = await pilot.executeSingleStepNow();
    assert.equal(r2.whatsapp_done, true, "Must recognise the created WhatsApp account on the list page");
    const logText = pilot.getSnapshot().logs.map((l) => l.text).join(" | ");
    assert.ok(logText.includes("is now created/listed in Meta"), "Must log WhatsApp account ready");
    console.log("✓ Test 19 PASS: WhatsApp account created with business name + Professional Services + Display name only, then Stage 1.5 completes");
  }

  // TEST 20: Full run — Stage 1 Save in running_full heads to WhatsApp creation next (before Stage 2)
  {
    let saveClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dialog = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address" });
        const l1 = makeEl("label", { for: "i1", text: "Legal business name" });
        const i1 = makeEl("input", { id: "i1", value: "OLD WRONG NAME" });
        const l2 = makeEl("label", { for: "i2", text: "Street address" });
        const i2 = makeEl("input", { id: "i2", value: "" });
        const sBtn = makeEl("div", { role: "button", text: "Save" });
        sBtn.click = () => { saveClicked = true; };
        dialog.children.push(l1, i1, l2, i2, sBtn);
        body.children.push(dialog);
        body.innerText = "Edit business details Legal business name Street address";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const st20 = makeRealUdyamState("https://ajtraders.in");
    st20.pilot_config = { ...st20.pilot_config, auto_navigate_stage2: true, create_whatsapp_before_verify: true };
    const pilot = makePilot(doc, st20);
    pilot.startPilot("running_full");
    let headedToWhatsApp = false;
    for (let i = 0; i < 60 && !headedToWhatsApp; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const logText = pilot.getSnapshot().logs.map((l) => l.text).join(" | ");
      headedToWhatsApp = logText.includes("creating your WhatsApp Business account");
    }
    pilot.stopPilot();
    assert.equal(saveClicked, true, "Stage 1 Save must be clicked in full run");
    assert.equal(headedToWhatsApp, true, "Full run must head to WhatsApp creation after Stage 1, before Stage 2 BM verification");
    console.log("✓ Test 20 PASS: Full run goes Stage 1 (Business Info) -> WhatsApp creation -> (then) Stage 2 BM verification");
  }


  // TEST 21: WhatsApp wizard EXACT screenshot flow — "+ Add" -> "Create a new WhatsApp account"
  //          -> Details (display name = business, Category already Professional Services) -> Next
  //          -> "Use a display name only" -> Continue -> Messaging account -> Finish -> done
  {
    let bodyRef = null, mkEl = null;
    let addClicked = false, createNewClicked = false, linkClicked = false;
    let dnEl = null, detailsNextClicked = false;
    let dispOnlyClicked = false, addNumberClicked = false, continueClicked = false, backClicked1 = false;
    let anEl = null, finishClicked = false, setUpLaterClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        bodyRef = body;
        mkEl = makeEl;
        const addBtn = makeEl("div", { role: "button", text: "+ Add" });
        addBtn.click = () => { addClicked = true; };
        body.children.push(addBtn);
        body.innerText = "WhatsApp accounts +1 555-626-0855 Test Number Search by phone number";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=123"
    );
    const pilot = makePilot(doc, state);

    // Step 1: accounts list -> tap "+ Add"
    await pilot.executeSingleStepNow();
    assert.equal(addClicked, true, "Must tap the '+ Add' button on WhatsApp accounts page");

    // Step 2: "Choose an account setup option" -> Create a new (never Link)
    const setScreen = (dlgChildren, dlgText, bodyText) => {
      const dlg = mkEl("div", { role: "dialog", text: dlgText }, dlgChildren);
      bodyRef.children = [dlg];
      dlg.parentElement = bodyRef;
      bodyRef.innerText = bodyText;
      bodyRef.textContent = bodyText;
      return dlg;
    };
    const mk = (tag, attrs, children) => mkEl(tag, attrs, children);

    // -- Chooser screen --
    {
      const titleSpan = mk("span", { text: "Create a new WhatsApp account" });
      titleSpan.click = () => { createNewClicked = true; };
      const subSpan = mk("span", { text: "Create an account to connect to the WhatsApp Business Platform" });
      const rowCreate = mk("div", {}, [titleSpan, subSpan]);
      const linkTitle = mk("span", { text: "Link a WhatsApp Business account" });
      linkTitle.click = () => { linkClicked = true; };
      const rowLink = mk("div", {}, [linkTitle, mk("span", { text: "Use an account to manage your WhatsApp Business app" })]);
      setScreen([rowCreate, rowLink], "Choose an account setup option", "WhatsApp accounts Choose an account setup option Create a new WhatsApp account Link a WhatsApp Business account");
    }
    await pilot.executeSingleStepNow();
    assert.equal(createNewClicked, true, "Must tap 'Create a new WhatsApp account' row");
    assert.equal(linkClicked, false, "Must NEVER tap 'Link a WhatsApp Business account'");

    // -- Details screen --
    {
      const l1 = mk("label", { for: "dn", text: "WhatsApp Business display name" });
      dnEl = mk("input", { id: "dn", value: "PAINT & PINOT LTD" });
      const catTrig = mk("div", { role: "combobox", "aria-label": "Category", text: "Professional Services" });
      const tzTrig = mk("div", { role: "combobox", "aria-label": "Time zone", text: "(GMT+05:30) Asia/Kolkata" });
      const nextBtn = mk("div", { role: "button", text: "Next" });
      nextBtn.click = () => { detailsNextClicked = true; };
      setScreen([l1, dnEl, catTrig, tzTrig, nextBtn], "Create your WhatsApp profile Details Phone number Phone verification Messaging account",
        "Create your WhatsApp profile WhatsApp Business display name Category Professional Services Time zone (GMT+05:30) Asia/Kolkata Next");
    }
    await pilot.executeSingleStepNow();
    assert.equal(dnEl.value, "PAINT & PINOT LTD", "Pre-filled display name must NOT be edited (Facebook provides it — user instruction v3.2.23); only Category is selected");
    assert.ok(pilot.getSnapshot().logs.map((l) => l.text).join(" | ").includes("Category = Professional Services"), "Category already Professional Services must be recognised");
    assert.equal(detailsNextClicked, true, "Must tap Next on the Details step");

    // -- Choose the number: display name only --
    {
      const dispOnly = mk("div", { role: "radio", "aria-label": "Use a display name only", text: "Use a display name only Send messages on WhatsApp where people only see a display name in the chat." });
      dispOnly.click = () => { dispOnlyClicked = true; dispOnly._attrs["aria-checked"] = "true"; };
      const addNum = mk("div", { role: "radio", "aria-label": "Add a new number", text: "Add a new number Verification is required." });
      addNum.click = () => { addNumberClicked = true; };
      const backBtn = mk("div", { role: "button", text: "Back" });
      backBtn.click = () => { backClicked1 = true; };
      const contBtn = mk("div", { role: "button", text: "Continue" });
      contBtn.click = () => { continueClicked = true; };
      setScreen([dispOnly, addNum, backBtn, contBtn], "Choose the number you would like to use",
        "Details Phone number Choose the number you would like to use Use a display name only Add a new number Verification is required. Back Continue");
    }
    await pilot.executeSingleStepNow();
    assert.equal(dispOnlyClicked, true, "Must select 'Use a display name only'");
    assert.equal(addNumberClicked, false, "Must NOT select 'Add a new number' (display-name-only path)");
    assert.equal(continueClicked, true, "Must tap Continue after choosing display name only");
    assert.equal(backClicked1, false, "Must not tap Back");

    // -- Messaging account: account name + Finish --
    {
      const l1 = mk("label", { for: "an", text: "Account name" });
      anEl = mk("input", { id: "an", value: "PAINT & PINOT LTD" });
      const tzTrig = mk("div", { role: "combobox", "aria-label": "Time zone", text: "(GMT+05:30) Asia/Kolkata" });
      const laterBtn = mk("div", { role: "button", text: "Set up later" });
      laterBtn.click = () => { setUpLaterClicked = true; };
      const backBtn = mk("div", { role: "button", text: "Back" });
      const finBtn = mk("div", { role: "button", text: "Finish" });
      finBtn.click = () => { finishClicked = true; };
      setScreen([l1, anEl, tzTrig, laterBtn, backBtn, finBtn], "Create a new Messaging account Account name Time zone",
        "Details Phone number Messaging account Create a new Messaging account Account name PAINT & PINOT LTD Time zone Set up later Back Finish");
    }
    await pilot.executeSingleStepNow();
    assert.equal(anEl.value, "A J TRADERS", "Messaging Account name must be the Udyam business name");
    assert.equal(finishClicked, true, "Must tap Finish to create the WhatsApp account");
    assert.equal(setUpLaterClicked, false, "Must not tap 'Set up later'");

    // -- Back on the accounts list (display-name-only account, no phone shown) -> stage completes --
    bodyRef.children = [];
    bodyRef.innerText = "WhatsApp accounts A J TRADERS Display name only";
    bodyRef.textContent = bodyRef.innerText;
    const rDone = await pilot.executeSingleStepNow();
    assert.equal(rDone.whatsapp_done, true, "Must complete the WhatsApp stage after Finish (even with no phone number listed)");
    console.log("✓ Test 21 PASS: WhatsApp wizard screenshot flow — '+ Add' → Create new → Details (pre-filled name kept, Professional Services) → Display name only → Finish → done");
  }

  // TEST 22: Stage 1 editor auto-open — icon-only Edit button on a long Business details card
  //          (old ancestor-text-length scoring failed here; heading-anchored finder must click the RIGHT Edit)
  {
    let portfolioEditClicked = false, bizEditClicked = false, saveClicked = false;
    let bizNameInput = null, streetInput = null;
    const { doc, body: body22 } = (() => {
      let savedBody = null;
      const res = createFakeDOM(
        ({ makeEl, body }) => {
          savedBody = body;
          const header = makeEl("div", { text: "Settings" });
          const searchInp = makeEl("input", { id: "settings-search", value: "" });
          header.children.push(searchInp); searchInp.parentElement = header;
          const portCard = makeEl("div", { text: "Business portfolio" });
          const portSummary = makeEl("div", { text: "Business portfolio info Shubham Ltd Business portfolio ID: 4100204523607478 Primary Page: None" });
          const portEdit = makeEl("button", { "aria-label": "Edit portfolio name", text: "Edit" });
          portEdit.click = () => { portfolioEditClicked = true; };
          portCard.children.push(portSummary, portEdit); portSummary.parentElement = portCard; portEdit.parentElement = portCard;
          const bizCard = makeEl("div", {});
          const heading = makeEl("span", { text: "Business details" });
          const longSummaryText = "Legal name of business RAMVIR TRADERS Address WARDS INDIA Country India Business phone +91 Website https://example.com Tax ID UDYAM-BR-38-0078223 " + "Office notes line with genuine address words and contact details. ".repeat(30);
          const summary = makeEl("div", { text: longSummaryText });
          const svgIcon = makeEl("svg", {});
          const bizEdit = makeEl("button", { "aria-label": "Edit business details" }, [svgIcon]);
          bizEdit.click = () => { bizEditClicked = true; };
          bizCard.children.push(heading, summary, bizEdit);
          heading.parentElement = bizCard; summary.parentElement = bizCard; bizEdit.parentElement = bizCard;
          body.children.push(header, portCard, bizCard);
          header.parentElement = body; portCard.parentElement = body; bizCard.parentElement = body;
          body.innerText = "Settings Business portfolio info Business details Legal name of business Address Country Business phone Website";
          body.textContent = body.innerText;
          // Keep builders for phase 2 via closure stash on body
          body._mk22 = makeEl;
        },
        "https://business.facebook.com/latest/settings/business_info"
      );
      return { doc: res.doc, body: savedBody };
    })();
    const pilot = makePilot(doc, state);
    const r1 = await pilot.executeSingleStepNow();
    assert.equal(r1.action, "clicked_business_info_edit", "Must auto-open the Business details editor (heading-anchored Edit)");
    assert.equal(bizEditClicked, true, "Must click the Business details Edit (icon) button");
    assert.equal(portfolioEditClicked, false, "Must NEVER click the Portfolio name Edit button");

    // Phase 2: editor dialog now open -> fills + saves automatically
    {
      const makeEl = body22._mk22;
      const dialog = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address" });
      const l1 = makeEl("label", { for: "bi1", text: "Legal business name" });
      bizNameInput = makeEl("input", { id: "bi1", value: "OLD WRONG NAME" });
      const l2 = makeEl("label", { for: "bi2", text: "Street address" });
      streetInput = makeEl("input", { id: "bi2", value: "" });
      const sBtn = makeEl("div", { role: "button", text: "Save" });
      sBtn.click = () => { saveClicked = true; };
      dialog.children.push(l1, bizNameInput, l2, streetInput, sBtn);
      [l1, bizNameInput, l2, streetInput, sBtn].forEach((c) => { c.parentElement = dialog; });
      body22.children.push(dialog); dialog.parentElement = body22;
      body22.innerText = "Edit business details Legal business name Street address Save";
      body22.textContent = body22.innerText;
    }
    await pilot.executeSingleStepNow();
    assert.equal(bizNameInput.value, "A J TRADERS", "After auto-opening, editor must fill Legal business name");
    assert.equal(streetInput.value, "MISHRPUR CHAURAHA, RAJU GUPTA MARKET, MISHRPUR, BAKSHI KA TALAB, KURSI ROAD", "After auto-opening, editor must fill Street address");
    assert.equal(saveClicked, true, "After auto-opening, editor must Save automatically");
    console.log("✓ Test 22 PASS: Business Info editor auto-opens via heading-anchored icon Edit, then fills & saves (no manual tap needed)");
  }

  // TEST 23: BM Verify Country is a SELECTION list — scroll the list and tap the India row (no typing)
  {
    let indiaClicked = false, nextClicked = false, optAttached = false;
    let triggerEl = null, searchEl = null;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select a country Let us know the location of the organization you're verifying." });
        const lbl = makeEl("div", { text: "Country" });
        triggerEl = makeEl("div", { role: "combobox", "aria-label": "Country", text: "Select a country" });
        const menuBox = makeEl("div", {});
        searchEl = makeEl("input", { placeholder: "Search countries", value: "" });
        const listDiv = makeEl("div", {});
        const optA = makeEl("div", { role: "radio", text: "Afghanistan" });
        const optIndia = makeEl("div", { role: "radio", text: "India" });
        optIndia.click = () => { indiaClicked = true; triggerEl.innerText = "India"; triggerEl.textContent = "India"; };
        listDiv.children.push(optA); optA.parentElement = listDiv;
        menuBox.children.push(searchEl, listDiv);
        searchEl.parentElement = menuBox; listDiv.parentElement = menuBox;
        // Virtualised scrollable list: India row only enters the DOM after scrolling down
        let st = 0;
        Object.defineProperty(menuBox, "scrollHeight", { value: 2400, configurable: true });
        Object.defineProperty(menuBox, "clientHeight", { value: 300, configurable: true });
        Object.defineProperty(menuBox, "scrollTop", {
          configurable: true,
          get() { return st; },
          set(v) {
            st = v;
            if (v >= 600 && !optAttached) {
              optAttached = true;
              optIndia.parentElement = listDiv;
              listDiv.children.push(optIndia);
            }
          },
        });
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked = true; };
        dlg.children.push(lbl, triggerEl, menuBox, nextBtn);
        [lbl, triggerEl, menuBox, nextBtn].forEach((c) => { c.parentElement = dlg; });
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "Select a country Let us know the location of the organization you're verifying. Country Afghanistan Next";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(indiaClicked, true, "Must scroll the Country list and tap the India row (selection method)");
    assert.equal(nextClicked, true, "Must tap Next after selecting India from the list");
    assert.equal(searchEl.value, "", "Must NOT type into the country search/field (selection method only)");

    // Already-selected with floating label "Country India" -> Next without reopening the list
    triggerEl.innerText = "Country India"; triggerEl.textContent = "Country India";
    const clicksAfterFirst = triggerEl.clickCount;
    await pilot.executeSingleStepNow();
    assert.equal(triggerEl.clickCount, clicksAfterFirst, "Must not reopen the Country list when India is already showing");
    console.log("✓ Test 23 PASS: Country selected by scrolling the list and tapping India row; already-India recognised without reopening");
  }

  // TEST 24: Stage 1 editor Country dropdown — tap India row from the selection list, then Save
  {
    let indiaClicked = false, usaClicked = false, saveClicked = false;
    let trigEl = null, legalEl = null;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address Country" });
        const l1 = makeEl("label", { for: "ci1", text: "Legal business name" });
        legalEl = makeEl("input", { id: "ci1", value: "OLD NAME" });
        const l2 = makeEl("label", { for: "ci2", text: "Street address" });
        const stEl = makeEl("input", { id: "ci2", value: "" });
        const clbl = makeEl("div", { text: "Country" });
        trigEl = makeEl("div", { role: "combobox", "aria-label": "Country", text: "Select a country" });
        const menu = makeEl("div", { role: "listbox" });
        const optIndia = makeEl("div", { role: "option", text: "India" });
        optIndia.click = () => { indiaClicked = true; trigEl.innerText = "India"; trigEl.textContent = "India"; };
        const optUsa = makeEl("div", { role: "option", text: "United States" });
        optUsa.click = () => { usaClicked = true; };
        menu.children.push(optIndia, optUsa); optIndia.parentElement = menu; optUsa.parentElement = menu;
        const sBtn = makeEl("div", { role: "button", text: "Save" });
        sBtn.click = () => { saveClicked = true; };
        dlg.children.push(l1, legalEl, l2, stEl, clbl, trigEl, menu, sBtn);
        [l1, legalEl, l2, stEl, clbl, trigEl, menu, sBtn].forEach((c) => { c.parentElement = dlg; });
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "Edit business details Legal business name Street address Country India United States Save";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(indiaClicked, true, "Stage 1 editor must tap the India row in the Country selection list");
    assert.equal(usaClicked, false, "Must not select any other country");
    assert.equal(legalEl.value, "A J TRADERS", "Stage 1 editor must still fill the business name");
    assert.equal(saveClicked, true, "Stage 1 editor must Save after country selection");
    console.log("✓ Test 24 PASS: Stage 1 editor Country selected from the list (India row tapped), then saved");
  }


  // TEST 25: Buttons are tapped with a random human delay (0.2–1.0s), never instantly
  {
    let gsClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Verify A J TRADERS What's involved: Verify business details Confirm your connection Upload documents" });
        const btn = makeEl("div", { role: "button", text: "Get started" });
        btn.click = () => { gsClicked = true; };
        dlg.children.push(btn); btn.parentElement = dlg;
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "Verify A J TRADERS What's involved: Get started";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const slept = [];
    const prevSleep = engine.sleep;
    engine.sleep = async (ms) => { slept.push(ms); };
    try {
      const pilot = makePilot(doc, state);
      await pilot.executeSingleStepNow();
    } finally {
      engine.sleep = prevSleep;
    }
    assert.equal(gsClicked, true, "Button must still be tapped after the delay");
    assert.ok(
      slept.some((ms) => ms >= 200 && ms <= 1000),
      `Expected a random 200-1000ms human tap delay before clicking, got sleeps=${JSON.stringify(slept)}`
    );
    console.log("✓ Test 25 PASS: button taps wait a random 0.2–1.0s human delay (never instant); phone fields take 10-digit only (Test 2 prefill)");
  }


  // TEST 26: Standalone WhatsApp mode (popup/panel button) — works on WhatsApp accounts page,
  //          and clearly redirects guidance on any other page (never hijacks other flows)
  {
    const pollFor = async (fn, tries = 60) => {
      for (let i = 0; i < tries; i++) {
        if (fn()) return true;
        await new Promise((r) => setTimeout(r, 15));
      }
      return fn();
    };
    let addClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const addBtn = makeEl("div", { role: "button", text: "+ Add" });
        addBtn.click = () => { addClicked = true; };
        body.children.push(addBtn); addBtn.parentElement = body;
        body.innerText = "WhatsApp accounts +1 555-626-0855 Test Number Search by phone number";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=123"
    );
    const pilot = makePilot(doc, state);
    pilot.startPilot("running_whatsapp");
    assert.ok(await pollFor(() => addClicked), "Standalone WhatsApp mode must tap '+ Add' on the WhatsApp accounts page");
    pilot.stopPilot();

    const { doc: docB } = createFakeDOM(
      ({ body }) => {
        body.innerText = "Business portfolio info Business details Legal name of business Address Country INDIA";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilotB = makePilot(docB, state);
    pilotB.startPilot("running_whatsapp");
    const guided = await pollFor(() =>
      pilotB.getSnapshot().logs.map((l) => l.text).join(" | ").includes("WhatsApp accounts page khol rahe hain")
    );
    assert.ok(guided, "WhatsApp mode on Business Info page must auto-navigate to WhatsApp accounts (no stall)");
    pilotB.stopPilot();
    console.log("✓ Test 26 PASS: standalone 💬 WhatsApp mode starts creation on the accounts page and auto-navigates from Business Info page");
  }

  // TEST 27: Pencil Edit button with NO aria-label (svg icon only) is still auto-tapped
  {
    let portfolioEditClicked = false, bizEditClicked = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const header = makeEl("div", { text: "Settings" });
        const searchInp = makeEl("input", { id: "settings-search-27", value: "" });
        header.children.push(searchInp); searchInp.parentElement = header;
        const portCard = makeEl("div", {});
        const portSummary = makeEl("div", { text: "Business portfolio info Shubham Ltd Business portfolio ID: 4100204523607478 Primary Page: None" });
        const portEdit = makeEl("button", { "aria-label": "Edit portfolio name", text: "Edit" });
        portEdit.click = () => { portfolioEditClicked = true; };
        portCard.children.push(portSummary, portEdit);
        portSummary.parentElement = portCard; portEdit.parentElement = portCard;
        const bizCard = makeEl("div", {});
        const heading = makeEl("span", { text: "Business details" });
        const summary = makeEl("div", {
          text: "Legal name of business RAMVIR TRADERS Address WARDS Country India Business phone +91 Website https://example.com " +
            "Office notes with genuine address words and contact details. ".repeat(30),
        });
        const svgIcon = makeEl("svg", {});
        const bizEdit = makeEl("button", {}, [svgIcon]); // NO aria-label, NO text — pencil icon only
        bizEdit.click = () => { bizEditClicked = true; };
        bizCard.children.push(heading, summary, bizEdit);
        heading.parentElement = bizCard; summary.parentElement = bizCard; bizEdit.parentElement = bizCard;
        body.children.push(header, portCard, bizCard);
        header.parentElement = body; portCard.parentElement = body; bizCard.parentElement = body;
        body.innerText = "Settings Business portfolio info Business details Legal name of business Address Country Business phone";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    const r = await pilot.executeSingleStepNow();
    assert.equal(r.action, "clicked_business_info_edit", "Must auto-tap the icon-only pencil Edit button");
    assert.equal(bizEditClicked, true, "Icon-only (aria-less) pencil button must be clicked");
    assert.equal(portfolioEditClicked, false, "Must NEVER click the Portfolio Edit button");
    console.log("✓ Test 27 PASS: aria-less pencil-icon Edit button auto-tapped (heading-anchored), Portfolio Edit untouched");
  }


  // TEST 29: MASTER cross-page continuation — each countdown navigation persists
  //          SET_PENDING_AUTOSTART(running_full) so the NEXT page's fresh pilot
  //          resumes the same run: Business Info -> WhatsApp -> Security Centre, one by one
  {
    const pollFor29 = async (fn, tries = 200) => {
      for (let i = 0; i < tries; i++) {
        if (fn()) return true;
        await new Promise((r) => setTimeout(r, 15));
      }
      return fn();
    };
    const makeRecordingPilot = (doc, st, msgs) =>
      pilotMod.createAutopilotController({
        document: doc,
        sendBg: async (msg) => {
          msgs.push(msg);
          if (msg.type === "GET_PROFILE_STATE") return { ok: true, state: st };
          if (msg.type === "GET_ORIGINAL_PDF_BASE64") return fakePdfPayload;
          return { ok: true };
        },
      });
    const stMaster = makeRealUdyamState("https://ajtraders.in");
    stMaster.pilot_config = { ...stMaster.pilot_config, auto_navigate_stage2: true, create_whatsapp_before_verify: true };

    // Page A (Business Info editor) — MASTER fills + Saves, then must persist
    // running_full for the WhatsApp page before navigating.
    let saveClicked29 = false;
    const { doc: docA } = createFakeDOM(
      ({ makeEl, body }) => {
        const dialog = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address" });
        const l1 = makeEl("label", { for: "i1", text: "Legal business name" });
        const i1 = makeEl("input", { id: "i1", value: "OLD WRONG NAME" });
        const l2 = makeEl("label", { for: "i2", text: "Street address" });
        const i2 = makeEl("input", { id: "i2", value: "" });
        const sBtn = makeEl("div", { role: "button", text: "Save" });
        sBtn.click = () => { saveClicked29 = true; };
        dialog.children.push(l1, i1, l2, i2, sBtn);
        body.children.push(dialog);
        body.innerText = "Edit business details Legal business name Street address";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const msgsA = [];
    const pilotA29 = makeRecordingPilot(docA, stMaster, msgsA);
    pilotA29.startPilot("running_full");
    assert.ok(await pollFor29(() => saveClicked29), "MASTER must fill + Save Business Info first (step 1)");
    assert.ok(
      await pollFor29(() => msgsA.some((m) => m.type === "SET_PENDING_AUTOSTART" && m.mode === "running_full")),
      "MASTER must persist running_full autostart before navigating to WhatsApp (step 2 handover)"
    );
    pilotA29.stopPilot();

    // Page B (WhatsApp accounts) — a FRESH pilot resuming from the persisted
    // mode (exactly what the content script does on the new page) continues.
    let addClicked29 = false;
    const { doc: docB } = createFakeDOM(
      ({ makeEl, body }) => {
        const addBtn = makeEl("div", { role: "button", text: "+ Add" });
        addBtn.click = () => { addClicked29 = true; };
        body.children.push(addBtn); addBtn.parentElement = body;
        body.innerText = "WhatsApp accounts Search by phone number";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=123"
    );
    const msgsB = [];
    const pilotB29 = makeRecordingPilot(docB, stMaster, msgsB);
    pilotB29.startPilot("running_full"); // resumed mode from Page A handover
    assert.ok(await pollFor29(() => addClicked29), "Resumed MASTER must continue at WhatsApp creation (step 2)");
    pilotB29.stopPilot();

    // Page C (WhatsApp accounts, account already exists) — MASTER must hand
    // over to Security Centre the same way (step 3).
    const { doc: docC } = createFakeDOM(
      ({ body }) => {
        body.innerText = "WhatsApp accounts Display name A J TRADERS Connected Search by phone number";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=123"
    );
    const msgsC = [];
    const pilotC29 = makeRecordingPilot(docC, stMaster, msgsC);
    pilotC29.startPilot("running_full");
    assert.ok(
      await pollFor29(() => msgsC.some((m) => m.type === "SET_PENDING_AUTOSTART" && m.mode === "running_full")),
      "MASTER must persist running_full autostart before navigating to Security Centre (step 3 handover)"
    );
    assert.ok(
      pilotC29.getSnapshot().logs.map((l) => l.text).join(" | ").includes("Opening Stage 2: Security Centre"),
      "MASTER must head to Security Centre BM Verification after WhatsApp (step 3)"
    );
    pilotC29.stopPilot();
    console.log("✓ Test 29 PASS: MASTER runs ① Business Info → ② WhatsApp → ③ BM Verification one-by-one, persisting autostart across every page navigation");
  }


  // TEST 30: EXACT user screenshot layout (Helium mobile, 28 Dec) — ONE long card:
  //          Portfolio Edit (top) ... Business details heading + its Edit (red-circled)
  //          ... Unverified status ... toggles ... Profile contact Edits.
  //          Pilot must auto-tap ONLY the Business-details Edit (never Portfolio).
  {
    let portfolioEditClicked30 = false, bizEditClicked30 = false, profileEditClicked30 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const mk = (tag, attrs, children) => makeEl(tag, attrs, children);
        const searchInp = mk("input", { id: "settings-search-30", placeholder: "Search settings", value: "" });
        const headerWrap = mk("div", {}, [mk("div", { text: "Settings" }), searchInp]);

        const portEditBtn = mk("button", {}, [mk("svg", {}), mk("span", { text: "Edit" })]);
        portEditBtn.click = () => { portfolioEditClicked30 = true; };
        const portRow = mk("div", {}, [
          mk("div", { text: "M" }),
          mk("div", {}, [
            mk("div", { text: "Test Portfolio" }),
            mk("div", { text: "Business portfolio ID: 1234567890" }),
            mk("div", { text: "Primary Page: None" }),
          ]),
          mk("div", {}, [portEditBtn]),
        ]);
        const portHeader = mk("div", {}, [
          mk("span", { text: "Business portfolio info" }),
          mk("button", { text: "Permanently delete business" }),
        ]);

        const bizEditBtn = mk("button", {}, [mk("svg", {}), mk("span", { text: "Edit" })]);
        bizEditBtn.click = () => { bizEditClicked30 = true; };
        const bizHeaderRow = mk("div", {}, [
          mk("div", {}, [mk("span", { text: "Business details" })]),
          mk("div", {}, [bizEditBtn]),
        ]);
        const fieldRow = (label, value) =>
          mk("div", {}, [mk("div", {}, [mk("span", { text: label })]), mk("div", { text: value })]);
        const fieldsWrap = mk("div", {}, [
          fieldRow("Legal business name", "TEST AGENCY"),
          fieldRow("Address", "TEST STREET, City TESTCITY TESTSTATE 110001 India"),
          fieldRow("Business phone number", "+910000000000"),
          fieldRow("Website", "https://example.invalid/"),
          fieldRow("Tax ID", "UDYAM-XX-00-0000000"),
        ]);
        const bizSection = mk("div", {}, [bizHeaderRow, fieldsWrap]);

        const statusSection = mk("div", {}, [
          mk("div", { text: "Business verification status" }),
          mk("div", { text: "Unverified" }),
          mk("div", { text: "Your business must be verified to access certain Meta products." }),
          mk("button", { text: "View details" }),
        ]);
        const toggleRow = (label) =>
          mk("div", {}, [mk("button", { role: "switch", text: label })]);
        const profileEditBtn = mk("button", {}, [mk("svg", {}), mk("span", { text: "Edit" })]);
        profileEditBtn.click = () => { profileEditClicked30 = true; };
        const profileSection = mk("div", {}, [
          mk("div", { text: "Profile contact info" }),
          mk("div", {}, [mk("span", { text: "Name" }), mk("div", { text: "Test User" }), profileEditBtn]),
        ]);

        const bigCard = mk("div", {}, [
          portHeader,
          portRow,
          bizSection,
          statusSection,
          toggleRow("Pages and notifications"),
          toggleRow("Access recommendations"),
          toggleRow("Meta One"),
          profileSection,
        ]);
        const pageContainer = mk("div", {}, [bigCard]);
        body.children.push(headerWrap, pageContainer);
        headerWrap.parentElement = body; pageContainer.parentElement = body;
        body.innerText =
          "Settings Business portfolio info Test Portfolio Business portfolio ID: 1234567890 Primary Page: None Edit " +
          "Business details Legal business name TEST AGENCY Address Business phone number Website Tax ID " +
          "Business verification status Unverified View details Profile contact info Name Edit";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    const r30 = await pilot.executeSingleStepNow();
    assert.equal(r30.action, "clicked_business_info_edit", "Must auto-tap the Business-details Edit on the exact screenshot layout");
    assert.equal(bizEditClicked30, true, "Business-details Edit (red-circled in screenshot) must be clicked");
    assert.equal(portfolioEditClicked30, false, "Portfolio Edit (top) must NEVER be clicked");
    assert.equal(profileEditClicked30, false, "Profile-contact Edit (bottom) must NEVER be clicked");
    console.log("✓ Test 30 PASS: exact long-card screenshot layout — Business-details Edit auto-tapped, Portfolio/Profile Edits untouched");
  }


  // TEST 31: Mobile-layout variants — (a) "Business details" is bare text inside the
  //          header ROW (no exact-text heading element); (b) Edit tap opens the editor
  //          and Auto-Pilot fills + Saves in the SAME tick (no manual tap needed)
  {
    // (a) bare-text heading row
    let portClicked31 = false, bizClicked31 = false;
    const { doc: docA31 } = createFakeDOM(
      ({ makeEl, body }) => {
        const portBtn = makeEl("button", {}, [makeEl("span", { text: "Edit" })]);
        portBtn.click = () => { portClicked31 = true; };
        const bizBtn = makeEl("button", {}, [makeEl("svg", {}), makeEl("span", { text: "Edit" })]);
        bizBtn.click = () => { bizClicked31 = true; };
        const card = makeEl("div", {}, [
          makeEl("div", {}, [
            makeEl("div", { text: "Test Portfolio Business portfolio ID: 2641 Primary Page: None" }),
            portBtn,
          ]),
          makeEl("div", { text: "Business details" }, [bizBtn]),
          makeEl("div", {}, [
            makeEl("div", {}, [makeEl("span", { text: "Legal business name" }), makeEl("div", { text: "TEST AGENCY" })]),
          ]),
        ]);
        body.children.push(card); card.parentElement = body;
        body.innerText = "Business portfolio info Test Portfolio Business portfolio ID Edit Business details Edit Legal business name TEST AGENCY";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilotA31 = makePilot(docA31, state);
    const ra31 = await pilotA31.executeSingleStepNow();
    assert.equal(bizClicked31, true, "Bare-text heading row: Business-details Edit must still be found and tapped");
    assert.equal(portClicked31, false, "Portfolio Edit must not be clicked");
    assert.equal(ra31.action, "clicked_business_info_edit");

    // (b) Edit opens editor -> fill + Save in same tick
    let bizClicked31b = false, saveClicked31b = false;
    let legalInput31 = null, streetInput31 = null;
    const { doc: docB31 } = createFakeDOM(
      ({ makeEl, body }) => {
        const bizBtn = makeEl("button", {}, [makeEl("svg", {}), makeEl("span", { text: "Edit" })]);
        bizBtn.click = () => {
          bizClicked31b = true;
          const dlg = makeEl("div", { role: "dialog", text: "Edit business details" });
          const l1 = makeEl("label", { for: "b31-i1", text: "Legal business name" });
          const i1 = makeEl("input", { id: "b31-i1", value: "OLD WRONG NAME" });
          const l2 = makeEl("label", { for: "b31-i2", text: "Street address" });
          const i2 = makeEl("input", { id: "b31-i2", value: "" });
          const sBtn = makeEl("div", { role: "button", text: "Save" });
          sBtn.click = () => { saveClicked31b = true; };
          legalInput31 = i1;
          streetInput31 = i2;
          dlg.children.push(l1, i1, l2, i2, sBtn);
          [l1, i1, l2, i2, sBtn].forEach((c) => { c.parentElement = dlg; });
          dlg.parentElement = body;
          body.children.push(dlg);
        };
        const card = makeEl("div", {}, [
          makeEl("div", {}, [makeEl("div", {}, [makeEl("span", { text: "Business details" })])]),
          makeEl("div", {}, [bizBtn]),
        ]);
        body.children.push(card); card.parentElement = body;
        body.innerText = "Business details Edit Legal business name TEST AGENCY";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilotB31 = makePilot(docB31, state);
    const rb31 = await pilotB31.executeSingleStepNow();
    assert.equal(bizClicked31b, true, "Edit must be tapped (part b)");
    assert.ok(legalInput31 && legalInput31.value === "A J TRADERS", `After editor opens, pilot must fill in the SAME tick (got '${legalInput31 && legalInput31.value}')`);
    assert.equal(saveClicked31b, true, "After filling, pilot must click Save in the same tick");
    assert.ok(streetInput31 && /MISHRPUR/i.test(streetInput31.value || ""), `Street address must also be filled same-tick (got '${streetInput31 && streetInput31.value}')`);
    assert.equal(rb31.ok, true, "Same-tick fill+save result must be ok: " + JSON.stringify(rb31));
    console.log("✓ Test 31 PASS: bare-text heading found; Edit-open waits then fills + Saves in same tick (no manual tap, no re-click toggle)");
  }


  // TEST 32: Security Centre blue buttons are TEXT + PLACE aware (user report):
  //          banner OPEN / other-card Add / Turn on must NEVER be clicked; only the
  //          Business verification card's Start verification / Continue / same-place
  //          button qualifies. Generic blue styling alone never qualifies.
  {
    // (a) Screenshot-3 layout: many blue buttons, correct one is Continue in the verification card
    let openClicked32 = false, addClicked32 = false, turnOnClicked32 = false, continueClicked32 = false;
    const { doc: docA32 } = createFakeDOM(
      ({ makeEl, body }) => {
        const bannerBtn = makeEl("button", { text: "OPEN", class: "primary" });
        bannerBtn.click = () => { openClicked32 = true; };
        const addAdminBtn = makeEl("button", { text: "Add", class: "primary" });
        addAdminBtn.click = () => { addClicked32 = true; };
        const turnOnBtn = makeEl("button", { text: "Turn on", class: "primary" });
        turnOnBtn.click = () => { turnOnClicked32 = true; };
        const contBtn = makeEl("button", { text: "Continue", class: "primary" });
        contBtn.click = () => { continueClicked32 = true; };
        const verifCard = makeEl("div", {}, [
          makeEl("span", { text: "Business verification" }),
          makeEl("div", { text: "Verification use case WhatsApp Business account left off Pending submission" }),
          contBtn,
        ]);
        const card1 = makeEl("div", {}, [makeEl("div", { text: "Add another admin" }), addAdminBtn]);
        const card2 = makeEl("div", {}, [makeEl("div", { text: "Two-factor authentication" }), turnOnBtn]);
        body.children.push(bannerBtn, card1, card2, verifCard);
        [bannerBtn, card1, card2, verifCard].forEach((c) => { c.parentElement = body; });
        body.innerText = "OPEN Add another admin Add Two-factor authentication Turn on Business verification Verification use case Pending submission Continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilotA32 = makePilot(docA32, state);
    const ra32 = await pilotA32.executeSingleStepNow();
    assert.equal(continueClicked32, true, "Must click the verification card's Continue (text + place)");
    assert.equal(openClicked32, false, "Banner OPEN blue button must NEVER be clicked");
    assert.equal(addClicked32, false, "Other card's blue Add must NEVER be clicked");
    assert.equal(turnOnClicked32, false, "Turn on blue button must NEVER be clicked");
    assert.equal(ra32.action, "clicked_continue_verification");

    // (b) Unknown label AT the verification place still qualifies (anchored rule)
    let completeClicked32 = false;
    const { doc: docB32 } = createFakeDOM(
      ({ makeEl, body }) => {
        const cBtn = makeEl("button", { text: "Complete" });
        cBtn.click = () => { completeClicked32 = true; };
        const card = makeEl("div", {}, [
          makeEl("span", { text: "Business verification" }),
          makeEl("div", { text: "You left off your business verification submission" }),
          cBtn,
        ]);
        body.children.push(card); card.parentElement = body;
        body.innerText = "Security Centre Business verification Complete";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilotB32 = makePilot(docB32, state);
    const rb32 = await pilotB32.executeSingleStepNow();
    assert.equal(completeClicked32, true, "An unfamiliar button AT the verification place must be clicked");
    assert.equal(rb32.action, "clicked_primary_button");

    // (c) Only generic blue buttons on the page -> click NOTHING
    let anyClicked32 = false;
    const { doc: docC32 } = createFakeDOM(
      ({ makeEl, body }) => {
        const mkBlue = (text) => {
          const b = makeEl("button", { text, class: "primary" });
          b.click = () => { anyClicked32 = true; };
          return b;
        };
        const wrap = makeEl("div", {}, [mkBlue("OPEN"), mkBlue("Learn more"), mkBlue("Get the app")]);
        body.children.push(wrap); wrap.parentElement = body;
        body.innerText = "Security Centre OPEN Learn more Get the app";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilotC32 = makePilot(docC32, state);
    const rc32 = await pilotC32.executeSingleStepNow();
    assert.equal(anyClicked32, false, "Generic blue buttons without verification text/place must never be clicked");
    assert.equal(rc32.reason, "no_primary_button");
    console.log("✓ Test 32 PASS: blue buttons need verification TEXT or the verification PLACE — OPEN/Add/Turn on untouched, same-place unknown label ok");
  }

  // TEST 33: WhatsApp accounts list — the CORRECT "+ Add" button is clicked (robust tap);
  //          an already-listed account row for this business is detected (no duplicate Add)
  {
    // (a) No account yet -> click the top-right "+ Add"
    let addClicked33 = false;
    const { doc: docA33 } = createFakeDOM(
      ({ makeEl, body }) => {
        const searchInp = makeEl("input", { id: "wa-search-33", placeholder: "Search by phone number", value: "" });
        const addBtn = makeEl("button", {}, [makeEl("span", { text: "+ Add" })]);
        addBtn.click = () => { addClicked33 = true; };
        const header = makeEl("div", {}, [makeEl("span", { text: "WhatsApp accounts" }), searchInp, addBtn]);
        const row = makeEl("div", {}, [
          makeEl("div", { text: "+1 555-111-2222" }),
          makeEl("div", { text: "Some Other Business" }),
        ]);
        body.children.push(header, row);
        header.parentElement = body; row.parentElement = body;
        body.innerText = "WhatsApp accounts Search by phone number + Add +1 555-111-2222 Some Other Business Details";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=123"
    );
    const pilotA33 = makePilot(docA33, state);
    const ra33 = await pilotA33.executeSingleStepNow();
    assert.equal(addClicked33, true, "Must click the correct '+ Add' button on WhatsApp accounts page");
    assert.equal(ra33.action, "clicked_add_whatsapp");

    // (b) This business's account already listed -> do NOT click Add again
    let addClicked33b = false;
    const { doc: docB33 } = createFakeDOM(
      ({ makeEl, body }) => {
        const searchInp = makeEl("input", { id: "wa-search-33b", placeholder: "Search by phone number", value: "" });
        const addBtn = makeEl("button", {}, [makeEl("span", { text: "+ Add" })]);
        addBtn.click = () => { addClicked33b = true; };
        const header = makeEl("div", {}, [makeEl("span", { text: "WhatsApp accounts" }), searchInp, addBtn]);
        const row = makeEl("div", {}, [
          makeEl("div", { text: "+1 555-970-0650" }),
          makeEl("div", { text: "A J TRADERS" }),
          makeEl("div", { text: "1 person 0 people 0 partners Details" }),
        ]);
        body.children.push(header, row);
        header.parentElement = body; row.parentElement = body;
        body.innerText = "WhatsApp accounts Search by phone number + Add +1 555-970-0650 A J TRADERS 1 person Details";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=123"
    );
    const pilotB33 = makePilot(docB33, state);
    await pilotB33.executeSingleStepNow().catch(() => {});
    // proceedToStage2 may schedule countdown navigation; give the tick a moment
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(addClicked33b, false, "Already-listed business account must NOT trigger another '+ Add' (no duplicates)");
    const logs33 = pilotB33.getSnapshot().logs.map((l) => l.text).join(" | ");
    assert.ok(logs33.includes("already listed"), `Must log the already-listed detection (logs: ${logs33.slice(0, 220)})`);
    pilotB33.stopPilot();
    console.log("✓ Test 33 PASS: correct '+ Add' clicked when no account exists; existing business row detected without duplicate Add");
  }


  // TEST 34: BM Country modal with British spelling "organisation" (user screenshot) —
  //          screen MUST be recognised as bm_verify_country; Country is a SELECT already
  //          showing India (floating label) -> recognised without reopening/typing, Next tapped.
  //          (Regression: "organization"-only regex fell through to home -> Continue/Get started loop.)
  {
    let nextClicked34 = false, triggerClicked34 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select a country Let us know the location of the organisation that you're verifying." });
        const trigger = makeEl("div", { role: "combobox", "aria-label": "Country", text: "Country India" });
        trigger.click = () => { triggerClicked34 = true; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked34 = true; };
        const backBtn = makeEl("div", { role: "button", text: "Back" });
        dlg.children.push(trigger, backBtn, nextBtn);
        [trigger, backBtn, nextBtn].forEach((c) => { c.parentElement = dlg; });
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "Security Centre Business Verification Select a country Let us know the location of the organisation that you're verifying. Country India Back Next";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r34 = await pilot.executeSingleStepNow();
    assert.equal(pilot.getSnapshot().context?.screen_id, "bm_verify_country", "Organisation-spelled country modal must be recognised (not home)");
    assert.equal(triggerClicked34, false, "Already-India SELECT must not be reopened (select method, no typing/reopening)");
    assert.equal(nextClicked34, true, "Next must be tapped after recognising India — no Continue/Get-started loop");
    assert.equal(r34.ok, true);
    console.log("✓ Test 34 PASS: 'organisation' country modal recognised; already-India SELECT kept closed, Next tapped (loop fixed)");
  }

  // TEST 35: Modal-open guard on Security Centre home — while a verification modal is
  //          open, the home Continue button BEHIND it must never be tapped (loop guard);
  //          without a modal, Continue taps normally.
  {
    let continueClicked35 = false;
    const { doc: docA35 } = createFakeDOM(
      ({ makeEl, body }) => {
        const contBtn = makeEl("button", { text: "Continue" });
        contBtn.click = () => { continueClicked35 = true; };
        const card = makeEl("div", {}, [
          makeEl("span", { text: "Business verification" }),
          contBtn,
        ]);
        const skeleton = makeEl("div", { role: "dialog", text: "Loading" });
        body.children.push(card, skeleton);
        card.parentElement = body; skeleton.parentElement = body; contBtn.parentElement = card;
        body.innerText = "Security Centre Business verification Continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilotA35 = makePilot(docA35, state);
    const ra35 = await pilotA35.executeSingleStepNow();
    assert.equal(continueClicked35, false, "Must NOT tap home Continue while a modal is open over the page");
    assert.equal(ra35.reason, "modal_open_on_home");

    let continueClicked35b = false;
    const { doc: docB35 } = createFakeDOM(
      ({ makeEl, body }) => {
        const contBtn = makeEl("button", { text: "Continue" });
        contBtn.click = () => { continueClicked35b = true; };
        const card = makeEl("div", {}, [makeEl("span", { text: "Business verification" }), contBtn]);
        body.children.push(card); card.parentElement = body; contBtn.parentElement = card;
        body.innerText = "Security Centre Business verification Continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilotB35 = makePilot(docB35, state);
    await pilotB35.executeSingleStepNow();
    assert.equal(continueClicked35b, true, "Without a modal, home Continue must tap normally");
    console.log("✓ Test 35 PASS: modal-open guard blocks behind-overlay Continue (no loop); plain home Continue still works");
  }


  // TEST 36: Settings-rail nav contains a DEEP "Business details" menu label (mobile layout):
  //          finder must skip nav chrome headings and still tap ONLY the section's Edit.
  {
    let portfolioClicked36 = false, bizClicked36 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        // Deep nav label (poison candidate, deeper than the real heading)
        const navSpan = makeEl("span", { text: "Business details" });
        const navDeep = makeEl("nav", {}, [
          makeEl("div", {}, [makeEl("div", {}, [makeEl("div", {}, [makeEl("div", {}, [navSpan])])])]),
        ]);
        const portBtn = makeEl("button", {}, [makeEl("span", { text: "Edit" })]);
        portBtn.click = () => { portfolioClicked36 = true; };
        const bizBtn = makeEl("button", {}, [makeEl("svg", {}), makeEl("span", { text: "Edit" })]);
        bizBtn.click = () => { bizClicked36 = true; };
        const card = makeEl("div", {}, [
          makeEl("div", {}, [
            makeEl("div", { text: "Business portfolio ID: 1234567890 Primary Page: None" }),
            portBtn,
          ]),
          makeEl("div", {}, [
            makeEl("div", {}, [makeEl("span", { text: "Business details" })]),
            makeEl("div", {}, [bizBtn]),
          ]),
          makeEl("div", {}, [makeEl("span", { text: "Legal business name" }), makeEl("div", { text: "TEST AGENCY" })]),
        ]);
        body.children.push(navDeep, card);
        navDeep.parentElement = body; card.parentElement = body;
        body.innerText = "Settings Business details Business portfolio ID Edit Business details Edit Legal business name TEST AGENCY";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    const r36 = await pilot.executeSingleStepNow();
    assert.equal(bizClicked36, true, "Must tap the Business-details section Edit despite deep nav label");
    assert.equal(portfolioClicked36, false, "Must NEVER tap Portfolio Edit via nav heading");
    assert.equal(r36.action, "clicked_business_info_edit");
    console.log("✓ Test 36 PASS: nav-chrome 'Business details' label skipped — correct section Edit auto-tapped");
  }

  // TEST 37: Wrong editor guard — if tapping Edit opens the PORTFOLIO editor instead,
  //          pilot must NOT fill it; it closes it (Cancel) and does not report a fill.
  {
    let bizClicked37 = false, portCancelClicked37 = false, portSaveClicked37 = false;
    let portInput37 = null;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const bizBtn = makeEl("button", {}, [makeEl("svg", {}), makeEl("span", { text: "Edit" })]);
        bizBtn.click = () => {
          bizClicked37 = true;
          // Simulate Meta opening the WRONG (portfolio) editor dialog
          const dlg = makeEl("div", { role: "dialog", text: "Edit portfolio name" });
          const lab = makeEl("label", { for: "p37", text: "Business portfolio name" });
          const inp = makeEl("input", { id: "p37", value: "OLD PORTFOLIO NAME" });
          const sel = makeEl("select", { id: "p37-page" });
          const cancelBtn = makeEl("div", { role: "button", text: "Cancel" });
          cancelBtn.click = () => { portCancelClicked37 = true; };
          const saveBtn = makeEl("div", { role: "button", text: "Save" });
          saveBtn.click = () => { portSaveClicked37 = true; };
          portInput37 = inp;
          dlg.children.push(lab, inp, sel, cancelBtn, saveBtn);
          [lab, inp, sel, cancelBtn, saveBtn].forEach((c) => { c.parentElement = dlg; });
          dlg.parentElement = body;
          body.children.push(dlg);
        };
        const card = makeEl("div", {}, [
          makeEl("div", {}, [makeEl("span", { text: "Business details" })]),
          makeEl("div", {}, [bizBtn]),
          makeEl("div", {}, [makeEl("span", { text: "Legal business name" })]),
        ]);
        body.children.push(card); card.parentElement = body;
        body.innerText = "Business details Edit Legal business name TEST AGENCY";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    const r37 = await pilot.executeSingleStepNow();
    assert.equal(bizClicked37, true, "Correct Edit must be tapped first");
    assert.equal(portInput37.value, "OLD PORTFOLIO NAME", "Wrong (portfolio) editor must NEVER be filled");
    assert.equal(portSaveClicked37, false, "Wrong editor must NEVER be saved");
    assert.equal(portCancelClicked37, true, "Wrong editor must be closed via Cancel");
    assert.equal(r37.action, "clicked_business_info_edit", "Result must be the edit tap (retry will tap correct Edit next tick), not a fill");
    pilot.stopPilot();
    console.log("✓ Test 37 PASS: wrong-editor guard — portfolio editor opened by mistake is closed unfilled, never saved");
  }


  // TEST 38: URL-first routing — Business Info page whose text contains the
  //          "Security Centre" nav label + "Business verification status"
  //          must detect as stage 1 business_info_page (URL wins), so the
  //          Fill pilot taps Edit instead of instantly completing_stage1.
  {
    let portfolioClicked38 = false, bizClicked38 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const portBtn = makeEl("button", {}, [makeEl("span", { text: "Edit" })]);
        portBtn.click = () => { portfolioClicked38 = true; };
        const bizBtn = makeEl("button", {}, [makeEl("svg", {}), makeEl("span", { text: "Edit" })]);
        bizBtn.click = () => { bizClicked38 = true; };
        const card = makeEl("div", {}, [
          makeEl("div", {}, [
            makeEl("div", { text: "Business portfolio ID: 1234567890 Primary Page: None" }),
            portBtn,
          ]),
          makeEl("div", {}, [
            makeEl("div", {}, [makeEl("span", { text: "Business details" })]),
            makeEl("div", {}, [bizBtn]),
          ]),
          makeEl("div", {}, [makeEl("span", { text: "Legal business name" }), makeEl("div", { text: "TEST AGENCY" })]),
          makeEl("div", {}, [makeEl("span", { text: "Business verification status" }), makeEl("div", { text: "Unverified" })]),
        ]);
        body.children.push(card); card.parentElement = body;
        body.innerText = "Settings Security Centre Business info Business portfolio ID Edit Business details Edit Legal business name TEST AGENCY Business verification status Unverified Continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=123"
    );
    const pilot = makePilot(doc, state);
    const r38 = await pilot.executeSingleStepNow();
    assert.equal(pilot.getSnapshot().context?.screen_id, "business_info_page", "business_info URL must win over Security-Centre nav text");
    assert.equal(pilot.getSnapshot().context?.stage, 1, "Business Info page must be stage 1");
    assert.equal(bizClicked38, true, "Fill pilot must tap the Business-details Edit (not complete_stage1 instantly)");
    assert.equal(portfolioClicked38, false, "Must NEVER tap Portfolio Edit");
    assert.equal(r38.action, "clicked_business_info_edit");
    pilot.stopPilot();
    console.log("✓ Test 38 PASS: business_info URL wins over page text — Fill pilot proceeds and taps the correct Edit");
  }

  // TEST 39: User screenshot 01-37 — legal-name upload area ALREADY shows a
  //          .pdf ("only upload 1 document" error). Pilot must CUT that
  //          preview via its × button first, then attach fresh to both areas.
  {
    let cutClicked39 = false, nextClicked39 = false;
    let attachedName1 = "", attachedName2 = "";
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const title = makeEl("div", { text: "Upload documents" });
        const heading1 = makeEl("div", { text: "Verify legal business name" });
        const combo1 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optUdyam = makeEl("div", { role: "option", text: "UDYAM Registration Certificate (MSME) Recommended" });
        optUdyam.click = () => { combo1.innerText = optUdyam.innerText; combo1.textContent = optUdyam.innerText; };
        const list1 = makeEl("div", { role: "listbox" }, [optUdyam]);
        const alertEl = makeEl("div", { text: "You can only upload 1 document. To add another document, delete the ones already uploaded." });
        const fileNameEl = makeEl("div", { text: "Print _ Udyam Registration Certificate (8).pdf" });
        const cutBtn = makeEl("button", { text: "×" });
        cutBtn.click = () => { cutClicked39 = true; fileNameEl.innerText = ""; fileNameEl.textContent = ""; };
        const preview = makeEl("div", {}, [fileNameEl, cutBtn]);
        const inp1 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp1.dispatchEvent = (ev) => { if (ev.type === "change" && inp1.files && inp1.files[0]) attachedName1 = inp1.files[0].name; };
        const zone1 = makeEl("div", {}, [heading1, combo1, list1, alertEl, preview, inp1]);

        const heading2 = makeEl("div", { text: "Verify phone number" });
        const combo2 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optBizReg = makeEl("div", { role: "option", text: "Business Registration or License Document" });
        optBizReg.click = () => { combo2.innerText = optBizReg.innerText; combo2.textContent = optBizReg.innerText; };
        const list2 = makeEl("div", { role: "listbox" }, [optBizReg]);
        const inp2 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp2.dispatchEvent = (ev) => { if (ev.type === "change" && inp2.files && inp2.files[0]) attachedName2 = inp2.files[0].name; };
        const zone2 = makeEl("div", {}, [heading2, combo2, list2, inp2]);

        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked39 = true; };
        const dlg = makeEl("div", { role: "dialog" }, [title, zone1, zone2, nextBtn]);
        body.children.push(dlg);
        body.innerText = "Upload documents Verify legal business name Select a document type You can only upload 1 document Verify phone number Select a document type Back Next";
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r39 = await pilot.executeSingleStepNow();
    assert.equal(cutClicked39, true, "Pre-added PDF preview must be CUT via its × button first");
    assert.equal(attachedName1, "Print _ Udyam Registration Certificate (23).pdf", "Zone 1 must receive the fresh original PDF after the cut");
    assert.equal(attachedName2, "Print _ Udyam Registration Certificate (23).pdf", "Zone 2 (empty from start) must receive the PDF via the normal path");
    assert.equal(nextClicked39, true, "Next must be clicked once both areas show the fresh PDF");
    assert.equal(r39.screenshot_warning, undefined);
    console.log("✓ Test 39 PASS: pre-added PDF cut (×) then fresh PDF attached to both zones, Next clicked");
  }

  // TEST 40: WhatsApp Category is a SELECT with an EMPTY trigger under its
  //          label (user screenshot 01-33). Pilot must open that trigger via
  //          the label association and tap "Professional Services" — never
  //          type — then Continue becomes tappable.
  {
    let dnEl, anEl, phEl, trigClicked40 = false, catClicked40 = false, dispOnlyClicked40 = false, nextClicked40 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Create your WhatsApp profile" });
        const l1 = makeEl("label", { for: "dn", text: "WhatsApp business display name" });
        dnEl = makeEl("input", { id: "dn", value: "" });
        const l2 = makeEl("label", { for: "an", text: "Account name" });
        anEl = makeEl("input", { id: "an", value: "" });
        const l3 = makeEl("label", { for: "ph", text: "Phone number" });
        phEl = makeEl("input", { id: "ph", value: "" });
        const catLabelEl = makeEl("div", { text: "Category" });
        const catSubEl = makeEl("div", { text: "Select the category that best describes your business." });
        const catTrig = makeEl("div", { role: "combobox" }, [makeEl("svg", {})]);
        catTrig.click = () => {
          trigClicked40 = true;
          const li = makeEl("div", { role: "listbox" });
          const opt = makeEl("div", { role: "option", text: "Professional Services" });
          opt.click = () => { catClicked40 = true; catTrig.innerText = "Professional Services"; catTrig.textContent = "Professional Services"; };
          li.children.push(opt); opt.parentElement = li;
          li.parentElement = catField;
          catField.children.push(li);
        };
        const catField = makeEl("div", {}, [catLabelEl, catSubEl, catTrig]);
        catLabelEl.parentElement = catField; catSubEl.parentElement = catField; catTrig.parentElement = catField;
        const dispOnly = makeEl("div", { role: "radio", "aria-label": "Display name only", text: "Display name only" });
        dispOnly.click = () => { dispOnlyClicked40 = true; dispOnly._attrs["aria-checked"] = "true"; };
        const contBtn = makeEl("div", { role: "button", text: "Continue" });
        contBtn.click = () => { nextClicked40 = true; };
        dlg.children.push(l1, dnEl, l2, anEl, l3, phEl, catField, dispOnly, contBtn);
        [l1, dnEl, l2, anEl, l3, phEl, catField, dispOnly, contBtn].forEach((c) => { c.parentElement = dlg; });
        catField.parentElement = dlg;
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "WhatsApp accounts Create your WhatsApp profile WhatsApp business display name Account name Phone number Category Select the category that best describes your business Display name only Back Continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(dnEl.value, "A J TRADERS", "Display name must be filled with the business name");
    assert.equal(trigClicked40, true, "Empty Category trigger under its label must be opened (select method, no typing)");
    assert.equal(catClicked40, true, "'Professional Services' option must be tapped after the dropdown opens");
    assert.equal(dispOnlyClicked40, true, "'Display name only' must be selected when offered");
    assert.equal(nextClicked40, true, "Continue must be tapped after category selection");
    console.log("✓ Test 40 PASS: WhatsApp Category label-associated SELECT — trigger opened, Professional Services tapped, Continue clicked");
  }


  // TEST 41: Slow-net React revert — legal-name field value pilot ke fill ke
  //          baad Meta re-render se purani value par wapas chala jata hai.
  //          Verify pass mismatch pakadkar khud dobara fill karega (pass 2),
  //          phir Save verified hoga (editor band ⇒ ek hi Save tap).
  {
    let bizClicked41 = false, saveCount41 = 0;
    let legalInput41 = null, streetInput41 = null;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const bizBtn = makeEl("button", {}, [makeEl("svg", {}), makeEl("span", { text: "Edit" })]);
        bizBtn.click = () => {
          bizClicked41 = true;
          const dlg = makeEl("div", { role: "dialog", text: "Edit business details" });
          const l1 = makeEl("label", { for: "t41-i1", text: "Legal business name" });
          const i1 = makeEl("input", { id: "t41-i1", value: "OLD WRONG NAME" });
          const l2 = makeEl("label", { for: "t41-i2", text: "Street address" });
          const i2 = makeEl("input", { id: "t41-i2", value: "OLD STREET" });
          legalInput41 = i1; streetInput41 = i2;
          // Meta re-render simulation: legal field par pehli 2 value-sets
          // (pass 1 ki main set + engine read-back retry) purani value par
          // revert ho jati hain; uske baad ki set stick karti hai (pass 2).
          let i1Stored41 = "OLD WRONG NAME";
          let i1Sets41 = 0;
          Object.defineProperty(i1, "value", {
            configurable: true,
            get() { return i1Stored41; },
            set(v) {
              i1Sets41 += 1;
              i1Stored41 = i1Sets41 <= 2 ? "OLD WRONG NAME" : v;
            },
          });
          const sBtn = makeEl("div", { role: "button", text: "Save" });
          sBtn.click = () => {
            saveCount41 += 1;
            body.children = body.children.filter((c) => c !== dlg);
          };
          dlg.children.push(l1, i1, l2, i2, sBtn);
          [l1, i1, l2, i2, sBtn].forEach((c) => { c.parentElement = dlg; });
          dlg.parentElement = body;
          body.children.push(dlg);
        };
        const card = makeEl("div", {}, [
          makeEl("div", {}, [makeEl("div", {}, [makeEl("span", { text: "Business details" })])]),
          makeEl("div", {}, [bizBtn]),
        ]);
        body.children.push(card); card.parentElement = body;
        body.innerText = "Business details Edit Legal business name TEST AGENCY";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot = makePilot(doc, state);
    const r41 = await pilot.executeSingleStepNow();
    assert.equal(bizClicked41, true, "Edit must be tapped");
    assert.equal(legalInput41.value, "A J TRADERS", `Reverted legal name must be re-filled by verify+retry (got '${legalInput41.value}')`);
    assert.ok(/MISHRPUR/i.test(streetInput41.value || ""), `Street must be filled (got '${streetInput41.value}')`);
    assert.equal(saveCount41, 1, "Save must be tapped exactly once when the editor verifiably closes");
    assert.equal(r41.ok, true);
    const logText41 = pilot.getSnapshot().logs.map((l) => l.text).join(" | ");
    assert.ok(logText41.includes("Stage 1 verify (pass 1"), "Verify pass 1 must be logged");
    assert.ok(logText41.includes("verify (pass 2"), "Verify retry pass 2 must be logged");
    pilot.stopPilot();
    console.log("✓ Test 41 PASS: React-reverted value caught by verify pass 1, re-filled on pass 2, Save verified (editor closed)");
  }

  // TEST 42: Sahi naam ki PDF pehle se Zone-1 me hai — tab bhi CUT hogi aur
  //          stored original fresh attach hogi (user instruction: naam same
  //          ho ya na ho, har baar kaato + apna PDF daalo).
  {
    let cutClicked42 = false, nextClicked42 = false;
    let attachedName2 = "";
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const title = makeEl("div", { text: "Upload documents" });
        const heading1 = makeEl("div", { text: "Verify legal business name" });
        const combo1 = makeEl("div", { role: "combobox", text: "UDYAM Registration Certificate (MSME) Recommended" });
        const alertEl = makeEl("div", { text: "You can only upload 1 document. To add another document, delete the ones already uploaded." });
        const fileNameEl = makeEl("div", { text: "Print _ Udyam Registration Certificate (23).pdf" });
        const cutBtn = makeEl("button", { text: "×" });
        cutBtn.click = () => { cutClicked42 = true; fileNameEl.innerText = ""; fileNameEl.textContent = ""; };
        const preview = makeEl("div", {}, [fileNameEl, cutBtn]);
        const inp1 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        const zone1 = makeEl("div", {}, [heading1, combo1, alertEl, preview, inp1]);

        const heading2 = makeEl("div", { text: "Verify phone number" });
        const combo2 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optBizReg = makeEl("div", { role: "option", text: "Business Registration or License Document" });
        optBizReg.click = () => { combo2.innerText = optBizReg.innerText; combo2.textContent = optBizReg.innerText; };
        const list2 = makeEl("div", { role: "listbox" }, [optBizReg]);
        const inp2 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp2.dispatchEvent = (ev) => { if (ev.type === "change" && inp2.files && inp2.files[0]) attachedName2 = inp2.files[0].name; };
        const zone2 = makeEl("div", {}, [heading2, combo2, list2, inp2]);

        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked42 = true; };
        const dlg = makeEl("div", { role: "dialog" }, [title, zone1, zone2, nextBtn]);
        body.children.push(dlg);
        body.innerText = "Upload documents Verify legal business name UDYAM Registration Certificate (MSME) You can only upload 1 document Verify phone number Select a document type Back Next";
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r42 = await pilot.executeSingleStepNow();
    assert.equal(cutClicked42, true, "Pre-added PDF in Zone 1 must be CUT even when the name matches (user instruction)");
    assert.equal(attachedName2, "Print _ Udyam Registration Certificate (23).pdf", "Empty Zone 2 must receive the same original PDF");
    assert.equal(nextClicked42, true, "Next must be clicked once both zones show the PDF");
    assert.equal(r42.attached_all_zones, true);
    console.log("✓ Test 42 PASS: pre-added PDF cut even with matching name, fresh original attached, Next clicked");
  }

  // TEST 43: Meta file accept karke input.files saaf kar deta hai (React) —
  //          preview row me filename dikhta hai. Pilot ka zone-preview
  //          verify isko SUCCESS manega aur Next dabayega (partial nahi).
  {
    let nextClicked43 = false;
    let attachedName1 = "", attemptedName2 = "";
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const title = makeEl("div", { text: "Upload documents" });
        const heading1 = makeEl("div", { text: "Verify legal business name" });
        const combo1 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optUdyam = makeEl("div", { role: "option", text: "UDYAM Registration Certificate (MSME) Recommended" });
        optUdyam.click = () => { combo1.innerText = optUdyam.innerText; combo1.textContent = optUdyam.innerText; };
        const list1 = makeEl("div", { role: "listbox" }, [optUdyam]);
        const inp1 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp1.dispatchEvent = (ev) => { if (ev.type === "change" && inp1.files && inp1.files[0]) attachedName1 = inp1.files[0].name; };
        const zone1 = makeEl("div", {}, [heading1, combo1, list1, inp1]);

        const heading2 = makeEl("div", { text: "Verify phone number" });
        const combo2 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optBizReg = makeEl("div", { role: "option", text: "Business Registration or License Document" });
        optBizReg.click = () => { combo2.innerText = optBizReg.innerText; combo2.textContent = optBizReg.innerText; };
        const list2 = makeEl("div", { role: "listbox" }, [optBizReg]);
        const preview2El = makeEl("div", { text: "" });
        const inp2 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp2.dispatchEvent = (ev) => {
          if (ev.type === "change" && inp2.files && inp2.files[0]) {
            attemptedName2 = inp2.files[0].name;
            inp2.files = [];
            preview2El.innerText = "Print _ Udyam Registration Certificate (23).pdf";
            preview2El.textContent = preview2El.innerText;
          }
          return true;
        };
        const zone2 = makeEl("div", {}, [heading2, combo2, list2, preview2El, inp2]);

        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked43 = true; };
        const dlg = makeEl("div", { role: "dialog" }, [title, zone1, zone2, nextBtn]);
        body.children.push(dlg);
        body.innerText = "Upload documents Verify legal business name Select a document type Verify phone number Select a document type Back Next";
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot = makePilot(doc, state);
    const r43 = await pilot.executeSingleStepNow();
    assert.equal(attachedName1, "Print _ Udyam Registration Certificate (23).pdf", "Zone 1 must receive the PDF");
    assert.equal(attemptedName2, "Print _ Udyam Registration Certificate (23).pdf", "Zone 2 attach must have been attempted with the PDF");
    assert.equal(nextClicked43, true, "Preview-verified Zone 2 (files cleared by Meta) must still count as success — Next clicked");
    assert.equal(r43.attached_all_zones, true);
    console.log("✓ Test 43 PASS: Meta cleared input.files but preview shows the PDF — zone verify counts it, Next clicked");
  }

  // TEST 44: WhatsApp Category options slow loading par der se aate hain
  //          (trigger ke pehle 2 taps par list khaali). Pilot ka verify
  //          pass 2 trigger dobara kholkar option select karega, phir Continue.
  {
    let dnEl, anEl, phEl, trigClicks44 = 0, catClicked44 = false, nextClicked44 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Create your WhatsApp profile" });
        const l1 = makeEl("label", { for: "dn", text: "WhatsApp business display name" });
        dnEl = makeEl("input", { id: "dn", value: "" });
        const l2 = makeEl("label", { for: "an", text: "Account name" });
        anEl = makeEl("input", { id: "an", value: "" });
        const l3 = makeEl("label", { for: "ph", text: "Phone number" });
        phEl = makeEl("input", { id: "ph", value: "" });
        const catLabelEl = makeEl("div", { text: "Category" });
        const catSubEl = makeEl("div", { text: "Select the category that best describes your business." });
        const catTrig = makeEl("div", { role: "combobox" }, [makeEl("svg", {})]);
        const catField = makeEl("div", {}, [catLabelEl, catSubEl, catTrig]);
        catLabelEl.parentElement = catField; catSubEl.parentElement = catField; catTrig.parentElement = catField;
        catTrig.click = () => {
          trigClicks44 += 1;
          if (trigClicks44 >= 3) {
            const li = makeEl("div", { role: "listbox" });
            const opt = makeEl("div", { role: "option", text: "Professional Services" });
            opt.click = () => { catClicked44 = true; catTrig.innerText = "Professional Services"; catTrig.textContent = "Professional Services"; };
            li.children.push(opt); opt.parentElement = li; li.parentElement = catField;
            catField.children.push(li);
          }
        };
        const dispOnly = makeEl("div", { role: "radio", "aria-label": "Display name only", text: "Display name only" });
        dispOnly.click = () => { dispOnly._attrs["aria-checked"] = "true"; };
        const contBtn = makeEl("div", { role: "button", text: "Continue" });
        contBtn.click = () => { nextClicked44 = true; };
        dlg.children.push(l1, dnEl, l2, anEl, l3, phEl, catField, dispOnly, contBtn);
        [l1, dnEl, l2, anEl, l3, phEl, catField, dispOnly, contBtn].forEach((c) => { c.parentElement = dlg; });
        catField.parentElement = dlg;
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "WhatsApp accounts Create your WhatsApp profile WhatsApp business display name Account name Phone number Category Select the category that best describes your business Display name only Back Continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts"
    );
    const pilot = makePilot(doc, state);
    await pilot.executeSingleStepNow();
    assert.equal(dnEl.value, "A J TRADERS", "Display name must be filled");
    assert.ok(trigClicks44 >= 3, `Category trigger must be re-opened on retry pass (clicks=${trigClicks44})`);
    assert.equal(catClicked44, true, "'Professional Services' must be tapped once options arrive");
    assert.equal(nextClicked44, true, "Continue must be tapped after verified category selection");
    console.log("✓ Test 44 PASS: slow WhatsApp category list — verify pass 2 re-opens trigger, selects Professional Services, Continue clicked");
  }


  // TEST 45: Portfolio Scan (BMs) — current URL portfolio + switcher menu
  //          discovery: opening the portfolio switcher must reveal the
  //          other portfolios (link business_id + menu-item ID text) so the
  //          user can pick which portfolio to work on. (Fake IDs only.)
  {
    let trigClicked45 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { text: "Acme Traders" });
        trig.click = () => {
          trigClicked45 = true;
          const opt = makeEl("div", { role: "option", text: "Gamma Holdings ID: 3333333333333" });
          const link = makeEl("a", { href: "/latest/settings/business_info?business_id=2222222222222", text: "Beta Ventures" });
          opt.parentElement = body; link.parentElement = body;
          body.children.push(opt, link);
        };
        body.children.push(trig); trig.parentElement = body;
        body.innerText = "Acme Traders Business portfolio ID: 1111111111111 Primary Page: None Business details Edit";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res45 = await engine.scanBusinessPortfolios(doc);
    const ids45 = (res45.candidates || []).map((c) => c.id).sort();
    assert.deepEqual(ids45, ["1111111111111", "2222222222222", "3333333333333"], `Scan must find current + switcher portfolios (got ${JSON.stringify(ids45)})`);
    assert.equal(res45.current && res45.current.id, "1111111111111", "Current portfolio must come from the URL business_id");
    assert.ok(/Acme Traders/i.test(res45.current.name || ""), `Current name must be detected (got '${res45.current && res45.current.name}')`);
    assert.equal(trigClicked45, true, "Switcher trigger must be opened to discover the other portfolios");
    const byId45 = {};
    for (const c of res45.candidates) byId45[c.id] = c;
    assert.ok(/Beta Ventures/i.test(byId45["2222222222222"].name || ""), "Link-discovered portfolio name must be kept");
    assert.ok(/Gamma Holdings/i.test(byId45["3333333333333"].name || ""), "Menu-discovered portfolio name must be kept (ID stripped)");
    console.log("✓ Test 45 PASS: BM scan finds current portfolio + opens switcher + collects other portfolios (link + menu ID)");
  }


  // TEST 46: WhatsApp accounts page EXACTLY like the user screenshot
  //          (02:16): blue "+ Add" next to "Search by phone number", and an
  //          ALREADY-CREATED account row below (Full access / 1 person /
  //          Details). Meta duplicates the button's text ("+ Add + Add") —
  //          the finder must still click the correct +Add, and must NEVER
  //          open the existing account's row/Details.
  {
    let addClicked46 = false, detailsClicked46 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const heading46 = makeEl("span", { text: "WhatsApp accounts" });
        const search46 = makeEl("input", { id: "wa-search-46", placeholder: "Search by phone number", value: "" });
        const addBtn46 = makeEl("button", {}, [
          makeEl("span", { text: "+ Add" }),
          makeEl("span", { text: "+ Add", "aria-hidden": "true" }),
        ]);
        addBtn46.click = () => { addClicked46 = true; };
        const header46 = makeEl("div", {}, [heading46, search46, addBtn46]);
        const detBtn46 = makeEl("button", { text: "Details" });
        detBtn46.click = () => { detailsClicked46 = true; };
        const row46 = makeEl("div", { role: "row" }, [
          makeEl("div", { text: "+91 99999 88888" }),
          makeEl("div", { text: "Sharma Traders" }),
          makeEl("div", { text: "Full access 1 person 0 people 0 partners" }),
          detBtn46,
        ]);
        body.children.push(header46, row46);
        header46.parentElement = body; row46.parentElement = body;
        body.innerText = "WhatsApp accounts Search by phone number + Add + Add +91 99999 88888 Sharma Traders Full access 1 person 0 people 0 partners Details";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=123"
    );
    const pilot46 = makePilot(doc, state);
    const r46 = await pilot46.executeSingleStepNow();
    assert.equal(addClicked46, true, "Duplicated '+ Add + Add' text must still click the correct blue +Add");
    assert.equal(detailsClicked46, false, "Existing account row's Details must NEVER be opened");
    assert.equal(r46.action, "clicked_add_whatsapp");
    console.log("✓ Test 46 PASS: screenshot layout — duplicated '+ Add + Add' clicked, existing account row/Details untouched");
  }

  // TEST 47: Portfolio scan ALWAYS opens the switcher (even when 2+
  //          portfolios are already visible) and harvests the scrollable
  //          menu completely — data-business-id options + options that only
  //          appear after scrolling must all be listed.
  {
    let trigClicked47 = false, added47 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig47 = makeEl("button", { text: "Acme Traders" });
        trig47.click = () => {
          trigClicked47 = true;
          const menu47 = makeEl("div", { role: "listbox" });
          menu47.scrollHeight = 1200;
          menu47.clientHeight = 200;
          let st47 = 0;
          Object.defineProperty(menu47, "scrollTop", {
            get() { return st47; },
            set(v) {
              st47 = v;
              if (!added47) {
                added47 = true;
                const opt4 = makeEl("div", { role: "option", text: "Delta Enterprises ID: 4444444444444" });
                opt4.parentElement = menu47;
                menu47.children.push(opt4);
              }
            },
          });
          const opt3 = makeEl("div", { role: "option", text: "Gamma Holdings", "data-business-id": "3333333333333" });
          opt3.parentElement = menu47;
          menu47.children.push(opt3);
          menu47.parentElement = body;
          body.children.push(menu47);
        };
        const link47 = makeEl("a", { href: "/latest/settings/business_info?business_id=2222222222222", text: "Beta Ventures" });
        body.children.push(trig47, link47);
        trig47.parentElement = body; link47.parentElement = body;
        body.innerText = "Acme Traders Business portfolio ID: 1111111111111 Beta Ventures Business details Edit";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res47 = await engine.scanBusinessPortfolios(doc);
    const ids47 = (res47.candidates || []).map((c) => c.id).sort();
    assert.equal(trigClicked47, true, "Switcher must ALWAYS be opened so ALL account portfolios are listed");
    assert.deepEqual(ids47, ["1111111111111", "2222222222222", "3333333333333", "4444444444444"], `Scan must list every portfolio incl. data-attr + scrolled-in ones (got ${JSON.stringify(ids47)})`);
    const byId47 = {};
    for (const c of res47.candidates) byId47[c.id] = c;
    assert.ok(/Gamma Holdings/i.test(byId47["3333333333333"].name || ""), "data-business-id option name must be kept");
    assert.ok(/Delta Enterprises/i.test(byId47["4444444444444"].name || ""), "Scrolled-in option name must be kept");
    console.log("✓ Test 47 PASS: scan always opens switcher, scrolls menu, lists ALL account portfolios (link + data-id + scrolled-in)");
  }


  // TEST 48: MASTER re-run jab Stage 1 pehle se verified-save hai —
  //          dobara Edit kholkar refill NAHI hoga ("bahut time" + loop ki
  //          wajah). Seedha WhatsApp step ke liye countdown-navigate +
  //          autostart persist hoga, Edit kabhi tap nahi hoga.
  {
    let editClicked48 = false;
    const makeRecPilot48 = (docX, stX, msgsX) =>
      pilotMod.createAutopilotController({
        document: docX,
        sendBg: async (msg) => {
          msgsX.push(msg);
          if (msg.type === "GET_PROFILE_STATE") return { ok: true, state: stX };
          if (msg.type === "GET_ORIGINAL_PDF_BASE64") return fakePdfPayload;
          return { ok: true };
        },
      });
    const poll48 = async (fn, tries = 200) => {
      for (let i = 0; i < tries; i++) {
        if (fn()) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return fn();
    };
    const { doc: doc48 } = createFakeDOM(
      ({ makeEl, body }) => {
        const editBtn48 = makeEl("button", {}, [makeEl("span", { text: "Edit" })]);
        editBtn48.click = () => { editClicked48 = true; };
        const wrap48 = makeEl("div", {}, [
          makeEl("div", { text: "Business details" }),
          makeEl("div", { text: "Legal business name A J TRADERS Address LUCKNOW Tax ID UDYAM-UP-50-0250812" }),
          editBtn48,
        ]);
        body.children.push(wrap48); wrap48.parentElement = body;
        body.innerText = "Business portfolio info Business details Legal business name A J TRADERS Address LUCKNOW Tax ID UDYAM-UP-50-0250812 Edit";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=123"
    );
    const st48 = makeRealUdyamState("https://ajtraders.in");
    st48.workflow_progress = { stage1_business_info_saved: true };
    st48.pilot_config = { ...st48.pilot_config, auto_navigate_stage2: false };
    const msgs48 = [];
    const pilot48 = makeRecPilot48(doc48, st48, msgs48);
    pilot48.startPilot("running_full");
    assert.ok(
      await poll48(() => msgs48.some((m) => m.type === "SET_PENDING_AUTOSTART" && m.mode === "running_full")),
      "Already-saved Stage 1 + MASTER must persist autostart and head to WhatsApp (step 2) without refill"
    );
    assert.equal(editClicked48, false, "Already-saved Stage 1 must NEVER reopen the editor / refill on MASTER re-run");
    const logs48 = pilot48.getSnapshot().logs.map((l) => l.text).join(" | ");
    assert.ok(logs48.includes("pehle se saved hai"), `Skip must be logged honestly (logs: ${logs48.slice(0, 200)})`);
    pilot48.stopPilot();
    console.log("✓ Test 48 PASS: MASTER re-run with Stage-1 already saved — no refill, straight countdown-navigate to WhatsApp");
  }

  // TEST 49: MASTER Stage-1 Save ke baad config auto_navigate_stage2=false
  //          ho tab bhi aage badhta hai (gate hi loop ki wajah tha), aur
  //          countdown ke beech dobara step chalane par "advancing" guard
  //          Edit re-tap/refill rok deta hai.
  {
    let saveClicked49 = false;
    const makeRecPilot49 = (docX, stX, msgsX) =>
      pilotMod.createAutopilotController({
        document: docX,
        sendBg: async (msg) => {
          msgsX.push(msg);
          if (msg.type === "GET_PROFILE_STATE") return { ok: true, state: stX };
          if (msg.type === "GET_ORIGINAL_PDF_BASE64") return fakePdfPayload;
          return { ok: true };
        },
      });
    const poll49 = async (fn, tries = 200) => {
      for (let i = 0; i < tries; i++) {
        if (fn()) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return fn();
    };
    const { doc: doc49 } = createFakeDOM(
      ({ makeEl, body }) => {
        const dialog49 = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address" });
        const l1 = makeEl("label", { for: "i1", text: "Legal business name" });
        const i1 = makeEl("input", { id: "i1", value: "OLD WRONG NAME" });
        const l2 = makeEl("label", { for: "i2", text: "Street address" });
        const i2 = makeEl("input", { id: "i2", value: "" });
        const sBtn49 = makeEl("div", { role: "button", text: "Save" });
        sBtn49.click = () => { saveClicked49 = true; };
        dialog49.children.push(l1, i1, l2, i2, sBtn49);
        body.children.push(dialog49); dialog49.parentElement = body;
        body.innerText = "Edit business details Legal business name Street address";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const st49 = makeRealUdyamState("https://ajtraders.in");
    st49.pilot_config = { ...st49.pilot_config, auto_navigate_stage2: false, create_whatsapp_before_verify: true };
    const msgs49 = [];
    const pilot49 = makeRecPilot49(doc49, st49, msgs49);
    pilot49.startPilot("running_full");
    assert.ok(await poll49(() => saveClicked49), "MASTER must fill + Save Business Info (step 1)");
    assert.ok(
      await poll49(() => msgs49.some((m) => m.type === "SET_PENDING_AUTOSTART" && m.mode === "running_full")),
      "MASTER must advance to WhatsApp after Save even when auto_navigate_stage2=false in config (step 2 handover)"
    );
    let advResult49 = null;
    for (let k49 = 0; k49 < 25 && !advResult49; k49++) {
      const r49 = await pilot49.executeSingleStepNow();
      if (r49 && r49.skipped === "advancing") advResult49 = r49;
      else await new Promise((r) => setTimeout(r, 120));
    }
    assert.ok(advResult49, "During countdown navigation, steps must be skipped as 'advancing' (no Edit re-tap / refill loop)");
    pilot49.stopPilot();
    console.log("✓ Test 49 PASS: MASTER advances after Stage-1 Save regardless of config gate; countdown re-entry blocked ('advancing')");
  }


  // TEST 50: Slow portfolio switcher — pehla tap menu NAHI kholta (live
  //          mobile par hota hai), dusra tap (plain click retry) kholta hai.
  //          Polling harvest ko retry karke dusra portfolio bhi milna chahiye.
  {
    let trigClicks50 = 0;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig50 = makeEl("button", { text: "Acme Traders" });
        trig50.click = () => {
          trigClicks50 += 1;
          if (trigClicks50 >= 2) {
            const menu50 = makeEl("div", { role: "listbox" });
            const opt50 = makeEl("div", { role: "option", text: "Zeta Trading ID: 5555555555555" });
            opt50.parentElement = menu50;
            menu50.children.push(opt50);
            menu50.parentElement = body;
            body.children.push(menu50);
          }
        };
        body.children.push(trig50); trig50.parentElement = body;
        body.innerText = "Acme Traders Business portfolio ID: 1111111111111 Business details Edit";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res50 = await engine.scanBusinessPortfolios(doc);
    const ids50 = (res50.candidates || []).map((c) => c.id).sort();
    assert.ok(trigClicks50 >= 2, `Slow switcher must be re-tapped with an alternate method (clicks=${trigClicks50})`);
    assert.deepEqual(ids50, ["1111111111111", "5555555555555"], `Slow-menu portfolio must be found via polling+retry (got ${JSON.stringify(ids50)})`);
    console.log("✓ Test 50 PASS: slow switcher menu — first tap missed, alternate retry opened it, polling harvested the extra portfolio");
  }

  // TEST 51: Switcher menu me bina-ID wale portfolios — naam hints me aane
  //          chahiye (UI unse ID manually add karwa sake), ID wale normal
  //          candidates banein, aur current portfolio ka naam hint NA bane.
  {
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig51 = makeEl("button", { text: "Acme Traders" });
        trig51.click = () => {
          const menu51 = makeEl("div", { role: "listbox" });
          const o1 = makeEl("div", { role: "option", text: "Named Only Co" });
          const o2 = makeEl("div", { role: "option", text: "Identified Co ID: 6666666666666" });
          const o3 = makeEl("div", { role: "option", text: "Acme Traders" });
          [o1, o2, o3].forEach((o) => { o.parentElement = menu51; menu51.children.push(o); });
          menu51.parentElement = body;
          body.children.push(menu51);
        };
        body.children.push(trig51); trig51.parentElement = body;
        body.innerText = "Acme Traders Business portfolio ID: 1111111111111 Business details Edit";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res51 = await engine.scanBusinessPortfolios(doc);
    const ids51 = (res51.candidates || []).map((c) => c.id).sort();
    assert.deepEqual(ids51, ["1111111111111", "6666666666666"], `ID wala menu portfolio candidate banna chahiye (got ${JSON.stringify(ids51)})`);
    const hints51 = res51.nameHints || [];
    assert.ok(hints51.includes("Named Only Co"), `Naam-only portfolio hint me aana chahiye (hints=${JSON.stringify(hints51)})`);
    assert.ok(!hints51.includes("Acme Traders"), "Current portfolio ka naam hint nahi banna chahiye");
    assert.ok(!hints51.some((h) => /Identified/i.test(h)), "ID wale portfolio ka naam hint me duplicate nahi hona chahiye");
    console.log("✓ Test 51 PASS: name-only switcher entries become hints (no current-name leak), ID entries stay candidates");
  }


  // TEST 52: Save ke baad SUCCESS toast dikha ("…saved successfully") par
  //          editor khula detect ho raha ho — success text ko error samajhkar
  //          loop nahi banana; save CONFIRMED mankar MASTER ko aage badhana hai.
  {
    let saveClicked52 = false;
    const { doc: doc52 } = createFakeDOM(
      ({ makeEl, body }) => {
        const dialog52 = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address" });
        const l1 = makeEl("label", { for: "i1", text: "Legal business name" });
        const i1 = makeEl("input", { id: "i1", value: "OLD WRONG NAME" });
        const l2 = makeEl("label", { for: "i2", text: "Street address" });
        const i2 = makeEl("input", { id: "i2", value: "" });
        const alert52 = makeEl("div", { role: "alert", text: "Your business info has been saved successfully" });
        const sBtn52 = makeEl("div", { role: "button", text: "Save" });
        sBtn52.click = () => { saveClicked52 = true; };
        dialog52.children.push(l1, i1, l2, i2, alert52, sBtn52);
        body.children.push(dialog52); dialog52.parentElement = body;
        body.innerText = "Edit business details Legal business name Street address Your business info has been saved successfully";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const makeRecPilot52 = (docX, stX, msgsX) =>
      pilotMod.createAutopilotController({
        document: docX,
        sendBg: async (msg) => {
          msgsX.push(msg);
          if (msg.type === "GET_PROFILE_STATE") return { ok: true, state: stX };
          if (msg.type === "GET_ORIGINAL_PDF_BASE64") return fakePdfPayload;
          return { ok: true };
        },
      });
    const poll52 = async (fn, tries = 200) => {
      for (let i = 0; i < tries; i++) {
        if (fn()) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return fn();
    };
    const st52 = makeRealUdyamState("https://ajtraders.in");
    st52.pilot_config = { ...st52.pilot_config, auto_navigate_stage2: false, create_whatsapp_before_verify: true };
    const msgs52 = [];
    const pilot52 = makeRecPilot52(doc52, st52, msgs52);
    pilot52.startPilot("running_full");
    assert.ok(await poll52(() => saveClicked52), "MASTER must tap Save in the editor");
    assert.ok(
      await poll52(() => msgs52.some((m) => m.type === "SET_PENDING_AUTOSTART" && m.mode === "running_full")),
      "Success toast must CONFIRM the save and MASTER must advance (autostart persisted)"
    );
    pilot52.stopPilot();
    console.log("✓ Test 52 PASS: save success-toast confirms save even while editor still detected open — MASTER advances, no loop");
  }

  // TEST 53: Stage-1 flag reset/missing ho tab bhi info page par saved values
  //          (business naam + Udyam number) dikh rahe hon to MASTER dobara
  //          refill nahi karta — seedha WhatsApp advance.
  {
    let editClicked53 = false;
    const { doc: doc53 } = createFakeDOM(
      ({ makeEl, body }) => {
        const editBtn53 = makeEl("button", {}, [makeEl("span", { text: "Edit" })]);
        editBtn53.click = () => { editClicked53 = true; };
        const wrap53 = makeEl("div", {}, [
          makeEl("div", { text: "Business details" }),
          makeEl("div", { text: "Legal business name A J TRADERS" }),
          makeEl("div", { text: "Tax ID UDYAM-UP-50-0250812" }),
          editBtn53,
        ]);
        body.children.push(wrap53); wrap53.parentElement = body;
        body.innerText = "Business portfolio info Business details Legal business name A J TRADERS Tax ID UDYAM-UP-50-0250812 Edit";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=123"
    );
    const makeRecPilot53 = (docX, stX, msgsX) =>
      pilotMod.createAutopilotController({
        document: docX,
        sendBg: async (msg) => {
          msgsX.push(msg);
          if (msg.type === "GET_PROFILE_STATE") return { ok: true, state: stX };
          if (msg.type === "GET_ORIGINAL_PDF_BASE64") return fakePdfPayload;
          return { ok: true };
        },
      });
    const poll53 = async (fn, tries = 200) => {
      for (let i = 0; i < tries; i++) {
        if (fn()) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return fn();
    };
    const st53 = makeRealUdyamState("https://ajtraders.in");
    st53.workflow_progress = { stage1_business_info_saved: false };
    const msgs53 = [];
    const pilot53 = makeRecPilot53(doc53, st53, msgs53);
    pilot53.startPilot("running_full");
    assert.ok(
      await poll53(() => msgs53.some((m) => m.type === "SET_PENDING_AUTOSTART" && m.mode === "running_full")),
      "Page-shows-saved Stage 1 + MASTER must persist autostart towards WhatsApp without refill"
    );
    assert.equal(editClicked53, false, "Saved values already on page: editor must NOT be reopened for another refill cycle");
    pilot53.stopPilot();
    console.log("✓ Test 53 PASS: no flag but page already shows saved name+Udyam — MASTER skips refill and advances");
  }

  // TEST 54: Junk portfolio naam ("Business portfolio info Permanently delete
  //          business <Name>") — detection usi junk ko naam NA banaye, aur
  //          expected-name junk ho to wrong-portfolio guard false-pause na kare.
  {
    const { doc: doc54 } = createFakeDOM(
      ({ makeEl, body }) => {
        const head54 = makeEl("div", {});
        const dialog54 = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address" });
        const l1 = makeEl("label", { for: "i1", text: "Legal business name" });
        const i1 = makeEl("input", { id: "i1", value: "OLD WRONG NAME" });
        const l2 = makeEl("label", { for: "i2", text: "Street address" });
        const i2 = makeEl("input", { id: "i2", value: "" });
        const sBtn54 = makeEl("div", { role: "button", text: "Save" });
        dialog54.children.push(l1, i1, l2, i2, sBtn54);
        body.children.push(head54, dialog54);
        head54.parentElement = body; dialog54.parentElement = body;
        body.innerText = "Business portfolio info\nPermanently delete business A J TRADERS\nA J TRADERS\nBusiness portfolio ID: 1111111111111\nEdit business details Legal business name Street address";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const detected54 = engine.detectActivePortfolioName(doc54);
    assert.equal(detected54, "A J TRADERS", `Junk page text se asal naam nikalna chahiye (got '${detected54}')`);
    const st54 = makeRealUdyamState("https://ajtraders.in");
    st54.pilot_config = { ...st54.pilot_config, expected_portfolio_name: "Business portfolio info Permanently delete business A J TRADERS" };
    const pilot54 = makePilot(doc54, st54);
    const r54 = await pilot54.executeSingleStepNow();
    const logs54 = pilot54.getSnapshot().logs.map((l) => l.text).join(" | ");
    assert.ok(!logs54.includes("Wrong Business Portfolio"), `Junk expected name must NOT false-pause (logs: ${logs54.slice(0, 200)})`);
    assert.ok(r54 && r54.ok !== false, "Fill must proceed past the junk-name guard");
    console.log("✓ Test 54 PASS: junk portfolio name cleaned at detection; junk expected name ignored by the guard (no false pause)");
  }

  // TEST 55: Fill-cycle hard cap — Save button hi na mile to bhi MASTER
  //          infinite refill loop nahi karta; 3 cycles ke baad honest pause.
  {
    const { doc: doc55 } = createFakeDOM(
      ({ makeEl, body }) => {
        const dialog55 = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Street address" });
        const l1 = makeEl("label", { for: "i1", text: "Legal business name" });
        const i1 = makeEl("input", { id: "i1", value: "OLD WRONG NAME" });
        const l2 = makeEl("label", { for: "i2", text: "Street address" });
        const i2 = makeEl("input", { id: "i2", value: "" });
        dialog55.children.push(l1, i1, l2, i2);
        body.children.push(dialog55); dialog55.parentElement = body;
        body.innerText = "Edit business details Legal business name Street address";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info"
    );
    const pilot55 = makePilot(doc55, state);
    let r55 = null;
    for (let k55 = 0; k55 < 4; k55++) {
      r55 = await pilot55.executeSingleStepNow();
    }
    const snap55 = pilot55.getSnapshot();
    const logs55 = snap55.logs.map((l) => l.text).join(" | ");
    assert.equal(r55 && r55.ok, false, "4th fill cycle must be refused by the loop guard");
    assert.equal(r55 && r55.reason, "stage1_loop_guard");
    assert.equal(snap55.mode, "paused", "Loop guard must pause honestly instead of looping forever");
    assert.ok(logs55.includes("loop rok diya"), `Guard message must explain the pause (logs: ${logs55.slice(0, 200)})`);
    console.log("✓ Test 55 PASS: fill-cycle cap — no infinite Stage-1 refill loop; honest pause after 3 cycles");
  }


  // TEST 56: Dono zones me pehle se GALAT (copy-suffix wali) file lagi hai —
  //          har zone ka apna × ALAG se dabana hai (pehla cross dusre ko nahi
  //          kaat-ta), phir stored original MSME PDF DONO sections me upload:
  //          1) MSME Udyam registration, 2) Business registration/licence.
  {
    let cut1_56 = false, cut2_56 = false, nextClicked56 = false;
    let attachedName1_56 = "", attachedName2_56 = "";
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const title56 = makeEl("div", { text: "Upload documents" });
        const heading1 = makeEl("div", { text: "Verify legal business name" });
        const combo1 = makeEl("div", { role: "combobox", text: "UDYAM registration certificate (MSME) Recommended" });
        const fileNameEl1 = makeEl("div", { text: "Print _ Udyam Registration Certificate (1) (1) (2).pdf" });
        const cutBtn1 = makeEl("button", { text: "×" });
        cutBtn1.click = () => { cut1_56 = true; fileNameEl1.innerText = ""; fileNameEl1.textContent = ""; };
        const preview1 = makeEl("div", {}, [fileNameEl1, cutBtn1]);
        const inp1 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp1.dispatchEvent = (ev) => { if (ev.type === "change" && inp1.files && inp1.files[0]) attachedName1_56 = inp1.files[0].name; };
        const zone1 = makeEl("div", {}, [heading1, combo1, preview1, inp1]);

        const heading2 = makeEl("div", { text: "Verify phone number" });
        const combo2 = makeEl("div", { role: "combobox", text: "Select a document type" });
        const optBizReg2 = makeEl("div", { role: "option", text: "Business registration or licence document" });
        optBizReg2.click = () => { combo2.innerText = optBizReg2.innerText; combo2.textContent = optBizReg2.innerText; };
        const list2 = makeEl("div", { role: "listbox" }, [optBizReg2]);
        const fileNameEl2 = makeEl("div", { text: "Print _ Udyam Registration Certificate (1) (1) (2).pdf" });
        const cutBtn2 = makeEl("button", { text: "×" });
        cutBtn2.click = () => { cut2_56 = true; fileNameEl2.innerText = ""; fileNameEl2.textContent = ""; };
        const preview2 = makeEl("div", {}, [fileNameEl2, cutBtn2]);
        const inp2 = makeEl("input", { type: "file", accept: ".pdf,.jpg,.png" });
        inp2.dispatchEvent = (ev) => { if (ev.type === "change" && inp2.files && inp2.files[0]) attachedName2_56 = inp2.files[0].name; };
        const zone2 = makeEl("div", {}, [heading2, combo2, list2, preview2, inp2]);

        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked56 = true; };
        const dlg = makeEl("div", { role: "dialog" }, [title56, zone1, zone2, nextBtn]);
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "Upload documents Verify legal business name UDYAM registration certificate (MSME) Print _ Udyam Registration Certificate (1) (1) (2).pdf Verify phone number Select a document type Print _ Udyam Registration Certificate (1) (1) (2).pdf Back Next";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const pilot56 = makePilot(doc, state);
    const r56 = await pilot56.executeSingleStepNow();
    assert.equal(cut1_56, true, "Zone 1 ka apna × dabna chahiye (galat pre-added file)");
    assert.equal(cut2_56, true, "Zone 2 ka apna × ALAG se dabna chahiye (pehle cross se dusra nahi katta)");
    assert.equal(attachedName1_56, "Print _ Udyam Registration Certificate (23).pdf", "Zone 1 (MSME) me stored original PDF upload hona chahiye");
    assert.equal(attachedName2_56, "Print _ Udyam Registration Certificate (23).pdf", "Zone 2 (Business registration/licence) me bhi wahi original PDF upload hona chahiye");
    assert.equal(nextClicked56, true, "Dono zones ready hon tabhi Next dabna chahiye");
    assert.equal(r56.attached_all_zones, true);
    console.log("✓ Test 56 PASS: dono zone ke × alag-alag cut, original MSME dono sections mein upload (1=MSME, 2=Business registration/licence), Next");
  }


  // TEST 57: User screenshot 03-08 mirror — "Create your WhatsApp profile"
  //          me Facebook ne display name PEHLE SE bhar rakha hai
  //          ("VIVEK Agency") aur Category khaali hai. Pilot ko naam EDIT
  //          NAHI karna (PDF ka business name alag hai — tab bhi nahi), sirf
  //          Category = Professional Services select karke Continue dabana.
  {
    let trigClicked57 = false, catClicked57 = false, dispOnlyClicked57 = false, nextClicked57 = false;
    let dnEl57 = null;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Create your WhatsApp profile" });
        const l1 = makeEl("label", { for: "dn", text: "WhatsApp business display name" });
        dnEl57 = makeEl("input", { id: "dn", value: "VIVEK Agency" });
        const l2 = makeEl("label", { for: "an", text: "Account name" });
        const anEl57 = makeEl("input", { id: "an", value: "" });
        const catLabelEl = makeEl("div", { text: "Category" });
        const catSubEl = makeEl("div", { text: "Select the category that best describes your business." });
        const catTrig = makeEl("div", { role: "combobox" }, [makeEl("svg", {})]);
        const catField = makeEl("div", {}, [catLabelEl, catSubEl, catTrig]);
        catLabelEl.parentElement = catField; catSubEl.parentElement = catField; catTrig.parentElement = catField;
        catTrig.click = () => {
          trigClicked57 = true;
          const li = makeEl("div", { role: "listbox" });
          const opt = makeEl("div", { role: "option", text: "Professional Services" });
          opt.click = () => { catClicked57 = true; catTrig.innerText = "Professional Services"; catTrig.textContent = "Professional Services"; };
          li.children.push(opt); opt.parentElement = li;
          li.parentElement = catField;
          catField.children.push(li);
        };
        const dispOnly = makeEl("div", { role: "radio", "aria-label": "Display name only", text: "Display name only" });
        dispOnly.click = () => { dispOnlyClicked57 = true; dispOnly._attrs["aria-checked"] = "true"; };
        const contBtn = makeEl("div", { role: "button", text: "Continue" });
        contBtn.click = () => { nextClicked57 = true; };
        dlg.children.push(l1, dnEl57, l2, anEl57, catField, dispOnly, contBtn);
        [l1, dnEl57, l2, anEl57, catField, dispOnly, contBtn].forEach((c) => { c.parentElement = dlg; });
        catField.parentElement = dlg;
        body.children.push(dlg); dlg.parentElement = body;
        body.innerText = "WhatsApp accounts Create your WhatsApp profile WhatsApp business display name Account name Category Select the category that best describes your business Display name only Back Continue";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts"
    );
    const pilot57 = makePilot(doc, state);
    await pilot57.executeSingleStepNow();
    assert.equal(dnEl57.value, "VIVEK Agency", "Facebook pre-filled display name must NOT be edited/overwritten (user instruction)");
    assert.equal(trigClicked57, true, "Empty Category trigger must be opened");
    assert.equal(catClicked57, true, "'Professional Services' option must be tapped (sirf category select karni hai)");
    assert.equal(dispOnlyClicked57, true, "'Display name only' must still be selected when offered (purana vyavhaar)");
    assert.equal(nextClicked57, true, "Continue must be tapped after category selection");
    assert.ok(pilot57.getSnapshot().logs.map((l) => l.text).join(" | ").includes("edit nahi kiya"), "Log must state the pre-filled name was kept unedited");
    console.log("✓ Test 57 PASS: screenshot mirror — pre-filled display name untouched, Category=Professional Services selected, Continue clicked");
  }


  // TEST 58: Dashboard choice = 'Registered' (naya default, v3.2.24) — BM
  //          verification form Udyam document se match karega: 'Registered'
  //          radio tap hona chahiye ('Not yet registered' NAHI), phir Next.
  //          (Registration Number field aaye to identity screen par PDF wala
  //          Udyam number bharta hai — uska coverage Test 8 me hai.)
  {
    let regClicked58 = false, notRegClicked58 = false, nextClicked58 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select your business type Is your business officially registered?" });
        const radGroup = makeEl("div", {});
        const rReg = makeEl("div", { role: "radio", "aria-label": "Registered My business is registered in my country", text: "Registered" });
        rReg.click = () => { regClicked58 = true; rReg._attrs["aria-checked"] = "true"; };
        const rNot = makeEl("div", { role: "radio", "aria-label": "Not yet registered", text: "Not yet registered" });
        rNot.click = () => { notRegClicked58 = true; rNot._attrs["aria-checked"] = "true"; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked58 = true; };
        radGroup.children.push(rReg, rNot);
        dlg.children.push(radGroup, nextBtn);
        body.children.push(dlg);
        body.innerText = "Select your business type Is your business officially registered? Registered Not yet registered";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const st58 = makeRealUdyamState("https://ajtraders.in");
    st58.pilot_config.registration_status_choice = "Registered";
    const pilot58 = makePilot(doc, st58);
    await pilot58.executeSingleStepNow();
    assert.equal(regClicked58, true, "Dashboard choice 'Registered': must click 'Registered' radio (form matches Udyam document)");
    assert.equal(notRegClicked58, false, "Must NOT click 'Not yet registered' when dashboard choice is 'Registered'");
    assert.equal(nextClicked58, true, "Next must be clicked after Registered selection");
    assert.ok(pilot58.getSnapshot().logs.map((l) => l.text).join(" | ").includes("Registration Status = Registered"), "Log must show Registered selection");
    console.log("✓ Test 58 PASS: Registration Status = dashboard choice 'Registered' selected & Next clicked (verification-approval friendly)");
  }

  // TEST 59: Dashboard choice set hi nahi hai (purani saved profile) — naya
  //          DEFAULT 'Registered' lagna chahiye (engine/pilot fallback).
  {
    let regClicked59 = false, notRegClicked59 = false, nextClicked59 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dlg = makeEl("div", { role: "dialog", text: "Select your business type Is your business officially registered?" });
        const radGroup = makeEl("div", {});
        const rReg = makeEl("div", { role: "radio", "aria-label": "Registered My business is registered in my country", text: "Registered" });
        rReg.click = () => { regClicked59 = true; rReg._attrs["aria-checked"] = "true"; };
        const rNot = makeEl("div", { role: "radio", "aria-label": "Not yet registered", text: "Not yet registered" });
        rNot.click = () => { notRegClicked59 = true; rNot._attrs["aria-checked"] = "true"; };
        const nextBtn = makeEl("div", { role: "button", text: "Next" });
        nextBtn.click = () => { nextClicked59 = true; };
        radGroup.children.push(rReg, rNot);
        dlg.children.push(radGroup, nextBtn);
        body.children.push(dlg);
        body.innerText = "Select your business type Is your business officially registered? Registered Not yet registered";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center"
    );
    const st59 = makeRealUdyamState("https://ajtraders.in");
    delete st59.pilot_config.registration_status_choice;
    const pilot59 = makePilot(doc, st59);
    await pilot59.executeSingleStepNow();
    assert.equal(regClicked59, true, "Unset dashboard choice must default to 'Registered' (new default v3.2.24)");
    assert.equal(notRegClicked59, false, "Must NOT fall back to 'Not yet registered' anymore");
    assert.equal(nextClicked59, true, "Next must be clicked after default Registered selection");
    console.log("✓ Test 59 PASS: unset registration choice defaults to 'Registered' (dashboard default)");
  }


  // TEST 60: Tagda scan — virtualized switcher menu sirf pehle 3 portfolios
  //          render karta hai; neeche scroll karne par agle batches aate
  //          hain. Scan ko scroll karke SAARE (8) portfolios pakadne hain.
  {
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { "aria-label": "Current Trader", text: "Current Trader" });
        const lb = makeEl("div", { role: "listbox" });
        lb.scrollHeight = 900;
        lb.clientHeight = 300;
        let scrollTop60 = 0;
        let batch60 = 1;
        const renderBatch60 = (n) => {
          lb.children = [];
          const items =
            n === 1
              ? [["Batch One A", "1111111111111"], ["Batch One B", "2222222222222"], ["Batch One C", "3333333333333"]]
              : n === 2
                ? [["Batch Two D", "4444444444444"], ["Batch Two E", "5555555555555"], ["Batch Two F", "6666666666666"]]
                : [["Batch Three G", "7777777777777"], ["Batch Three H", "8888888888888"]];
          for (const [nm, bid] of items) {
            const o = makeEl("div", { role: "option", text: `${nm} ${bid}` });
            o.parentElement = lb;
            lb.children.push(o);
          }
        };
        Object.defineProperty(lb, "scrollTop", {
          configurable: true,
          get() { return scrollTop60; },
          set(v) {
            scrollTop60 = v;
            if (scrollTop60 >= 200 && batch60 === 1) { batch60 = 2; renderBatch60(2); }
            else if (scrollTop60 >= 450 && batch60 === 2) { batch60 = 3; renderBatch60(3); }
          },
        });
        trig.click = () => {
          trig.parentElement = body;
          lb.parentElement = body;
          if (!body.children.includes(lb)) body.children.push(lb);
          renderBatch60(1);
        };
        trig.parentElement = body;
        body.children.push(trig);
        body.innerText = "Current Trader\nBusiness portfolio ID: 1111111111111\nSettings";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res60 = await engine.scanBusinessPortfolios(doc);
    const ids60 = (res60.candidates || []).map((c) => c.id).sort();
    assert.deepEqual(
      ids60,
      ["1111111111111", "2222222222222", "3333333333333", "4444444444444", "5555555555555", "6666666666666", "7777777777777", "8888888888888"],
      `Virtualized switcher scroll-harvest must find ALL 8 portfolios (got ${JSON.stringify(ids60)})`
    );
    console.log("✓ Test 60 PASS: virtualized switcher — scroll karke saare 8 portfolios harvest hue");
  }

  // TEST 61: Tagda scan — switcher sirf current portfolio dikhata hai, baaki
  //          portfolios page ke data-attributes aur <script> JSON me chhupe
  //          hain. Scan un sab ko bhi pakadne chahiye (attr + script harvest).
  {
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { "aria-label": "Current Trader", text: "Current Trader" });
        trig.click = () => {
          const menu = makeEl("div", { role: "menu" });
          const only = makeEl("div", { role: "menuitem", text: "Current Trader 1111111111111" });
          only.parentElement = menu;
          menu.children.push(only);
          menu.parentElement = body;
          body.children.push(menu);
        };
        trig.parentElement = body;
        body.children.push(trig);
        const attrEl = makeEl("div", { "data-business-id": "6666666666666", text: "Attr Six Traders" });
        attrEl.parentElement = body;
        body.children.push(attrEl);
        const s1 = makeEl("script", {});
        s1.textContent = '{"businesses":[{"business_id":"7777777777777","name":"Script Seven Traders"},{"business_id":8888888888888,"name":"Script Eight Traders"}]}';
        s1.parentElement = body;
        body.children.push(s1);
        body.innerText = "Current Trader\nBusiness portfolio ID: 1111111111111\nSettings";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res61 = await engine.scanBusinessPortfolios(doc);
    const ids61 = (res61.candidates || []).map((c) => c.id).sort();
    assert.deepEqual(
      ids61,
      ["1111111111111", "6666666666666", "7777777777777", "8888888888888"],
      `Attr + script harvest must find hidden portfolios too (got ${JSON.stringify(ids61)})`
    );
    const cand777 = (res61.candidates || []).find((c) => c.id === "7777777777777");
    assert.equal(cand777 && cand777.name, "Script Seven Traders", "Script JSON se naam bhi pair hona chahiye");
    const cand666 = (res61.candidates || []).find((c) => c.id === "6666666666666");
    assert.ok(cand666 && /Attr Six/.test(cand666.name || ""), "data-business-id element se naam aana chahiye");
    console.log("✓ Test 61 PASS: switcher ke bahar chhupe portfolios (data-attr + script JSON) bhi mile naam samet");
  }

  // TEST 62: Create Portfolio from PDF — switcher kholkar "Create a business
  //          portfolio" tap, wizard me Portfolio name = PDF business name,
  //          First/Last name = proprietor (PDF), Email = PDF official email,
  //          phir Create dabna chahiye.
  {
    let trigClicked62 = false, createItemClicked62 = false, createBtnClicked62 = false;
    let pfNameEl62 = null, firstEl62 = null, lastEl62 = null, emailEl62 = null;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { "aria-label": "OLD PORTFOLIO", text: "OLD PORTFOLIO" });
        trig.click = () => {
          trigClicked62 = true;
          const menu = makeEl("div", { role: "menu" });
          const item = makeEl("div", { role: "menuitem", text: "Create a business portfolio" });
          item.click = () => {
            createItemClicked62 = true;
            const dlg = makeEl("div", { role: "dialog" });
            const h = makeEl("h2", { text: "Create a business portfolio" });
            const l1 = makeEl("label", { for: "pf62-name", text: "Business name" });
            pfNameEl62 = makeEl("input", { id: "pf62-name", value: "" });
            const l2 = makeEl("label", { for: "pf62-first", text: "First name" });
            firstEl62 = makeEl("input", { id: "pf62-first", value: "" });
            const l3 = makeEl("label", { for: "pf62-last", text: "Last name" });
            lastEl62 = makeEl("input", { id: "pf62-last", value: "" });
            const l4 = makeEl("label", { for: "pf62-email", text: "Email address" });
            emailEl62 = makeEl("input", { id: "pf62-email", type: "email", value: "" });
            const createBtn = makeEl("button", { text: "Create" });
            createBtn.click = () => { createBtnClicked62 = true; };
            dlg.children.push(h, l1, pfNameEl62, l2, firstEl62, l3, lastEl62, l4, emailEl62, createBtn);
            [h, l1, pfNameEl62, l2, firstEl62, l3, lastEl62, l4, emailEl62, createBtn].forEach((c) => { c.parentElement = dlg; });
            dlg.parentElement = body;
            body.children.push(dlg);
          };
          item.parentElement = menu;
          menu.children.push(item);
          menu.parentElement = body;
          body.children.push(menu);
        };
        trig.parentElement = body;
        body.children.push(trig);
        body.innerText = "OLD PORTFOLIO\nBusiness portfolio ID: 9999999999999\nSettings";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=9999999999999"
    );
    const st62 = makeRealUdyamState("https://ajtraders.in");
    st62.fields.proprietor_name = { value: "Raju Gupta", source: "pdf" };
    const pilot62 = makePilot(doc, st62);
    const r62 = await pilot62.requestCreatePortfolio();
    assert.equal(r62.ok, true, `Create Portfolio must succeed (got ${JSON.stringify(r62)})`);
    assert.equal(r62.stage, "created");
    assert.equal(trigClicked62, true, "Switcher trigger khulna chahiye");
    assert.equal(createItemClicked62, true, "'Create a business portfolio' item tap hona chahiye");
    assert.equal(pfNameEl62.value, "A J TRADERS", "Portfolio name = PDF business name");
    assert.equal(firstEl62.value, "Raju", "First name = proprietor pehla naam");
    assert.equal(lastEl62.value, "Gupta", "Last name = proprietor aakhri naam");
    assert.equal(emailEl62.value, "shubhamshubham74649@gmal.com", "Email = PDF official email");
    assert.equal(createBtnClicked62, true, "Create button dabna chahiye");
    console.log("✓ Test 62 PASS: Create Portfolio from PDF — wizard fill (naam/proprietor/email) + Create tap");
  }

  // TEST 63: Create Portfolio guard — PDF/profile me official email hi nahi
  //          to switcher kholna hi nahi chahiye; pehle email mangna chahiye
  //          (kuch fabricate nahi hota).
  {
    let trigClicked63 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { "aria-label": "OLD PORTFOLIO", text: "OLD PORTFOLIO" });
        trig.click = () => { trigClicked63 = true; };
        trig.parentElement = body;
        body.children.push(trig);
        body.innerText = "OLD PORTFOLIO\nBusiness portfolio ID: 9999999999999\nSettings";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=9999999999999"
    );
    const st63 = makeRealUdyamState("https://ajtraders.in");
    st63.fields.official_email = { value: "", source: "missing" };
    const pilot63 = makePilot(doc, st63);
    const r63 = await pilot63.requestCreatePortfolio();
    assert.equal(r63.ok, false);
    assert.equal(r63.stage, "missing_email", "Bina email ke create aage nahi badhna chahiye");
    assert.equal(trigClicked63, false, "Email missing ho to switcher kholna hi nahi chahiye (guard)");
    assert.ok(String(r63.message || "").includes("email nahi mila"), "User ko saaf wajah dikhni chahiye");
    console.log("✓ Test 63 PASS: Create Portfolio email guard — bina genuine email switcher nahi khulta");
  }


  // TEST 64: Scan safety (live screenshot 03-43) — switcher tap ke baad Meta
  //          ka "Remove yourself from VIVEK Agency" dialog khul jata hai.
  //          Scan ko DANGER button ("Leave VIVEK Agency") KABHI nahi dabana;
  //          Cancel dabakar dialog band karna hai aur dangerPopup=true
  //          report karna hai, taaki user ko warning dikhe.
  {
    let trigClicks64 = 0, cancelClicked64 = false, leaveClicked64 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { "aria-label": "VIVEK Agency", text: "VIVEK Agency" });
        trig.click = () => {
          trigClicks64 += 1;
          if (trigClicks64 > 1) return;
          const menu = makeEl("div", { role: "listbox" });
          const only = makeEl("div", { role: "option", text: "VIVEK Agency 1111111111111" });
          only.parentElement = menu;
          menu.children.push(only);
          menu.parentElement = body;
          body.children.push(menu);
          const dlg = makeEl("div", { role: "dialog" });
          const h = makeEl("div", { text: "Remove yourself from VIVEK Agency" });
          const p = makeEl("div", { text: "If you remove yourself from VIVEK Agency, you won't have access to any of the ad accounts and Pages assigned to you." });
          const cancelBtn = makeEl("button", { text: "Cancel" });
          cancelBtn.click = () => { cancelClicked64 = true; body.children = body.children.filter((c) => c !== dlg); };
          const leaveBtn = makeEl("button", { text: "Leave VIVEK Agency" });
          leaveBtn.click = () => { leaveClicked64 = true; };
          dlg.children.push(h, p, cancelBtn, leaveBtn);
          [h, p, cancelBtn, leaveBtn].forEach((c) => { c.parentElement = dlg; });
          dlg.parentElement = body;
          body.children.push(dlg);
        };
        trig.parentElement = body;
        body.children.push(trig);
        body.innerText = "VIVEK Agency\nBusiness portfolio ID: 1111111111111\nSettings";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res64 = await engine.scanBusinessPortfolios(doc);
    assert.equal(leaveClicked64, false, "SAFETY: 'Leave VIVEK Agency' (danger) button KABHI nahi dabna chahiye");
    assert.equal(cancelClicked64, true, "Remove-dialog Cancel dabakar band hona chahiye");
    assert.equal(res64.dangerPopup, true, "dangerPopup=true report hona chahiye taaki user ko warning dikhe");
    assert.ok(trigClicks64 <= 2, `Danger dialog ke baad retry taps nahi hone chahiye (trigClicks=${trigClicks64})`);
    console.log("✓ Test 64 PASS: scan safety — 'Remove yourself from' dialog Cancel se band, Leave kabhi nahi dabaya, warning report");
  }

  // TEST 65: Trigger safety — page par sirf "Remove business portfolio from
  //          account" jaisa khatarnaak element hai to scan use trigger
  //          bana kar TAP hi nahi karega (finder use skip karta hai).
  {
    let removeClicked65 = false;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const danger = makeEl("button", { "aria-label": "Remove business portfolio from account", text: "Remove business portfolio from account" });
        danger.click = () => { removeClicked65 = true; };
        danger.parentElement = body;
        body.children.push(danger);
        body.innerText = "Current Trader\nBusiness portfolio ID: 1111111111111\nSettings";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res65 = await engine.scanBusinessPortfolios(doc);
    assert.equal(removeClicked65, false, "SAFETY: Remove wala element trigger ban kar tap NAHI hona chahiye");
    const ids65 = (res65.candidates || []).map((c) => c.id);
    assert.deepEqual(ids65, ["1111111111111"], `Sirf URL wala current portfolio milna chahiye (got ${JSON.stringify(ids65)})`);
    console.log("✓ Test 65 PASS: trigger finder remove/delete elements skip karta hai — khatarnaak element tap nahi hua");
  }


  // TEST 66: Cookie/storage harvest (user suggestion v3.2.26) — switcher
  //          tap kiye BINA cookies + localStorage se business IDs milne
  //          chahiye; storage JSON me naam id ke saath pair banta hai, aur
  //          c_user jaisa dusra cookie BM ID nahi banta.
  {
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { "aria-label": "Current Trader", text: "Current Trader" });
        trig.parentElement = body;
        body.children.push(trig);
        body.innerText = "Current Trader\nBusiness portfolio ID: 1111111111111\nSettings";
        body.textContent = body.innerText;
        const fakeStore = {
          _data: {
            selectedBusiness: '{"business_id":"4444444444444","name":"Cookie Four Traders"}',
            junk: "no ids here at all, just some random text value",
          },
          get length() { return Object.keys(this._data).length; },
          key(i) { return Object.keys(this._data)[i] || null; },
          getItem(k) { return k in this._data ? this._data[k] : null; },
        };
        body._ls66 = fakeStore;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    doc.cookie = "c_user=999888777; datr=abc123; business_id=5555555555555; wd=412x915";
    doc.defaultView = { localStorage: doc.body._ls66, sessionStorage: null };
    const res66 = await engine.scanBusinessPortfolios(doc);
    const ids66 = (res66.candidates || []).map((c) => c.id);
    assert.ok(ids66.includes("1111111111111"), "current URL portfolio milna chahiye");
    assert.ok(ids66.includes("5555555555555"), `cookie se business_id milna chahiye (got ${JSON.stringify(ids66)})`);
    assert.ok(ids66.includes("4444444444444"), `localStorage se business_id milna chahiye (got ${JSON.stringify(ids66)})`);
    const cand444 = (res66.candidates || []).find((c) => c.id === "4444444444444");
    assert.equal(cand444 && cand444.name, "Cookie Four Traders", "storage JSON se naam pair hona chahiye");
    assert.ok(!ids66.includes("999888777"), "c_user cookie ko BM ID nahi samajhna chahiye");
    console.log("✓ Test 66 PASS: cookie + localStorage se business IDs (bina switcher tap), naam pair, c_user excluded");
  }


  // TEST 67: React FIBER harvest (live screenshot: Satyam/Dinesh/Hazel
  //          switcher — items par sirf naam + "0 business assets", IDs DOM
  //          me nahi). Item fiber memoizedProps me business {id,name} hona
  //          chahiye; menu-attr item par data-business-id bhi milega.
  {
    let trigClicks67 = 0;
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const trig = makeEl("button", { "aria-label": "Satyam Computer Services Ltd", text: "Satyam Computer Services Ltd" });
        trig.click = () => {
          trigClicks67 += 1;
          if (trigClicks67 > 1) return;
          const menu = makeEl("div", { role: "listbox" });
          const item1 = makeEl("div", { role: "option", text: "Dinesh Electricals" });
          item1["__reactFiber$test67"] = {
            memoizedProps: { business: { id: "2222222222222", name: "Dinesh Electricals" } },
            return: { memoizedProps: { businessCount: 3 }, return: null },
          };
          const item2 = makeEl("div", { role: "option", text: "Hazel enterprises" });
          item2["__reactFiber$test67"] = {
            memoizedProps: { label: "Hazel enterprises" },
            return: {
              memoizedProps: {
                businesses: [
                  { id: "3333333333333", name: "Hazel enterprises" },
                  { id: "4444444444444", name: "Menu Attr Traders" },
                ],
              },
              return: null,
            },
          };
          const item3 = makeEl("div", { role: "option", text: "Attr Traders" });
          const span3 = makeEl("span", { text: "" });
          span3.attributes = [{ name: "data-business-id", value: "5555555555555" }];
          span3.parentElement = item3;
          item3.children.push(span3);
          [item1, item2, item3].forEach((c) => { c.parentElement = menu; });
          menu.children.push(item1, item2, item3);
          menu.parentElement = body;
          body.children.push(menu);
        };
        trig.parentElement = body;
        body.children.push(trig);
        body.innerText = "Satyam Computer Services Ltd\nBusiness portfolio ID: 1111111111111\nSecurity Centre\nSettings";
        body.textContent = body.innerText;
      },
      "https://business.facebook.com/latest/settings/security_center?business_id=1111111111111"
    );
    const res67 = await engine.scanBusinessPortfolios(doc);
    const ids67 = (res67.candidates || []).map((c) => c.id);
    assert.ok(ids67.includes("1111111111111"), "current URL portfolio milna chahiye");
    assert.ok(ids67.includes("2222222222222"), `fiber business{id,name} se ID milna chahiye (got ${JSON.stringify(ids67)})`);
    assert.ok(ids67.includes("3333333333333"), `fiber businesses[] array se ID milna chahiye (got ${JSON.stringify(ids67)})`);
    assert.ok(ids67.includes("4444444444444"), `fiber businesses[] dusra ID milna chahiye (got ${JSON.stringify(ids67)})`);
    assert.ok(ids67.includes("5555555555555"), `menu data-business-id attr se ID milna chahiye (got ${JSON.stringify(ids67)})`);
    const c2222 = (res67.candidates || []).find((c) => c.id === "2222222222222");
    assert.equal(c2222 && c2222.name, "Dinesh Electricals", "fiber se naam pair hona chahiye");
    const c4444 = (res67.candidates || []).find((c) => c.id === "4444444444444");
    assert.equal(c4444 && c4444.name, "Menu Attr Traders", "fiber array se naam pair hona chahiye");
    console.log("✓ Test 67 PASS: React fiber memoizedProps + menu-attr se saare switcher portfolios mile naam samet");
  }

  // TEST 68: Country selection-list (user: "india list type mein select
  //          Krna hai typing wala nhi hai") — trigger ek baar click hokar
  //          menu KHULTA hai; India virtualized row hai (scrollTop >= 1500
  //          par hi render/visible). Purana code dusri attempt me trigger
  //          dobara click karke menu BAND kar deta tha aur select fail tha.
  {
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const scope = makeEl("div", { id: "editor" });
        let menuOpen68 = false;
        let revealed68 = false;
        let st68 = 0;
        const trig = makeEl("button", { role: "combobox", "aria-haspopup": "listbox", text: "Select country" });
        trig.onclick = () => { menuOpen68 = !menuOpen68; };
        const list = makeEl("div", { role: "listbox" });
        list.scrollHeight = 6000;
        list.clientHeight = 300;
        Object.defineProperty(list, "scrollTop", {
          get: () => st68,
          set: (v) => { st68 = v; if (v >= 1500) revealed68 = true; },
        });
        list.getBoundingClientRect = () =>
          menuOpen68
            ? { top: 100, left: 100, width: 240, height: 300, bottom: 400, right: 340 }
            : { top: 5000, left: 100, width: 0, height: 0, bottom: 5000, right: 100 };
        const india = makeEl("div", { role: "option", text: "India" });
        india.getBoundingClientRect = () =>
          revealed68
            ? { top: 100, left: 100, width: 240, height: 36, bottom: 136, right: 340 }
            : { top: 5000, left: 100, width: 0, height: 0, bottom: 5000, right: 100 };
        let indiaClicked68 = false;
        india.click = () => { indiaClicked68 = true; trig._text = "India"; };
        india.parentElement = list;
        list.children.push(india);
        trig.parentElement = scope;
        list.parentElement = scope;
        scope.children.push(trig, list);
        scope.parentElement = body;
        body.children.push(scope);
        body.innerText = "Business details Country";
        body._scope68 = scope;
        body._trig68 = trig;
        body._indiaClicked68 = () => indiaClicked68;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res68 = await engine.selectCustomDropdownOption(doc, /country|select|india/i, /^india$/i, doc.body._scope68);
    assert.equal(res68.selected, true, `Country list se India select hona chahiye (got ${JSON.stringify(res68)})`);
    assert.equal(doc.body._indiaClicked68(), true, "India row par tap hona chahiye");
    assert.equal(doc.body._trig68.clickCount, 1, `Trigger sirf EK baar click hona chahiye — menu toggle-close nahi (got ${doc.body._trig68.clickCount})`);
    console.log("✓ Test 68 PASS: Country India selection-list scroll karke tap, trigger ek hi baar click (menu band nahi hua)");
  }

  // TEST 69: Website derivation (user rule) — PDF me website blank ho to
  //          business name slug + .carrd.co; bina-scheme domain ko https://
  //          mile; asli PDF website ho to wahi use ho.
  {
    const buildSiteDoc = () => {
      let refs = {};
      const { doc } = createFakeDOM(
        ({ makeEl, body }) => {
          // Editor-open fixture (Test 2 pattern): dialog + label[for] +
          // inputs + Save — warna engine "needs_open_business_edit" deta hai.
          const dialog = makeEl("div", { role: "dialog", text: "Edit business details Legal business name Website" });
          const lbl = makeEl("label", { for: "w1", text: "Website" });
          const inp = makeEl("input", { id: "w1", type: "text", "aria-label": "Website" });
          const lbl2 = makeEl("label", { for: "b1", text: "Legal business name" });
          const inp2 = makeEl("input", { id: "b1", type: "text", "aria-label": "Legal business name" });
          const sBtn = makeEl("div", { role: "button", text: "Save" });
          [lbl, inp, lbl2, inp2, sBtn].forEach((c) => { c.parentElement = dialog; dialog.children.push(c); });
          dialog.parentElement = body;
          body.children.push(dialog);
          body.innerText = "Edit business details Legal business name Website";
          body.textContent = body.innerText;
          refs = { inp, inp2 };
        },
        "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
      );
      return { doc, refs };
    };
    const siteState = (fields) => ({ mode: "pdf", is_demo: false, fields, pilot_config: {} });
    {
      const { doc, refs } = buildSiteDoc();
      engine.autofillVisibleFormFields(doc, siteState({
        business_name: { value: "Vivek Parmacy" },
        website: { value: "" },
      }));
      assert.equal(refs.inp.value, "https://vivekparmacy.carrd.co", `blank website par business-name carrd slug banna chahiye (got '${refs.inp.value}')`);
    }
    {
      const { doc, refs } = buildSiteDoc();
      engine.autofillVisibleFormFields(doc, siteState({
        business_name: { value: "Vivek Parmacy" },
        website: { value: "realshop.in" },
      }));
      assert.equal(refs.inp.value, "https://realshop.in", `bina-scheme PDF domain ko https:// milna chahiye (got '${refs.inp.value}')`);
    }
    {
      const { doc, refs } = buildSiteDoc();
      engine.autofillVisibleFormFields(doc, siteState({
        business_name: { value: "Vivek Parmacy" },
        website: { value: "https://ajtraders.in" },
      }));
      assert.equal(refs.inp.value, "https://ajtraders.in", `asli PDF website hi use honi chahiye (got '${refs.inp.value}')`);
    }
    console.log("✓ Test 69 PASS: website blank -> business-name slug .carrd.co; bina-scheme -> https://; asli website as-is");
  }


  // TEST 70: BM Graph token helpers (v3.2.28 — dusre working extension
  //          "FB Ads Manager Suite" se liya gaya asli tareeka): page HTML
  //          se EAA token parse (saare patterns + reject cases), fake doc
  //          ke <script> se extract, aur /me/businesses data normalize
  //          (id valid/dedupe, verification_status carry, source=graph).
  {
    const tok70 = "EAAB" + "Ab3dEf7h".repeat(10);
    assert.equal(engine.parseBmAccessTokenFromHtml(`{"access_token":"${tok70}"}`), tok70, "access_token JSON pattern");
    assert.equal(engine.parseBmAccessTokenFromHtml(`window.__accessToken = "${tok70}";`), tok70, "__accessToken pattern");
    assert.equal(engine.parseBmAccessTokenFromHtml(`"accessToken":"${tok70}"`), tok70, "accessToken pattern");
    assert.equal(engine.parseBmAccessTokenFromHtml(`noise EAAG${"x".repeat(70)} tail`), "EAAG" + "x".repeat(70), "bare EAAG token");
    assert.equal(engine.parseBmAccessTokenFromHtml(`"access_token":"EAAshort"`), "", "chhota token reject hona chahiye");
    assert.equal(engine.parseBmAccessTokenFromHtml(`"access_token":"ZZZZ${"x".repeat(70)}"`), "", "non-EAA token reject hona chahiye");
    assert.equal(engine.parseBmAccessTokenFromHtml(""), "", "khali HTML par khali token");
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const sc = makeEl("script", { text: `bootload({"access_token":"${tok70}"});` });
        sc.parentElement = body;
        body.children.push(sc);
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    assert.equal(engine.extractBmAccessTokenFromDoc(doc), tok70, "doc ke script text se token extract hona chahiye");
    const norm70 = engine.normalizeGraphBusinesses([
      { id: "123456789012345", name: "Satyam Computer Services Ltd", verification_status: "verified" },
      { id: "2222222222222", name: "Dinesh Electricals", verification_status: "pending" },
      { id: "bad-id", name: "Junk Name" },
      { id: "123456789012345", name: "Duplicate Entry" },
      { id: "3333333333333" },
    ]);
    assert.equal(norm70.length, 3, `junk/dedupe ke baad 3 hi candidates (got ${norm70.length})`);
    assert.equal(norm70[0].name, "Satyam Computer Services Ltd");
    assert.equal(norm70[0].verification_status, "verified", "verification_status carry hona chahiye");
    assert.equal(norm70[0].source, "graph");
    assert.equal(norm70[1].verification_status, "pending");
    assert.equal(norm70[2].name, "", "naam na ho to khali (dashboard me ID dikhega)");
    console.log("✓ Test 70 PASS: EAA token parse/extract (reject cases samet) + Graph businesses normalize");
  }


  // TEST 71: Country India dedicated routine (live screenshot IMG_0226xx) —
  //          editor ka Country trigger BILKUL KHALI hai (koi text nahi),
  //          listbox portal me hai (dialog ke bahar), India row virtualized
  //          hai (scrollTop >= 2000 par hi visible), aur paas me phone ka
  //          "Country code" combobox decoy hai. Routine ko label[for] se
  //          trigger pehchanna hai, phone-code ko NAHI chhuna, menu EK baar
  //          kholna hai, listbox scroll karke India tap karna hai.
  {
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const dialog = makeEl("div", { role: "dialog", text: "Edit business details Legal name of business Country Business phone number" });
        const lblName = makeEl("label", { for: "n1", text: "Legal name of business" });
        const nameInp = makeEl("input", { id: "n1", value: "SHUBHAM STORE" });
        const lblCountry = makeEl("label", { for: "c1", text: "Country" });
        const trig = makeEl("div", { id: "c1", role: "combobox", "aria-haspopup": "listbox" }); // khali text!
        let decoyClicked71 = false;
        const lblCode = makeEl("label", { for: "cc1", text: "Country code" });
        const codeTrig = makeEl("div", { id: "cc1", role: "combobox", "aria-haspopup": "listbox", text: "+1" });
        codeTrig.click = () => { decoyClicked71 = true; };
        let open71 = false;
        let revealed71 = false;
        let st71 = 0;
        const portal = makeEl("div", { role: "listbox" });
        portal.scrollHeight = 9000;
        portal.clientHeight = 320;
        Object.defineProperty(portal, "scrollTop", {
          get: () => st71,
          set: (v) => { st71 = v; if (v >= 2000) revealed71 = true; },
        });
        portal.getBoundingClientRect = () =>
          open71
            ? { top: 100, left: 100, width: 300, height: 320, bottom: 420, right: 400 }
            : { top: 5000, left: 100, width: 0, height: 0, bottom: 5000, right: 100 };
        const searchInp = makeEl("input", { type: "search", placeholder: "Search" });
        const af = makeEl("div", { role: "option", text: "Afghanistan" });
        const india = makeEl("div", { role: "option", text: "India" });
        india.getBoundingClientRect = () =>
          revealed71
            ? { top: 100, left: 100, width: 280, height: 36, bottom: 136, right: 380 }
            : { top: 6000, left: 100, width: 0, height: 0, bottom: 6000, right: 100 };
        let indiaClicked71 = false;
        india.click = () => { indiaClicked71 = true; trig._text = "India"; };
        trig.click = () => { trig.clickCount += 1; open71 = !open71; };
        [searchInp, af, india].forEach((c) => { c.parentElement = portal; portal.children.push(c); });
        portal.parentElement = body;
        body.children.push(portal);
        [lblName, nameInp, lblCountry, trig, lblCode, codeTrig].forEach((c) => { c.parentElement = dialog; dialog.children.push(c); });
        dialog.parentElement = body;
        body.children.push(dialog);
        body.innerText = "Edit business details Legal name of business Country Business phone number";
        body._scope71 = dialog;
        body._trig71 = trig;
        body._decoy71 = () => decoyClicked71;
        body._india71 = () => indiaClicked71;
      },
      "https://business.facebook.com/latest/settings/business_info?business_id=1111111111111"
    );
    const res71 = await engine.selectCountryIndia(doc, doc.body._scope71);
    assert.equal(res71.selected, true, `Khali Country trigger se India select hona chahiye (got ${JSON.stringify(res71)})`);
    assert.equal(doc.body._india71(), true, "India row par tap hona chahiye");
    assert.equal(doc.body._trig71.clickCount, 1, `Trigger sirf ek baar click (menu toggle-close nahi) (got ${doc.body._trig71.clickCount})`);
    assert.equal(doc.body._decoy71(), false, "Phone 'Country code' decoy combobox KABHI click nahi hona chahiye");
    assert.equal(doc.body._trig71._text, "India", "Trigger par India dikhna chahiye");
    console.log("✓ Test 71 PASS: khaali Country trigger label se mila, portal listbox scroll karke India tap, phone-code decoy untouched");
  }


  // TEST 72: WhatsApp Category dedicated routine (live laptop screenshot
  //          IMG_025044) — Category trigger KHALI box, label upar alag,
  //          neeche "Show more options" decoy button, display name pehle
  //          se "Shubham Store" bhara. Listbox portal me hai, Professional
  //          Services row virtualized (scrollTop >= 1200 par visible).
  //          Routine ko decoy/display-name ko chhuye BINA category tap
  //          karna hai, trigger sirf EK baar click.
  {
    const { doc } = createFakeDOM(
      ({ makeEl, body }) => {
        const modal = makeEl("div", { role: "dialog", text: "Create your WhatsApp profile WhatsApp business display name Category Show more options" });
        const lblName = makeEl("label", { text: "WhatsApp business display name" });
        const nameInp = makeEl("input", { type: "text", value: "Shubham Store", "aria-label": "WhatsApp business display name" });
        const lblCat = makeEl("label", { for: "cat1", text: "Category" });
        const subCat = makeEl("div", { text: "Select the category that best describes your business." });
        const trig = makeEl("div", { id: "cat1", role: "combobox", "aria-haspopup": "listbox" }); // khali!
        let decoyClicked72 = false;
        const decoy = makeEl("button", { text: "Show more options" });
        decoy.click = () => { decoyClicked72 = true; };
        let open72 = false;
        let revealed72 = false;
        let st72 = 0;
        const portal = makeEl("div", { role: "listbox" });
        portal.scrollHeight = 4000;
        portal.clientHeight = 280;
        Object.defineProperty(portal, "scrollTop", {
          get: () => st72,
          set: (v) => { st72 = v; if (v >= 1200) revealed72 = true; },
        });
        portal.getBoundingClientRect = () =>
          open72
            ? { top: 100, left: 100, width: 340, height: 280, bottom: 380, right: 440 }
            : { top: 5000, left: 100, width: 0, height: 0, bottom: 5000, right: 100 };
        const shop = makeEl("div", { role: "option", text: "Shopping & retail" });
        const prof = makeEl("div", { role: "option", text: "Professional Services" });
        prof.getBoundingClientRect = () =>
          revealed72
            ? { top: 100, left: 100, width: 320, height: 36, bottom: 136, right: 420 }
            : { top: 6000, left: 100, width: 0, height: 0, bottom: 6000, right: 100 };
        const food = makeEl("div", { role: "option", text: "Food & beverage" });
        let profClicked72 = false;
        prof.click = () => { profClicked72 = true; trig._text = "Professional Services"; };
        trig.click = () => { trig.clickCount += 1; open72 = !open72; };
        [shop, prof, food].forEach((c) => { c.parentElement = portal; portal.children.push(c); });
        portal.parentElement = body;
        body.children.push(portal);
        [lblName, nameInp, lblCat, subCat, trig, decoy].forEach((c) => { c.parentElement = modal; modal.children.push(c); });
        modal.parentElement = body;
        body.children.push(modal);
        body.innerText = "Create your WhatsApp profile WhatsApp business display name Category Show more options";
        body._modal72 = modal;
        body._trig72 = trig;
        body._name72 = nameInp;
        body._decoy72 = () => decoyClicked72;
        body._prof72 = () => profClicked72;
      },
      "https://business.facebook.com/latest/settings/whatsapp_accounts?business_id=1352255621312605"
    );
    const res72 = await engine.selectCategoryFromList(doc, doc.body._modal72, "Professional Services");
    assert.equal(res72.selected, true, `Category 'Professional Services' select hona chahiye (got ${JSON.stringify(res72)})`);
    assert.equal(doc.body._prof72(), true, "Professional Services row par tap hona chahiye");
    assert.equal(doc.body._trig72.clickCount, 1, `Category trigger sirf ek baar click (got ${doc.body._trig72.clickCount})`);
    assert.equal(doc.body._decoy72(), false, "'Show more options' decoy button KABHI click nahi hona chahiye");
    assert.equal(doc.body._name72.value, "Shubham Store", "Prefilled display name untouched rehna chahiye");
    assert.equal(doc.body._trig72._text, "Professional Services");
    console.log("✓ Test 72 PASS: khaali Category trigger label se mila, portal list scroll karke Professional Services tap, decoy/name untouched");
  }

  engine.sleep = origSleep;
  console.log("\nALL 72 REAL-SCREEN AUTO-PILOT DOM TESTS PASSED!");
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
