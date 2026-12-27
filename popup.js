/* BM Verify — popup.js
 * Vanilla JS, no build step.
 * Responsibilities:
 *   - Parse Udyam/MSME PDF locally with bundled pdf.js
 *   - Persist profile + PDF (Base64) + selected portfolio + step state to chrome.storage.local
 *   - Drive the content script on business.facebook.com (scan / run / pause / resume)
 */
'use strict';

/* ----------------------------- constants ----------------------------- */
const STORE_KEY = 'bm_profile';
const PORTFOLIO_KEY = 'bm_portfolios';
const SELECTED_KEY = 'bm_selected';
const STATE_KEY = 'bm_state';
const CONNECTION_DEFAULT = 'Text message (SMS)';
const NEW_PORTFOLIO = '__new__';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let TAB = null; // current target tab

/* ----------------------------- pdf.js setup ----------------------------- */
if (typeof pdfjsLib !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('libs/pdf.worker.min.js');
}

/* ----------------------------- storage helpers ----------------------------- */
async function getStore(key, fallback) {
  const r = await chrome.storage.local.get(key);
  return r[key] !== undefined ? r[key] : fallback;
}
async function setStore(key, val) {
  await chrome.storage.local.set({ [key]: val });
}

/* ----------------------------- logging ----------------------------- */
function log(level, text) {
  const box = $('log');
  const line = document.createElement('div');
  line.className = 'line';
  const t = new Date().toLocaleTimeString();
  line.innerHTML =
    `<span class="t">${t}</span> <span class="${level}">${escapeHtml(text)}</span>`;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])
  );
}

/* ----------------------------- PDF parsing ----------------------------- */
function dataUrlToUint8(dataUrl) {
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

function itemsToText(items) {
  // Reconstruct readable text, inserting newlines when the Y position drops.
  const lines = [];
  let cur = [];
  let lastY = null;
  for (const it of items) {
    const y = it.transform ? it.transform[5] : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
      if (cur.length) lines.push(cur.join(' '));
      cur = [];
    }
    if (it.str) cur.push(it.str);
    lastY = y;
  }
  if (cur.length) lines.push(cur.join(' '));
  return lines.join('\n');
}

function normalizeMobile(s) {
  if (!s) return '';
  let d = String(s).replace(/\D/g, '');
  if (d.startsWith('91') && d.length === 12) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  if (d.length > 10) d = d.slice(-10);
  return d;
}

function clean(val) {
  return (val || '').replace(/\s+/g, ' ').replace(/\u00a0/g, ' ').trim();
}

function tryGet(text, patterns) {
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) return clean(m[1]);
  }
  return '';
}

function extractProfile(rawText) {
  const text = rawText.replace(/ /g, ' ');

  const udyamRaw = tryGet(text, [/UDYAM-([A-Za-z]{2}-\d{2}-\d{7})/i]);
  const udyam = udyamRaw ? 'UDYAM-' + udyamRaw.toUpperCase() : '';

  // Legal business name: text immediately after "NAME OF ENTERPRISE"
  let name = tryGet(text, [
    /NAME OF ENTERPRISE\s*\n?\s*([^\n]+?)(?=\s+TYPE OF ENTERPRISE)/i,
    /NAME OF ENTERPRISE\s*\n?\s*([^\n]+)/i,
    /NAME OF ENTERPRISE\s+([A-Za-z0-9 &.()'-]+?)\s+TYPE OF ENTERPRISE/i,
  ]);
  // strip trailing noise (e.g. parent org lines)
  name = name.replace(/\s*TYPE OF ENTERPRISE.*$/i, '');

  const villageTown = tryGet(text, [/Village\/Town\s+([^\n]+?)(?=\s+Block)/i]);
  const roadStreet = tryGet(text, [
    /Road\/Street\/Lane\s*\n?\s*([^\n]+?)(?=\s+City)/i,
    /Road\/Street\/Lane\s+([^\n]+?)\s+City/i,
  ]);
  const city = tryGet(text, [/City\s+([^\n]+?)(?=\s+State)/i]);
  const state = tryGet(text, [
    /State\s+([A-Za-z .'()-]+?)(?=\s+District)/i,
    /State\s+([A-Za-z .'()-]+?)(?=\s+Pin)/i,
    /State\s+([A-Za-z .'()-]+)/i,
  ]);
  const pin = tryGet(text, [/Pin\s*[:\s]*(\d{6})/i, /Pincode\s*[:\s]*(\d{6})/i]);
  let mobile = tryGet(text, [/Mobile\s*[:\s]*(\d{6,12})/i, /Phone\s*[:\s]*(\d{6,12})/i]);
  mobile = normalizeMobile(mobile);

  let website = tryGet(text, [/Website\s*[:\s]*([^\s]+)/i, /Web[ -]?site\s*[:\s]*([^\s]+)/i]);
  if (website && !/^https?:\/\//i.test(website) && !website.includes('.')) website = '';

  const street = [villageTown, roadStreet].filter(Boolean).join(', ');

  return { name, street, city, state, pin, mobile, website, udyam };
}

async function parsePdf(dataUrl) {
  if (typeof pdfjsLib === 'undefined') throw new Error('PDF engine (pdf.min.js) failed to load.');
  const doc = await pdfjsLib.getDocument({ data: dataUrlToUint8(dataUrl) }).promise;
  let full = '';
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    full += itemsToText(content.items) + '\n';
  }
  return extractProfile(full);
}

/* ----------------------------- UI <-> state ----------------------------- */
const FIELDS = ['name', 'street', 'city', 'state', 'pin', 'mobile', 'website', 'udyam'];

function readForm() {
  const out = {};
  for (const f of FIELDS) out[f] = $(`f_${f}`).value.trim();
  return out;
}

function fillForm(profile) {
  for (const f of FIELDS) {
    if (profile[f] !== undefined && profile[f] !== null) $(`f_${f}`).value = profile[f];
  }
}

function persistProfile() {
  const p = readForm();
  setStore(STORE_KEY, p);
}

function refreshActionState() {
  const sel = $('portfolioSel').value;
  const hasId = !!sel && sel !== NEW_PORTFOLIO;
  const form = readForm();
  const ready = hasId && form.name && form.udyam && form.pin.length === 6 && form.mobile.length === 10;
  for (const b of ['btnB', 'btnC', 'btnD', 'btnAll']) $(b).disabled = !ready;
  return ready;
}

/* ----------------------------- tab messaging ----------------------------- */
async function sendToContent(tabId, msg, retry = 30, interval = 400) {
  let lastErr;
  for (let i = 0; i < retry; i++) {
    try {
      const r = await chrome.tabs.sendMessage(tabId, msg);
      if (r && r.ok !== undefined) return r;
      if (r) return r;
    } catch (e) {
      lastErr = e;
    }
    await sleep(interval);
  }
  throw new Error('Content script not reachable on the Business Suite tab. Is the tab on business.facebook.com?');
}

async function getTargetTab() {
  let tabs = await chrome.tabs.query({ url: 'https://business.facebook.com/*' });
  if (tabs.length) {
    try {
      await sendToContent(tabs[0].id, { cmd: 'ping' });
      TAB = tabs[0];
      markConnected(true);
      return tabs[0];
    } catch (e) {
      /* still loading, fall through */
    }
  }
  const t = await chrome.tabs.create({ url: 'https://business.facebook.com/latest/home', active: true });
  await sendToContent(t.id, { cmd: 'ping' }); // waits until injected & ready
  TAB = t;
  markConnected(true);
  return t;
}

function markConnected(ok) {
  const d = $('connDot');
  d.classList.toggle('ok', !!ok);
}

/* ----------------------------- actions ----------------------------- */
// Waiters let the Master "Run All" chain B → C → D by awaiting each module's 'done'.
const doneWaiters = {};
let currentModule = null;
let errorFlag = null;

function waitDone(module) {
  return new Promise((res) => { doneWaiters[module] = res; });
}
function resolveDone(module) {
  if (doneWaiters[module]) { doneWaiters[module](); delete doneWaiters[module]; }
}

function moduleLabel(m) {
  return { B: 'Business Info', C: 'WhatsApp Account', D: 'Verify Business Manager', ALL: 'All (1→2→3)' }[m] || m;
}

async function sendRun(tab, module) {
  await sendToContent(tab.id, {
    cmd: 'run',
    module,
    profile: readForm(),
    businessId: $('portfolioSel').value,
    connection: CONNECTION_DEFAULT,
  });
}

async function runModule(module) {
  if (!refreshActionState()) {
    log('warn', 'Select a portfolio and complete the profile before running.');
    return;
  }
  const tab = await getTargetTab();
  const businessId = $('portfolioSel').value;
  errorFlag = null;
  await setStore(STATE_KEY, { running: true, module, paused: false, step: 'start' });
  $('pauseBtn').disabled = false;
  $('pauseBtn').textContent = 'Pause';

  const modules = module === 'ALL' ? ['B', 'C', 'D'] : [module];
  for (const m of modules) {
    if (errorFlag) break;
    currentModule = m;
    setRunningLabel(`Running ${moduleLabel(m)}…`);
    log('info', `▶ Launching Module ${m} on business_id=${businessId}`);
    try {
      await sendRun(tab, m);
      await waitDone(m);
    } catch (e) {
      log('err', String(e.message || e));
      errorFlag = String(e.message || e);
      break;
    }
  }
  currentModule = null;
  finishRun();
}

function finishRun() {
  setStore(STATE_KEY, { running: false, module: null, paused: false, step: 'idle' });
  $('pauseBtn').disabled = true;
  $('pauseBtn').textContent = 'Pause';
  setRunningLabel('Idle');
}

function setRunningLabel(t) {
  $('stateLabel').textContent = t;
}

/* ----------------------------- event wiring ----------------------------- */
function wire() {
  // PDF upload
  $('pdfInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      log('err', 'Only .pdf files are supported.');
      return;
    }
    log('info', `Parsing ${file.name} …`);
    const dataUrl = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    try {
      const profile = await parsePdf(dataUrl);
      profile.pdfDataUrl = dataUrl;
      fillForm(profile);
      await setStore(STORE_KEY, profile);
      $('preview').classList.remove('hidden');
      $('pdfStatus').textContent = `Parsed: ${profile.udyam || '(no Udyam ID found)'}`;
      log('ok', `✓ Parsed — ${profile.name || '?'}, ${profile.city || '?'}, ${profile.state || '?'}, PIN ${profile.pin || '?'}`);
    } catch (err) {
      log('err', 'PDF parse failed: ' + (err.message || err));
    }
    refreshActionState();
  });

  // live-edit persistence
  for (const f of FIELDS) $(`f_${f}`).addEventListener('input', () => { persistProfile(); refreshActionState(); });

  // scan portfolios (uses your logged-in Facebook session cookie in the tab;
  // the browser sends it automatically — you never paste/copy any cookie)
  $('scanBtn').addEventListener('click', async () => {
    const btn = $('scanBtn');
    btn.disabled = true;
    log('info', 'Scanning portfolios using your Facebook session in the Business Suite tab…');
    try {
      const tab = await getTargetTab();
      let res = await sendToContent(tab.id, { cmd: 'scan' });
      let items = (res && res.items) || [];
      if (!items.length) {
        log('warn', 'First scan found none — retrying once (Meta sometimes loads the switcher late)…');
        await sleep(1200);
        res = await sendToContent(tab.id, { cmd: 'scan' });
        items = (res && res.items) || [];
      }
      await setStore(PORTFOLIO_KEY, items);
      rebuildPortfolioSelect(items);
      log('ok', `✓ Found ${items.length} portfolio(s).`);
      if (res && res.method) log('sys', `Scan method: ${res.method}`);
      if (res && res.session === false) {
        log('err', 'No Facebook login session detected in that tab (c_user cookie missing). Log in to business.facebook.com in the tab, wait for it to load, then scan again.');
      }
      if (res && Array.isArray(res.errors)) {
        res.errors.slice(0, 3).forEach((e) => log('warn', 'Scan note: ' + e));
      }
      if (!items.length && res && res.session !== false) {
        log('warn', 'Still none found. Tips: (1) stay on business.facebook.com/latest/home, (2) click the portfolio switcher once yourself, (3) press Scan again.');
      }
    } catch (e) {
      log('err', String(e.message || e));
    } finally {
      btn.disabled = false;
    }
  });

  // portfolio select
  $('portfolioSel').addEventListener('change', async () => {
    const v = $('portfolioSel').value;
    if (v === NEW_PORTFOLIO) {
      try {
        const tab = await getTargetTab();
        await sendToContent(tab.id, { cmd: 'createNew' });
        log('info', 'Opened "Create New Portfolio" flow in the tab. Create it, then Scan again.');
      } catch (e) { log('err', String(e.message || e)); }
      $('portfolioSel').value = '';
      $('portfolioInfo').textContent = 'Create a new portfolio in the tab, then re-scan.';
      refreshActionState();
      return;
    }
    if (v) {
      const items = await getStore(PORTFOLIO_KEY, []);
      const obj = items.find((x) => x.business_id === v) || { name: v, business_id: v };
      await setStore(SELECTED_KEY, obj);
      $('portfolioInfo').textContent = `Locked to: ${obj.name} (${obj.business_id})`;
      log('ok', `Selected portfolio: ${obj.name} (${obj.business_id})`);
    }
    refreshActionState();
  });

  // action buttons
  $('btnB').addEventListener('click', () => runModule('B'));
  $('btnC').addEventListener('click', () => runModule('C'));
  $('btnD').addEventListener('click', () => runModule('D'));
  $('btnAll').addEventListener('click', () => runModule('ALL'));

  // pause / resume
  $('pauseBtn').addEventListener('click', async () => {
    const paused = $('pauseBtn').textContent.trim() === 'Pause';
    if (!TAB) return;
    if (paused) {
      await sendToContent(TAB.id, { cmd: 'pause' });
      $('pauseBtn').textContent = 'Resume';
      setRunningLabel('Paused');
      log('warn', '⏸ Paused.');
    } else {
      await sendToContent(TAB.id, { cmd: 'resume' });
      $('pauseBtn').textContent = 'Pause';
      setRunningLabel('Running…');
      log('info', '▶ Resumed.');
    }
  });

  $('clearLog').addEventListener('click', () => { $('log').innerHTML = ''; });
}

function rebuildPortfolioSelect(items) {
  const sel = $('portfolioSel');
  sel.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = items.length ? '— choose a portfolio —' : '— none found, scan again —';
  sel.appendChild(placeholder);
  for (const it of items) {
    const o = document.createElement('option');
    o.value = it.business_id;
    o.textContent = `${it.name}  (${it.business_id})`;
    sel.appendChild(o);
  }
  const create = document.createElement('option');
  create.value = NEW_PORTFOLIO;
  create.textContent = '➕ Create New Portfolio';
  sel.appendChild(create);
  sel.disabled = false;

  // restore previous selection
  getStore(SELECTED_KEY, null).then((selObj) => {
    if (selObj && selObj.business_id) {
      sel.value = selObj.business_id;
      $('portfolioInfo').textContent = `Locked to: ${selObj.name} (${selObj.business_id})`;
    }
  });
}

/* ----------------------------- inbound messages from content ----------------------------- */
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case 'ready':
      markConnected(true);
      break;
    case 'log':
      log(msg.level || 'info', msg.text);
      break;
    case 'portfolios':
      setStore(PORTFOLIO_KEY, msg.items || []);
      rebuildPortfolioSelect(msg.items || []);
      break;
    case 'paused':
      $('pauseBtn').disabled = false;
      $('pauseBtn').textContent = 'Resume';
      setRunningLabel('Paused — awaiting you');
      break;
    case 'resumed':
      $('pauseBtn').textContent = 'Pause';
      setRunningLabel('Running…');
      break;
    case 'done':
      log('ok', `✓ Module ${msg.module} finished.`);
      resolveDone(msg.module);
      break;
    case 'error':
      log('err', 'Module error: ' + msg.text);
      errorFlag = msg.text;
      if (currentModule) resolveDone(currentModule);
      finishRun();
      break;
  }
});

/* ----------------------------- init ----------------------------- */
async function init() {
  wire();
  const saved = await getStore(STORE_KEY, null);
  if (saved) {
    fillForm(saved);
    if (saved.pdfDataUrl) {
      $('preview').classList.remove('hidden');
      $('pdfStatus').textContent = `Loaded saved profile: ${saved.udyam || ''}`;
    }
  }
  const items = await getStore(PORTFOLIO_KEY, []);
  if (items.length) rebuildPortfolioSelect(items);
  refreshActionState();
  // mark connected if a matching tab already exists
  try {
    const tabs = await chrome.tabs.query({ url: 'https://business.facebook.com/*' });
    if (tabs.length) markConnected(true);
  } catch (e) { /* ignore */ }
  log('sys', 'BM Verify ready. Upload a Udyam PDF to begin.');
}

document.addEventListener('DOMContentLoaded', init);
