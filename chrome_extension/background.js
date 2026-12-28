/**
 * Manifest V3 Service Worker for BM Verify Auto-Pilot & Udyam Extractor (v3.2.28).
 *
 * Scoped strictly to https://business.facebook.com/*.
 * Provides on-demand injection & 1-click Auto-Pilot launch across Stage 1 (Business Info)
 * and Stage 2 (Security Centre BM Verify).
 */

const STORAGE_KEY = "bm_verify_extension_state_v1";
const PDF_B64_KEY = "bm_verify_original_pdf_b64";
const PENDING_AUTOSTART_KEY = "bm_verify_pending_autostart";
const PORTFOLIOS_KEY = "bm_portfolios_v1";
const ACTIVE_PORTFOLIO_KEY = "bm_active_portfolio_v1";

// Extension files live either at the extension root (loaded from
// chrome_extension/) or under chrome_extension/ (loaded from the repo root).
// Resolve the prefix from this service worker's own URL so both work.
const EXT_BASE_PREFIX = (() => {
  try {
    const path = new URL(self.location.href).pathname; // e.g. /chrome_extension/background.js
    const dir = path.slice(0, path.lastIndexOf("/") + 1).replace(/^\//, "");
    return dir === "background.js" ? "" : dir;
  } catch (_err) {
    return "";
  }
})();

const SCRIPTS = [
  `${EXT_BASE_PREFIX}js/meta_autofill_engine.js`,
  `${EXT_BASE_PREFIX}js/meta_autopilot_engine.js`,
  `${EXT_BASE_PREFIX}js/content_meta_autofill.js`,
];

const STAGE1_URL = "https://business.facebook.com/latest/settings/business_info";
const STAGE2_URL = "https://business.facebook.com/latest/settings/security_center";
const WHATSAPP_URL = "https://business.facebook.com/latest/settings/whatsapp_accounts";

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

function findBestMetaTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (activeTabs) => {
      const active = activeTabs && activeTabs[0];
      if (active && active.id && active.url && active.url.startsWith("https://business.facebook.com/")) {
        resolve({ tab: active, activeIsMeta: true });
        return;
      }
      chrome.tabs.query({ url: "https://business.facebook.com/*" }, (metaTabs) => {
        if (metaTabs && metaTabs.length > 0) {
          resolve({ tab: metaTabs[metaTabs.length - 1], activeIsMeta: false });
        } else {
          resolve({ tab: active || null, activeIsMeta: false });
        }
      });
    });
  });
}

async function ensureContentScriptInjected(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: SCRIPTS,
    });
    return true;
  } catch (_err) {
    return false;
  }
}

/** Wide portfolio scan (v3.2.28): EK hi temporary (background) tab me diye
 *  gaye pages ek-ek karke kholkar har page par SCAN_PORTFOLIOS chalao aur
 *  results merge karke lautao. Pehle har page ke liye alag tab khulta tha
 *  (user ko tab-jhalak dikhti thi) — ab ek hi background tab navigate hota
 *  hai, aur kaafi portfolios (≥3 unique, ≥2 naam wale) milte hi aage ke
 *  pages skip ho jate hain. User ka asal tab kabhi disturb nahi hota.
 *  Overall timeout 100s; timeout par jo mila wahi return hota hai. */
function wideScanViaTempTabMulti(seedUrls) {
  return new Promise((resolve) => {
    const urls = (Array.isArray(seedUrls) ? seedUrls : []).filter(Boolean);
    const byId = new Map();
    const hints = new Set();
    let dangerPopup = false;
    let settled = false;
    let tempId = null;
    let timer = null;
    let idx = 0;
    let busy = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { chrome.tabs.onUpdated.removeListener(onUpdated); } catch (_e) {}
      if (tempId != null) {
        try { chrome.tabs.remove(tempId); } catch (_e) {}
      }
      resolve({ ok: true, candidates: [...byId.values()], nameHints: [...hints], dangerPopup });
    };
    const enoughFound = () => {
      const cs = [...byId.values()];
      return cs.length >= 3 && cs.filter((c) => c && c.name).length >= 2;
    };
    const advance = () => {
      if (settled) return;
      if (idx >= urls.length || (idx > 0 && enoughFound())) { finish(); return; }
      const url = urls[idx++];
      if (tempId == null) {
        try {
          chrome.tabs.create({ url, active: false }, (tab) => {
            if (!tab || tab.id == null) { finish(); return; }
            tempId = tab.id;
          });
        } catch (_e) { finish(); }
      } else {
        try {
          chrome.tabs.update(tempId, { url }, () => {
            try { void chrome.runtime.lastError; } catch (_e) {}
          });
        } catch (_e) { finish(); }
      }
    };
    const onUpdated = (tabId, info) => {
      if (settled || tabId !== tempId || !info || info.status !== "complete" || busy) return;
      busy = true;
      (async () => {
        await new Promise((r) => setTimeout(r, 3000));
        if (settled) return;
        await ensureContentScriptInjected(tempId);
        await new Promise((r) => setTimeout(r, 800));
        if (settled) return;
        safeSendMessage(tempId, { type: "SCAN_PORTFOLIOS" }, (resp) => {
          busy = false;
          if (resp && resp.ok) {
            if (resp.dangerPopup) dangerPopup = true;
            for (const c of resp.candidates || []) {
              if (!c || !c.id) continue;
              const prev = byId.get(String(c.id));
              if (!prev) byId.set(String(c.id), c);
              else if (!prev.name && c.name) prev.name = c.name;
            }
            for (const h of resp.nameHints || []) hints.add(h);
          }
          advance();
        });
      })().catch(() => { busy = false; advance(); });
    };
    try { chrome.tabs.onUpdated.addListener(onUpdated); } catch (_e) {}
    timer = setTimeout(() => finish(), 100000);
    advance();
  });
}

/** Keep ?business_id=... across Stage 1 <-> Stage 2 navigation (Meta needs the same portfolio). */
function withBusinessId(targetUrl, currentUrl) {
  try {
    const target = new URL(targetUrl);
    const cur = currentUrl ? new URL(currentUrl) : null;
    const bid = cur ? cur.searchParams.get("business_id") : "";
    if (bid && !target.searchParams.get("business_id")) target.searchParams.set("business_id", bid);
    return target.toString();
  } catch (_err) {
    return targetUrl;
  }
}

function getStorage(keys) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(keys, (v) => resolve(v || {}));
    } catch (_e) {
      resolve({});
    }
  });
}

function setStorage(obj) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(obj, () => resolve(true));
    } catch (_e) {
      resolve(false);
    }
  });
}

/** Selected work portfolio (dashboard Scan & Select) wins over the tab's current business_id. */
function applyActivePortfolio(urlStr, active) {
  try {
    const u = new URL(urlStr);
    const id = active && active.id ? String(active.id).replace(/\D/g, "") : "";
    if (id) u.searchParams.set("business_id", id);
    return u.toString();
  } catch (_e) {
    return urlStr;
  }
}

/* ===== BM Graph scan (v3.2.28) =====
 * Dusre working extension (FB Ads Manager Suite) se liya gaya asli tareeka:
 * page HTML me embedded EAA* token -> Graph API /me/businesses -> saare BMs
 * (id + name + verification_status) ek hi authenticated call me. Switcher
 * tap nahi, temp tab nahi. Token 10-min memory cache me rehta hai, kabhi
 * chrome.storage me save NAHI hota. Token patterns engine ke mirror hain. */
const BM_GRAPH_API_VERSION = "v20.0";
const BM_TOKEN_TTL_MS = 10 * 60 * 1000;
let bmTokenCache = { token: "", fetchedAt: 0 };

function parseBmAccessTokenFromHtml(html) {
  const s = String(html || "");
  if (!s) return "";
  const patterns = [
    /"access_token"\s*:\s*"(EAA[A-Za-z0-9]{40,})"/,
    /window\.__accessToken\s*=\s*"(EAA[A-Za-z0-9]{40,})"/,
    /"accessToken"\s*:\s*"(EAA[A-Za-z0-9]{40,})"/,
    /EAAB[A-Za-z0-9]{60,}/,
    /EAAG[A-Za-z0-9]{60,}/,
    /EAAD[A-Za-z0-9]{60,}/,
    /EAAI[A-Za-z0-9]{60,}/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    const tok = m ? m[1] || m[0] : "";
    if (tok && tok.startsWith("EAA") && tok.length >= 60) return tok;
  }
  return "";
}

async function fetchBmAccessToken(hintToken, forceRefresh) {
  if (!forceRefresh && bmTokenCache.token && Date.now() - bmTokenCache.fetchedAt < BM_TOKEN_TTL_MS) {
    return bmTokenCache.token;
  }
  const hint = String(hintToken || "").trim();
  if (hint && hint.startsWith("EAA") && hint.length >= 60) {
    bmTokenCache = { token: hint, fetchedAt: Date.now() };
    return hint;
  }
  const seedUrls = [
    "https://adsmanager.facebook.com/adsmanager/manage/campaigns",
    "https://business.facebook.com/adsmanager/manage/campaigns",
    "https://business.facebook.com/billing_hub/accounts",
    "https://business.facebook.com/content_management",
    "https://www.facebook.com/adsmanager/manage/campaigns",
  ];
  for (const u of seedUrls) {
    try {
      const resp = await fetch(u, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
      });
      if (!resp.ok) continue;
      const tok = parseBmAccessTokenFromHtml(await resp.text());
      if (tok) {
        bmTokenCache = { token: tok, fetchedAt: Date.now() };
        return tok;
      }
    } catch (_e) {}
  }
  return "";
}

async function graphBmFetchJson(url, token) {
  const sep = url.includes("?") ? "&" : "?";
  const full = url.includes("access_token=") ? url : url + sep + "access_token=" + encodeURIComponent(token);
  const resp = await fetch(full, { method: "GET" });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || (data && data.error)) {
    const err = new Error((data && data.error && data.error.message) || ("HTTP " + resp.status));
    err.code = (data && data.error && data.error.code) || resp.status;
    throw err;
  }
  return data;
}

async function graphBmFetchAllPages(url, token, maxPages) {
  const all = [];
  let next = url;
  let pages = 0;
  const cap = typeof maxPages === "number" && maxPages > 0 ? maxPages : 4;
  while (next && pages < cap) {
    pages += 1;
    const data = await graphBmFetchJson(next, token);
    if (Array.isArray(data && data.data)) all.push(...data.data);
    next = (data && data.paging && data.paging.next) || "";
  }
  return all;
}

function normalizeGraphBusinessesBg(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const id = String((raw && raw.id) || "").replace(/\D/g, "");
    if (!id || id.length < 5 || id.length > 25 || seen.has(id)) continue;
    seen.add(id);
    out.push({
      name: String((raw && raw.name) || "").trim().slice(0, 120),
      id,
      source: "graph",
      verification_status: String((raw && raw.verification_status) || "").trim().slice(0, 30),
    });
  }
  return out;
}

async function scanBusinessesViaGraph(hintToken) {
  const token = await fetchBmAccessToken(hintToken, false);
  if (!token) return [];
  const url =
    "https://graph.facebook.com/" + BM_GRAPH_API_VERSION +
    "/me/businesses?fields=" + encodeURIComponent("id,name,verification_status") +
    "&limit=100";
  try {
    return normalizeGraphBusinessesBg(await graphBmFetchAllPages(url, token, 4));
  } catch (e) {
    // OAuth 190 = token expired/invalid -> ek baar fresh token lekar retry.
    if (e && e.code === 190) {
      try {
        const fresh = await fetchBmAccessToken("", true);
        if (fresh && fresh !== token) {
          return normalizeGraphBusinessesBg(await graphBmFetchAllPages(url, fresh, 4));
        }
      } catch (_e) {}
    }
    return [];
  }
}

function sanitizePortfolios(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const id = String((raw && raw.id) || "").replace(/\D/g, "");
    if (!id || id.length < 5 || id.length > 25 || seen.has(id)) continue;
    seen.add(id);
    out.push({
      name: String((raw && raw.name) || "").trim().slice(0, 120),
      id,
      source: String((raw && raw.source) || "manual").slice(0, 20),
      verification_status: String((raw && raw.verification_status) || "").trim().slice(0, 30),
    });
  }
  return out;
}

/** tabs.sendMessage that never fails silently: reports chrome.runtime.lastError to the caller. */
function safeSendMessage(tabId, payload, cb) {
  try {
    chrome.tabs.sendMessage(tabId, payload, (resp) => {
      const err = chrome.runtime && chrome.runtime.lastError;
      if (err) {
        if (cb) cb({ ok: false, reason: "content_script_not_reachable", error: err.message || String(err) });
        return;
      }
      if (cb) cb(resp || { ok: true });
    });
  } catch (err) {
    if (cb) cb({ ok: false, reason: "send_failed", error: String(err) });
  }
}

function waitForTabComplete(tabId, cb) {
  function listener(updatedId, info) {
    if (updatedId === tabId && info.status === "complete") {
      chrome.tabs.onUpdated.removeListener(listener);
      // Meta is a React SPA: give it time to hydrate before messaging the page
      setTimeout(cb, 2500);
    }
  }
  chrome.tabs.onUpdated.addListener(listener);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "OPEN_FULL_TAB") {
    chrome.tabs.create({ url: chrome.runtime.getURL(`${EXT_BASE_PREFIX}index.html`) });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "OPEN_PDF_PREVIEW") {
    const dashUrl = chrome.runtime.getURL(`${EXT_BASE_PREFIX}index.html#pdf-preview`);
    try {
      chrome.tabs.query({ url: `${EXT_BASE_PREFIX}index.html*` }, (tabs) => {
        const existing = (tabs || []).find((t) => t && t.id != null);
        if (existing) {
          chrome.tabs.update(existing.id, { url: dashUrl, active: true }, () => {
            if (chrome.runtime.lastError) chrome.tabs.create({ url: dashUrl });
          });
          if (existing.windowId != null && chrome.windows) {
            try { chrome.windows.update(existing.windowId, { focused: true }); } catch (_e) {}
          }
        } else {
          chrome.tabs.create({ url: dashUrl });
        }
      });
    } catch (_e) {
      chrome.tabs.create({ url: dashUrl });
    }
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "OPEN_META_BUSINESS_SUITE") {
    const targetUrl = msg.url || STAGE1_URL;
    chrome.tabs.create({ url: targetUrl }, (createdTab) => {
      sendResponse({ ok: true, tabId: createdTab && createdTab.id });
    });
    return true;
  }

  if (msg.type === "OPEN_SIDE_PANEL") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (tab && tab.windowId && chrome.sidePanel && chrome.sidePanel.open) {
        chrome.sidePanel.open({ windowId: tab.windowId }).then(
          () => sendResponse({ ok: true }),
          (err) => sendResponse({ ok: false, error: String(err) })
        );
      } else {
        sendResponse({ ok: false, error: "Side panel unavailable." });
      }
    });
    return true;
  }

  if (msg.type === "GET_META_TAB_STATUS") {
    findBestMetaTab().then(({ tab, activeIsMeta }) => {
      const isMeta = Boolean(tab && tab.url && tab.url.startsWith("https://business.facebook.com/"));
      sendResponse({
        ok: true,
        hasMetaTab: isMeta,
        activeIsMeta,
        tabId: isMeta ? tab.id : null,
        url: isMeta ? tab.url : "",
        title: isMeta ? tab.title : "",
      });
    });
    return true;
  }

  if (msg.type === "STOP_AUTOPILOT_ALL") {
    // Stop everything: cancel any pending auto-start (so a page still loading
    // cannot restart the pilot after the user pressed Stop), then tell the
    // Meta tab's pilot to stop (observer + countdowns cleared there).
    try {
      chrome.storage.local.remove([PENDING_AUTOSTART_KEY]);
    } catch (_e) {}
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: true, stopped: false, message: "No Meta tab open — nothing is running." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "STOP_AUTOPILOT_ON_TAB" }, (resp) => {
        if (resp && resp.ok === false && resp.reason === "content_script_not_reachable") {
          sendResponse({ ok: true, stopped: false, message: "Meta tab found but Auto-Pilot panel is not loaded there — reload the Meta tab once." });
          return;
        }
        sendResponse({ ok: true, stopped: true, resp: resp || null });
      });
    });
    return true;
  }

  if (msg.type === "SHOW_ACTIVE_META_TAB") {
    // Bring the tab where the extension is working to the front: focus its
    // window, activate the tab, and expand the panel there.
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        chrome.tabs.create({ url: STAGE1_URL }, (created) => {
          sendResponse({ ok: true, openedNewTab: true, tabId: created && created.id });
        });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      try {
        if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
      } catch (_e) {}
      chrome.tabs.update(tab.id, { active: true }, () => {
        safeSendMessage(tab.id, { type: "SHOW_PANEL_EXPANDED" }, (resp) => {
          sendResponse({ ok: true, tabId: tab.id, resp: resp || null });
        });
      });
    });
    return true;
  }

  if (msg.type === "LAUNCH_AUTOPILOT_FLOW") {
    const mode = msg.mode || "running_full"; // running_full | running_stage1 | running_stage2
    const navigateUrl =
      msg.navigateUrl ||
      (mode === "running_stage2" ? STAGE2_URL : mode === "running_whatsapp" ? WHATSAPP_URL : STAGE1_URL);
    const openFreshPage = msg.openFreshPage !== false;

    chrome.storage.local.set({
      [PENDING_AUTOSTART_KEY]: { mode, createdAt: Date.now() },
    });

    findBestMetaTab().then(async ({ tab }) => {
      const pfStore = await getStorage([ACTIVE_PORTFOLIO_KEY]);
      const activePf = pfStore[ACTIVE_PORTFOLIO_KEY] || null;
      const navUrl = applyActivePortfolio(navigateUrl, activePf);
      let wrongPortfolio = false;
      try {
        const tabBid = tab && tab.url ? new URL(tab.url).searchParams.get("business_id") || "" : "";
        wrongPortfolio = Boolean(activePf && tabBid && tabBid !== String(activePf.id));
      } catch (_e) {}
      if (tab && tab.id && tab.url && tab.url.startsWith("https://business.facebook.com/")) {
        await ensureContentScriptInjected(tab.id);
        if ((openFreshPage || wrongPortfolio) && navUrl && tab.url !== navUrl) {
          chrome.tabs.update(tab.id, { active: true, url: navUrl }, () => {
            waitForTabComplete(tab.id, async () => {
              await ensureContentScriptInjected(tab.id);
              safeSendMessage(tab.id, { type: "START_AUTOPILOT_ON_TAB", mode }, () => {
                sendResponse({ ok: true, launchedOnExistingTab: true, navigated: true });
              });
            });
          });
        } else {
          chrome.tabs.update(tab.id, { active: true });
          safeSendMessage(tab.id, { type: "START_AUTOPILOT_ON_TAB", mode }, (resp) => {
            sendResponse({ ok: true, launchedOnExistingTab: true, resp: resp || null });
          });
        }
      } else {
        chrome.tabs.create({ url: applyActivePortfolio(withBusinessId(navigateUrl, tab && tab.url), activePf) }, (created) => {
          if (created && created.id) {
            waitForTabComplete(created.id, async () => {
              await ensureContentScriptInjected(created.id);
              safeSendMessage(created.id, { type: "START_AUTOPILOT_ON_TAB", mode }, () => {
                sendResponse({ ok: true, openedNewTab: true });
              });
            });
          } else {
            sendResponse({ ok: true, openedNewTab: true });
          }
        });
      }
    });
    return true;
  }

  if (msg.type === "GET_PORTFOLIO_STATE") {
    getStorage([PORTFOLIOS_KEY, ACTIVE_PORTFOLIO_KEY]).then((store) => {
      sendResponse({
        ok: true,
        portfolios: sanitizePortfolios(store[PORTFOLIOS_KEY] || []),
        active: store[ACTIVE_PORTFOLIO_KEY] || null,
      });
    });
    return true;
  }

  if (msg.type === "SET_PORTFOLIOS") {
    const list = sanitizePortfolios(msg.portfolios || []);
    setStorage({ [PORTFOLIOS_KEY]: list }).then((ok) => {
      sendResponse({ ok, portfolios: list });
    });
    return true;
  }

  if (msg.type === "SET_ACTIVE_PORTFOLIO") {
    const clean = sanitizePortfolios(msg.portfolio ? [msg.portfolio] : [])[0] || null;
    (async () => {
      const toSave = { [ACTIVE_PORTFOLIO_KEY]: clean };
      // Selected portfolio stored list me bhi aa jaye (dashboard cards me
      // dikhega — khaas taur par abhi-abhi banaya gaya naya portfolio).
      if (clean && clean.id) {
        const store = await getStorage([PORTFOLIOS_KEY]);
        const existing = sanitizePortfolios(store[PORTFOLIOS_KEY] || []);
        toSave[PORTFOLIOS_KEY] = sanitizePortfolios([clean, ...existing]);
      }
      const ok = await setStorage(toSave);
      sendResponse({ ok, active: clean });
    })();
    return true;
  }

  if (msg.type === "START_CREATE_PORTFOLIO") {
    findBestMetaTab().then(async ({ tab }) => {
      let targetTab = tab;
      if (!targetTab || !targetTab.id || !targetTab.url || !targetTab.url.startsWith("https://business.facebook.com/")) {
        targetTab = await new Promise((res) => {
          try {
            chrome.tabs.create({ url: "https://business.facebook.com/latest/", active: true }, (t) => res(t || null));
          } catch (_e) { res(null); }
        });
      }
      if (!targetTab || !targetTab.id) {
        sendResponse({ ok: false, error: "Meta tab nahi khul paya — pehle business.facebook.com kholo, phir dobara Create Portfolio dabao." });
        return;
      }
      try { chrome.tabs.update(targetTab.id, { active: true }); } catch (_e) {}
      await ensureContentScriptInjected(targetTab.id);
      safeSendMessage(targetTab.id, { type: "CREATE_PORTFOLIO_FROM_PDF" }, (resp) => {
        sendResponse(resp && resp.ok ? resp : { ok: false, error: "Create Portfolio panel tak nahi pahuncha — Meta tab reload karke dobara try karo." });
      });
    });
    return true;
  }

  if (msg.type === "SCAN_PORTFOLIOS") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, error: "Koi Meta Business Suite tab nahi mila — pehle Business Suite kholo, phir Scan dabao." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "SCAN_PORTFOLIOS" }, async (resp) => {
        if (!resp || !resp.ok) {
          sendResponse({ ok: false, error: "Scan nahi ho paya — Meta tab par extension panel load hone do, phir dobara Scan dabao." });
          return;
        }
        // Wide scan fallback: current tab se 2 se kam mile to temp tab me
        // Business Info page kholkar dobara scan (saare portfolios ke liye).
        let allCandidates = [...(resp.candidates || [])];
        let allHints = [...(resp.nameHints || [])];
        let wideUsed = false;
        let dangerPopupSeen = Boolean(resp.dangerPopup);
        // Tagda wide scan (v3.2.28): current tab se 3 se kam mile, ya 2 se
        // kam naam wale mile, to temp tabs me 3 pages (Business Info / Home /
        // WhatsApp accounts) par switcher + harvest dobara chalao aur sab
        // merge karo — account ke SAARE portfolios pakadne ke liye. User ka
        // asal tab disturb nahi hota; har page par timeout hai.
        const namedCountNow = () => allCandidates.filter((c) => c && c.name).length;
        // v3.2.28 Graph scan (pehle chalta hai): /me/businesses se saare BMs
        // ek call me — mile to temp-tab wide scan ki zaroorat hi nahi.
        let graphUsed = false;
        try {
          const graphCands = await scanBusinessesViaGraph(resp.bmToken || "");
          if (graphCands.length) {
            graphUsed = true;
            const byId = new Map(allCandidates.map((c) => [String((c && c.id) || ""), c]));
            for (const gc of graphCands) {
              const prev = byId.get(String(gc.id));
              if (!prev) {
                allCandidates.push(gc);
                byId.set(String(gc.id), gc);
              } else {
                if (!prev.name && gc.name) prev.name = gc.name;
                if (gc.verification_status) prev.verification_status = gc.verification_status;
                if (!prev.source || prev.source === "manual") prev.source = "graph";
              }
            }
          }
        } catch (_e) {}
        if (!graphUsed && (allCandidates.length < 3 || namedCountNow() < 2)) {
          const seedUrls = [
            withBusinessId("https://business.facebook.com/latest/settings/business_info", tab.url),
            withBusinessId("https://business.facebook.com/latest/", tab.url),
            withBusinessId("https://business.facebook.com/latest/settings/whatsapp_accounts", tab.url),
          ];
          // Ek hi background tab teeno pages ghumega (tab baar-baar nahi
          // khulta); kaafi portfolios milte hi multi-scan khud ruk jayega.
          const wide = await wideScanViaTempTabMulti(seedUrls);
          if (wide && ((wide.candidates || []).length || (wide.nameHints || []).length || wide.dangerPopup)) {
            wideUsed = true;
            if (wide.dangerPopup) dangerPopupSeen = true;
            const seenIds = new Set(allCandidates.map((c) => String((c && c.id) || "")));
            for (const c of wide.candidates || []) {
              if (!c || !c.id) continue;
              const cid = String(c.id);
              if (!seenIds.has(cid)) {
                seenIds.add(cid);
                allCandidates.push(c);
              } else {
                const prev = allCandidates.find((x) => String(x.id) === cid);
                if (prev && !prev.name && c.name) prev.name = c.name;
              }
            }
            allHints = [...new Set([...allHints, ...(wide.nameHints || [])])];
          }
        }
        const store = await getStorage([PORTFOLIOS_KEY, ACTIVE_PORTFOLIO_KEY]);
        const merged = sanitizePortfolios([...allCandidates, ...(store[PORTFOLIOS_KEY] || [])]);
        let active = store[ACTIVE_PORTFOLIO_KEY] || null;
        if (!active && resp.current && resp.current.id) {
          active = { name: String(resp.current.name || "").slice(0, 120), id: String(resp.current.id), source: "scan" };
        }
        const toSave = { [PORTFOLIOS_KEY]: merged };
        if (active) toSave[ACTIVE_PORTFOLIO_KEY] = active;
        await setStorage(toSave);
        const candNameSet = new Set(merged.map((c) => String(c.name || "").toLowerCase()));
        const nameHints = [
          ...new Set(
            allHints.map((n) => String(n || "").trim()).filter((n) => n && !candNameSet.has(n.toLowerCase()))
          ),
        ].slice(0, 20);
        sendResponse({ ok: true, portfolios: merged, active, current: resp.current || null, scanned: allCandidates.length, nameHints, wideScan: wideUsed, graphScan: graphUsed, dangerPopup: dangerPopupSeen });
      });
    });
    return true;
  }

  if (msg.type === "OPEN_PORTFOLIO_PAGE") {
    const stageUrl = msg.stage === "security_center" ? STAGE2_URL : msg.stage === "whatsapp_accounts" ? WHATSAPP_URL : STAGE1_URL;
    const url = applyActivePortfolio(stageUrl, msg.businessId ? { id: msg.businessId } : null);
    findBestMetaTab().then(({ tab }) => {
      if (tab && tab.id) {
        chrome.tabs.update(tab.id, { active: true, url }, () => sendResponse({ ok: true }));
      } else {
        chrome.tabs.create({ url }, () => sendResponse({ ok: true }));
      }
    });
    return true;
  }

  if (msg.type === "INJECT_OR_SHOW_PANEL_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        chrome.tabs.create({ url: STAGE1_URL }, (created) => {
          sendResponse({
            ok: true,
            openedNewTab: true,
            message: "Opened Meta Business Suite — log in if prompted and the Auto-Pilot HUD will appear at top-right.",
            tabId: created && created.id,
          });
        });
        return;
      }
      const injected = await ensureContentScriptInjected(tab.id);
      if (!injected) {
        sendResponse({ ok: false, error: "Could not inject on this tab. Reload business.facebook.com and try again." });
        return;
      }
      chrome.tabs.update(tab.id, { active: true });
      safeSendMessage(tab.id, { type: "SHOW_PANEL_EXPANDED" }, (resp) => {
        sendResponse({ ok: true, injected: true, resp: resp || null });
      });
    });
    return true;
  }

  if (msg.type === "GET_PROFILE_STATE") {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      sendResponse({ ok: true, state: (res && res[STORAGE_KEY]) || null });
    });
    return true;
  }

  if (msg.type === "SET_PENDING_AUTOSTART") {
    // Pilot persists its running mode right before a countdown navigation so
    // the next page (fresh content script) resumes the same MASTER/full run.
    const mode = msg.mode || "running_full";
    chrome.storage.local.set({ [PENDING_AUTOSTART_KEY]: { mode, createdAt: Date.now() } }, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === "CLEAR_PENDING_AUTOSTART") {
    chrome.storage.local.remove([PENDING_AUTOSTART_KEY], () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === "CONSUME_PENDING_AUTOSTART") {
    chrome.storage.local.get([PENDING_AUTOSTART_KEY], (res) => {
      const p = res && res[PENDING_AUTOSTART_KEY];
      if (p && p.createdAt && Date.now() - p.createdAt < 120000) {
        chrome.storage.local.remove([PENDING_AUTOSTART_KEY]);
        sendResponse({ ok: true, pending: p });
      } else {
        sendResponse({ ok: true, pending: null });
      }
    });
    return true;
  }

  if (msg.type === "SAVE_QUICK_FIELDS") {
    const updates = msg.fields && typeof msg.fields === "object" ? msg.fields : {};
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const state = (res && res[STORAGE_KEY]) || null;
      if (!state || !state.fields) {
        sendResponse({ ok: false, error: "Upload your Udyam PDF in the dashboard first." });
        return;
      }
      const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      for (const [key, rawVal] of Object.entries(updates)) {
        if (!state.fields[key]) continue;
        const val = String(rawVal ?? "").trim();
        const prevExt = String(state.fields[key].extracted_value || "").trim();
        state.fields[key].value = val;
        state.fields[key].updated_at = ts;
        if (!val) state.fields[key].source = "missing";
        else if (prevExt) state.fields[key].source = val === prevExt ? "pdf" : "edited";
        else state.fields[key].source = "manual_added";
      }
      state.updated_at = ts;
      if (state.mode === "blank") state.mode = "manual";
      chrome.storage.local.set({ [STORAGE_KEY]: state }, () => {
        sendResponse({ ok: true, state });
      });
    });
    return true;
  }

  if (msg.type === "MARK_STAGE1_SAVED") {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const state = (res && res[STORAGE_KEY]) || null;
      if (!state) {
        sendResponse({ ok: false, error: "No saved profile yet." });
        return;
      }
      state.workflow_progress = {
        ...(state.workflow_progress || {}),
        stage1_business_info_saved: true,
        stage1_saved_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      };
      chrome.storage.local.set({ [STORAGE_KEY]: state }, () => {
        sendResponse({ ok: true, state });
      });
    });
    return true;
  }

  if (msg.type === "MARK_WHATSAPP_CREATED") {
    chrome.storage.local.get([STORAGE_KEY], (res) => {
      const state = (res && res[STORAGE_KEY]) || null;
      if (!state) {
        sendResponse({ ok: false, error: "No saved profile yet." });
        return;
      }
      const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      state.workflow_progress = {
        ...(state.workflow_progress || {}),
        whatsapp_account_created: true,
        whatsapp_created_at: ts,
      };
      if (state.checklist && state.checklist.step3_whatsapp) {
        state.checklist.step3_whatsapp.account_created_in_meta = true;
      }
      state.updated_at = ts;
      chrome.storage.local.set({ [STORAGE_KEY]: state }, () => {
        sendResponse({ ok: true, state });
      });
    });
    return true;
  }

  if (msg.type === "GET_ORIGINAL_PDF_BASE64") {
    chrome.storage.local.get([STORAGE_KEY, PDF_B64_KEY], (res) => {
      const state = res && res[STORAGE_KEY];
      const b64 = res && res[PDF_B64_KEY];
      if (!b64) {
        sendResponse({ ok: false, error: "No original Udyam PDF stored locally yet." });
        return;
      }
      sendResponse({
        ok: true,
        filename: (state && state.original_pdf && state.original_pdf.filename) || "udyam_certificate.pdf",
        sha256: (state && state.original_pdf && state.original_pdf.sha256) || "",
        base64: b64,
      });
    });
    return true;
  }

  if (msg.type === "TRIGGER_AUTOFILL_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, not_meta_tab: true, error: "No open business.facebook.com tab." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "RUN_AUTOFILL_NOW" }, (resp) => {
        sendResponse(resp || { ok: true });
      });
    });
    return true;
  }

  if (msg.type === "TRIGGER_DIAGNOSE_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, not_meta_tab: true, error: "Open business.facebook.com first." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "DIAGNOSE_PAGE" }, (resp) => sendResponse(resp || { ok: false }));
    });
    return true;
  }

  if (msg.type === "TRIGGER_ATTACH_PDF_ACTIVE_TAB") {
    findBestMetaTab().then(async ({ tab }) => {
      if (!tab || !tab.id || !tab.url || !tab.url.startsWith("https://business.facebook.com/")) {
        sendResponse({ ok: false, not_meta_tab: true, error: "Open Meta Business Suite first." });
        return;
      }
      await ensureContentScriptInjected(tab.id);
      safeSendMessage(tab.id, { type: "ATTACH_PDF_NOW" }, (resp) => {
        sendResponse(resp || { ok: true });
      });
    });
    return true;
  }
});
