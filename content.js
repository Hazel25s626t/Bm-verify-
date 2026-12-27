/* BM Verify — content.js
 * Injected into https://business.facebook.com/*
 * Drives Meta Business Suite via visible text / aria-label selectors (no obfuscated CSS).
 * Exposes three modules: B (Business Info), C (WhatsApp), D (BM Verify).
 * Never bypasses OTP/CAPTCHA; pauses and shows an on-page banner for human input.
 */
'use strict';

const HOST = 'https://business.facebook.com';

/* ----------------------------- utilities ----------------------------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(level, text) {
  try {
    chrome.runtime.sendMessage({ type: 'log', level, text });
  } catch (e) { /* popup may be closed */ }
}

/**
 * Poll until predicate() returns a truthy value or timeout.
 */
async function waitFor(pred, { timeout = 20000, interval = 250, desc = 'element' } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const r = pred();
      if (r) return r;
    } catch (e) { /* keep polling */ }
    await sleep(interval);
  }
  throw new Error('TIMEOUT waiting for: ' + desc);
}

/** Find first element matching `selector` whose visible text matches. */
function findIn(roots, selector, text, { exact = false } = {}) {
  const list = [];
  (Array.isArray(roots) ? roots : [roots]).forEach((r) => {
    if (!r || !r.querySelectorAll) return;
    r.querySelectorAll(selector).forEach((n) => list.push(n));
  });
  const q = String(text).toLowerCase();
  return list.find((n) => {
    const t = (n.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return exact ? t === q : t.includes(q);
  });
}

async function clickByText(selector, text, opts = {}) {
  const el = await waitFor(() => findIn(document, selector, text, opts), {
    desc: `clickable "${text}" (${selector})`,
  });
  clickEl(el);
  return el;
}

function clickEl(el) {
  el.scrollIntoView({ block: 'center', inline: 'center' });
  try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })); } catch (e) {}
  try { el.click(); } catch (e) {}
}

/* ----------------------------- React-friendly value setting ----------------------------- */
function setValue(el, value) {
  if (!el) return;
  const v = value == null ? '' : String(value);
  el.focus && el.focus();
  if (el.isContentEditable || el.getAttribute && el.getAttribute('contenteditable') === 'true') {
    // contentEditable path
    el.innerHTML = '';
    const tn = document.createTextNode(v);
    el.appendChild(tn);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const proto = Object.getPrototypeOf(el);
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  if (desc && desc.set) {
    desc.set.call(el, v);
  } else {
    el.value = v;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/* ----------------------------- field location ----------------------------- */
function locateField(...needles) {
  const all = Array.from(document.querySelectorAll('input, textarea'));
  for (const n of needles) {
    const lower = n.toLowerCase();
    const found = all.find((el) => {
      const al = (el.getAttribute('aria-label') || '').toLowerCase();
      const ph = (el.getAttribute('placeholder') || '').toLowerCase();
      const id = (el.id || '').toLowerCase();
      const nm = (el.name || '').toLowerCase();
      return al.includes(lower) || ph.includes(lower) || id.includes(lower) || nm.includes(lower);
    });
    if (found) return found;
  }
  // fallback: explicit <label> association
  for (const n of needles) {
    const lab = findIn(document, 'label', n);
    if (lab) {
      const inp = lab.querySelector('input, textarea');
      if (inp) return inp;
    }
  }
  return null;
}

async function fillField(needles, value, label) {
  const el = await waitFor(() => locateField(...needles), { desc: 'field "' + label + '"', timeout: 15000 });
  setValue(el, value);
  log('ok', `  • ${label}: ${value || '(blank)'}`);
  await sleep(150);
}

/* ----------------------------- custom dropdown / radio ----------------------------- */
async function selectOption(triggerText, optionText, { triggerSel = 'div[role="button"], button, [tabindex="0"]', optionSel = '[role="option"], li, div, span' } = {}) {
  const trigger = await waitFor(() => findIn(document, triggerSel, triggerText), {
    desc: `dropdown trigger "${triggerText}"`,
  });
  clickEl(trigger);
  await sleep(450);
  const opt = await waitFor(() => findIn(document, optionSel, optionText), {
    desc: `option "${optionText}"`,
  });
  clickEl(opt);
  await sleep(450);
  log('ok', `  • chose "${optionText}"`);
}

async function clickChoice(text, { sel = '[role="radio"], [role="button"], label, div, span' } = {}) {
  const el = await waitFor(() => findIn(document, sel, text), { desc: `choice "${text}"` });
  clickEl(el);
  await sleep(350);
  log('ok', `  • selected "${text}"`);
}

/* ----------------------------- pause gate + banner ----------------------------- */
let PAUSED = false;
let resumeResolve = null;

function setPaused(v) {
  PAUSED = v;
  if (!v && resumeResolve) {
    const r = resumeResolve;
    resumeResolve = null;
    r();
  }
  try { chrome.storage.local.set({ bm_paused: v }); } catch (e) {}
}

async function gate() {
  if (!PAUSED) return;
  log('warn', '⏸ Paused — waiting for Resume.');
  chrome.runtime.sendMessage({ type: 'paused' });
  await new Promise((res) => { resumeResolve = res; });
  log('info', '▶ Resumed.');
  chrome.runtime.sendMessage({ type: 'resumed' });
}

function bannerCss() {
  return [
    'position:fixed', 'top:14px', 'left:50%', 'transform:translateX(-50%)',
    'z-index:2147483647', 'max-width:440px', 'width:calc(100% - 28px)',
    'background:#11151c', 'color:#e8ecf3', 'border:1px solid #4f7cff',
    'border-radius:14px', 'padding:16px 18px', 'box-shadow:0 12px 40px rgba(0,0,0,.5)',
    'font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif', 'font-size:13px',
    'line-height:1.5', 'text-align:left',
  ].join(';');
}

function showBanner(title, bodyHtml) {
  removeBanner();
  const b = document.createElement('div');
  b.id = 'bmv-banner';
  b.setAttribute('style', bannerCss());
  b.innerHTML =
    `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">` +
    `<span style="width:10px;height:10px;border-radius:50%;background:#e0a106;display:inline-block;"></span>` +
    `<strong style="font-size:14px;">${title}</strong></div>` +
    `<div style="color:#c7d2e6;">${bodyHtml}</div>` +
    `<button id="bmv-resume" style="margin-top:12px;width:100%;padding:10px;border:none;border-radius:9px;` +
    `background:linear-gradient(135deg,#4f7cff,#1ea672);color:#fff;font-weight:700;cursor:pointer;">` +
    `I've completed it — Resume automation</button>`;
  (document.documentElement || document.body).appendChild(b);
  document.getElementById('bmv-resume').addEventListener('click', () => {
    setPaused(false);
    removeBanner();
  });
}

function removeBanner() {
  const e = document.getElementById('bmv-banner');
  if (e) e.remove();
}

/* ----------------------------- navigation ----------------------------- */
async function waitForLoaded() {
  await waitFor(
    () => document.querySelector('[role="main"], main, #business_settings_root, [data-pagelet], form, [role="dialog"], [role="button"], input'),
    { timeout: 30000, interval: 400, desc: 'Meta UI to become ready' }
  );
  await sleep(900);
}

async function goTo(path, businessId) {
  const url = `${HOST}/latest/${path}` + (businessId ? `?business_id=${encodeURIComponent(businessId)}` : '');
  const here = location.href.split('#')[0];
  if (here !== url && !here.startsWith(url)) {
    log('info', `→ Navigating to ${url}`);
    location.href = url;
    await waitFor(() => document.readyState !== 'loading', { timeout: 30000, desc: 'document load' });
  }
  await waitForLoaded();
}

/* ----------------------------- PDF → File ----------------------------- */
function dataUrlToFile(dataUrl, filename) {
  const [meta, b64] = String(dataUrl).split(',');
  const mime = (meta.match(/:(.*?);/) || [null, 'application/pdf'])[1];
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new File([arr], filename, { type: mime || 'application/pdf' });
}

/* ----------------------------- doc upload ----------------------------- */
async function chooseDocType(docLabel) {
  // 1) try radio / option / label
  const radio = await waitFor(
    () => findIn(document, '[role="radio"], [role="option"], label', docLabel),
    { desc: `doc-type "${docLabel}"`, timeout: 7000 }
  ).catch(() => null);
  if (radio) {
    clickEl(radio);
    await sleep(450);
    return;
  }
  // 2) fallback: click a dropdown trigger then option
  const trigger = await waitFor(
    () => findIn(document, 'div[role="button"], button', docLabel) || findIn(document, 'div[role="button"], button', 'document type', { exact: false }),
    { desc: `doc-type dropdown "${docLabel}"` }
  );
  clickEl(trigger);
  const opt = await waitFor(() => findIn(document, '[role="option"], li, div, span', docLabel), {
    desc: `doc-type option "${docLabel}"`,
  });
  clickEl(opt);
  await sleep(450);
}

async function attachDoc(docLabel, file) {
  await chooseDocType(docLabel);
  await sleep(500);
  const input = await waitFor(
    () => {
      const all = Array.from(document.querySelectorAll('input[type="file"]'));
      return all.find((i) => !i.getAttribute('data-bmv-used')) || all[0] || null;
    },
    { desc: `file input for "${docLabel}"`, timeout: 15000 }
  );
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.setAttribute('data-bmv-used', '1');
  log('ok', `  • Attached PDF to "${docLabel}"`);
  await sleep(1000);
}

/* ----------------------------- Module B: Business Info ----------------------------- */
async function moduleB(p, businessId) {
  log('info', '▶ Module B — Business Info');
  await gate();
  await goTo('settings/business_info', businessId);

  await clickByText('button, [role="button"]', 'Edit', { exact: false });
  await sleep(900);

  await fillField(['legal name', 'business name', 'name'], p.name, 'Legal Name');
  await selectOption('Country', 'India', { triggerSel: 'div[role="button"], button, [tabindex="0"]' });
  await fillField(['street', 'address line 1', 'address'], p.street, 'Street');
  await fillField(['city', 'town'], p.city, 'City');
  await fillField(['state'], p.state, 'State');
  await fillField(['zip', 'pin', 'postal', 'pincode'], p.pin, 'PIN');
  await fillField(['phone'], 'IN+91 ' + p.mobile, 'Phone');
  await fillField(['website', 'web site'], p.website || '', 'Website');
  await fillField(['tax id', 'udyam', 'registration number', 'gst'], p.udyam, 'Tax ID');

  await sleep(400);
  await clickByText('button, [role="button"]', 'Save', { exact: false });
  await sleep(1400);
  log('ok', '✓ Module B complete');
}

/* ----------------------------- Module C: WhatsApp ----------------------------- */
async function moduleC(p, businessId) {
  log('info', '▶ Module C — WhatsApp Business Account');
  await gate();
  await goTo('settings/whatsapp_business_accounts', businessId);

  await clickByText('button, [role="button"]', 'Add', { exact: false });
  await sleep(1000);
  await clickByText('button, [role="button"]', 'Create a WhatsApp Business account', { exact: false });
  await sleep(1000);

  await fillField(['display name'], p.name, 'Display Name');
  await selectOption('Category', 'Professional Services');
  await sleep(500);

  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(1000);
  await clickByText('button, [role="button"]', 'Finish', { exact: false });
  await sleep(1400);
  log('ok', '✓ Module C complete');
}

/* ----------------------------- Module D: BM Verify ----------------------------- */
async function moduleD(p, businessId, connection) {
  log('info', '▶ Module D — Verify Business Manager');
  await gate();
  await goTo('settings/security_center', businessId);

  // kick off verification
  await clickByText('button, [role="button"]', 'Start verification', { exact: false }).catch(() => {});
  await sleep(900);
  await clickByText('button, [role="button"]', 'Get started', { exact: false }).catch(() => {});
  await sleep(700);

  // 1. Country
  await selectOption('Country', 'India');
  await sleep(400);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 2. Business type
  await clickChoice('Sole Proprietorship');
  await sleep(400);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 3. Tax ID + Business name
  await fillField(['tax id', 'udyam', 'registration'], p.udyam, 'Tax ID');
  await fillField(['business name', 'legal name'], p.name, 'Business name');
  await sleep(400);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 4. Address
  await fillField(['street', 'address line'], p.street, 'Street');
  await fillField(['town', 'city'], p.city, 'Town/city');
  await fillField(['state'], p.state, 'State');
  await fillField(['pin', 'zip', 'postal'], p.pin, 'PIN');
  await sleep(400);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 5. Contact
  await fillField(['phone'], 'IN+91 ' + p.mobile, 'Phone');
  await fillField(['website'], p.website || '', 'Website');
  await sleep(400);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 6. Records lookup
  await clickChoice("My business isn't listed");
  await sleep(400);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 7. Connection check
  await clickChoice(connection);
  await sleep(400);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 8. Upload documents
  const file = dataUrlToFile(p.pdfDataUrl, 'udyam-registration.pdf');
  log('info', '  Uploading documents…');
  await attachDoc('UDYAM Registration Certificate (MSME)', file);
  await attachDoc('Business Registration or License Document', file);
  await sleep(600);
  await clickByText('button, [role="button"]', 'Next', { exact: false });
  await sleep(900);

  // 9. Confirm phone → send, then pause for manual CAPTCHA + OTP
  await clickByText('button, [role="button"]', 'Send text', { exact: false }).catch(() => {});
  log('warn', '⏸ Pausing for manual CAPTCHA + SMS OTP. Complete it in Meta, then Resume.');
  showBanner(
    'Action required: CAPTCHA & SMS OTP',
    'Complete the CAPTCHA and enter the SMS OTP inside Meta Business Suite, then click <b>Resume</b> below (or the Resume button in the extension popup). The extension will never auto-submit for you.'
  );
  setPaused(true);
  await gate();
  removeBanner();
  log('ok', '✓ Module D — confirmation sent (you completed OTP/CAPTCHA).');
}

/* ----------------------------- portfolio scan ----------------------------- */
function scanPortfolios() {
  return new Promise((resolve) => {
    const items = [];
    const seen = new Set();
    document.querySelectorAll('a[href*="business_id="]').forEach((a) => {
      const m = (a.href || '').match(/[?&]business_id=(\d+)/);
      if (!m) return;
      const id = m[1];
      if (seen.has(id)) return;
      const name = ((a.getAttribute('aria-label') || a.textContent || '').trim().split('\n')[0]).trim();
      if (!name) return;
      seen.add(id);
      items.push({ name, business_id: id });
    });
    if (items.length < 2) {
      // try to expand the Business Portfolio switcher to reveal more
      const sw = findIn(document, '[role="button"], button, div', 'Business Portfolio') ||
        document.querySelector('[aria-label*="Portfolio" i], [aria-label*="Business" i][aria-haspopup]');
      if (sw) { try { clickEl(sw); } catch (e) {} }
    }
    resolve(items);
  });
}

/* ----------------------------- message handler ----------------------------- */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.cmd) return;
  try {
    if (msg.cmd === 'ping') { sendResponse({ ok: true }); return; }
    if (msg.cmd === 'scan') {
      scanPortfolios().then((items) => sendResponse({ ok: true, items })).catch((e) => sendResponse({ ok: false, error: String(e) }));
      return true; // async response
    }
    if (msg.cmd === 'pause') { setPaused(true); sendResponse({ ok: true }); return; }
    if (msg.cmd === 'resume') { setPaused(false); sendResponse({ ok: true }); return; }
    if (msg.cmd === 'createNew') {
      location.href = `${HOST}/latest/setup/business`;
      sendResponse({ ok: true });
      return;
    }
    if (msg.cmd === 'run') {
      sendResponse({ ok: true });
      runModule(msg.module, msg).catch((e) => {
        log('err', 'Fatal: ' + (e && e.message ? e.message : e));
        try { chrome.runtime.sendMessage({ type: 'error', text: String(e && e.message ? e.message : e), module: msg.module }); } catch (x) {}
        setPaused(false);
        removeBanner();
      });
      return true;
    }
  } catch (e) {
    sendResponse({ ok: false, error: String(e) });
    return;
  }
});

async function runModule(module, data) {
  const { profile, businessId, connection } = data;
  if (module === 'B') await moduleB(profile, businessId);
  else if (module === 'C') await moduleC(profile, businessId);
  else if (module === 'D') await moduleD(profile, businessId, connection || 'Text message (SMS)');
  else { log('err', 'Unknown module: ' + module); return; }
  try { chrome.runtime.sendMessage({ type: 'done', module }); } catch (e) {}
}

/* ----------------------------- init ----------------------------- */
(async function init() {
  try {
    const st = await chrome.storage.local.get('bm_paused');
    if (st.bm_paused) setPaused(true);
  } catch (e) {}
  try { chrome.runtime.sendMessage({ type: 'ready' }); } catch (e) {}
  log('sys', 'BM Verify content script active on this Business Suite tab.');
})();
