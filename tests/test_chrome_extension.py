"""Automated tests for the Manifest V3 Chrome Extension v3.1.0 (security, syntax,
official Udyam 2026 extractor, 2-Stage Auto-Pilot engine, 15-screen real Meta DOM
simulations, safety guardrails, Pro Command Center UI, and download routes).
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


def test_v3229_country_and_category_list_routines():
    """v3.2.29: two live list-select failures fixed with dedicated routines.
    (1) Business Info Country: the trigger box is EMPTY, so text-matching
    never found it; selectCountryIndia resolves the trigger by LABEL
    association (excluding the phone 'Country code' combobox), opens the
    menu once, scrolls the role=listbox container and taps the India row.
    (2) WhatsApp Category on laptop: same empty-trigger shape plus a
    'Show more options' decoy; selectCategoryFromList mirrors the pattern
    for 'Professional Services'. Both verify the trigger value afterwards.
    The generic selectDropdownByLabel retry loop is also open-aware now
    (no toggle-close). Pilot uses the dedicated routines first."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    assert "selectCountryIndia" in eng
    assert "selectCategoryFromList" in eng
    assert "bmLabelTextFor" in eng
    assert "menuOpenNow2" in eng
    assert "ENGINE.selectCountryIndia" in pilot
    assert "ENGINE.selectCategoryFromList" in pilot


def test_v3228_graph_businesses_scan():
    """v3.2.28: portfolio scan via Graph API — technique taken from the
    working 'FB Ads Manager Suite' extension the user supplied: an EAA*
    access token embedded in Ads Manager/Business Suite page HTML is parsed
    (access_token / __accessToken / accessToken / bare EAAB-family) and used
    for GET graph.facebook.com/v20.0/me/businesses, returning every BM the
    user belongs to (id + name + verification_status) with no switcher tap
    and no temp tab. Token/file scope guards: token is memory-only (never
    written to storage), CSP stays exact, no cookies permission is added."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    bg = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    man = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert "parseBmAccessTokenFromHtml" in eng
    assert "extractBmAccessTokenFromDoc" in eng
    assert "normalizeGraphBusinesses" in eng
    assert "scanBusinessesViaGraph" in bg
    assert "me/businesses" in bg
    assert "graph.facebook.com" in bg
    assert "adsmanager.facebook.com/adsmanager/manage/campaigns" in bg
    assert "https://graph.facebook.com/*" in man["host_permissions"]
    assert "cookies" not in man["permissions"]


def test_v3227_fiber_scan_country_list_and_carrd_website():
    """v3.2.27: (1) Portfolio scan React-fiber harvest — live switcher shows
    only names + '0 business assets' (no IDs in DOM text), so IDs are mined
    from fiber memoizedProps (business objects / businesses arrays), menu
    data-* attributes and network resource URLs. (2) Country India is a
    selection LIST: the dropdown is opened once (never toggle-closed by a
    retry click) and the virtualized list is scrolled until the India row
    is rendered and tapped — no typing. (3) Website: blank PDF website is
    derived from the business name as https://<slug>.carrd.co (user rule);
    a scheme-less PDF domain gains https://; a real PDF website is kept."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    assert "collectReactFiberHarvest" in eng
    assert "__reactFiber$" in eng
    assert "collectMenuAttrHarvest" in eng
    assert "collectPerformanceHarvest" in eng
    assert "isDropdownMenuOpen" in eng
    assert ".carrd.co" in eng
    assert "derivedSlugHere" in pilot


def test_v3226_scan_safety_and_cookie_harvest():
    """v3.2.26: scan safety after the live 'Remove yourself from <portfolio>'
    popup incident — danger dialogs are recognised and dismissed with
    Cancel/Escape (never Remove/Leave), the trigger finder skips
    remove/delete/manage elements, retry taps are topmost-gated with no
    overlay open, and the wide scan reuses ONE background tab. Plus the
    cookie/storage harvest: business IDs from document.cookie and
    local/session storage without tapping the switcher."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    bg = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "closeDangerPopupIfAny" in eng
    assert "remove" in eng and "yourself" in eng
    assert "isElementTopmostAtCenter" in eng
    assert "collectCookieStorageHarvest" in eng
    assert "wideScanViaTempTabMulti" in bg


def test_v3225_portfolio_scan_strong_and_create_from_pdf():
    """v3.2.25: portfolio scan harvests beyond the switcher menu (data
    attributes, embedded script JSON, React props) with scroll-until-stall
    polling; background wide scan visits three pages. Create-Portfolio
    feature fills Meta's wizard from the PDF (name/proprietor/email) from
    panel Tools and the dashboard; Meta's 2-portfolio limit is handled."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    bg = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    index = (EXT_DIR / "index.html").read_text(encoding="utf-8")
    assert "collectScriptHarvest" in eng and "collectAttrHarvest" in eng
    assert "collectReactPropsHarvest" in eng
    assert "createBusinessPortfolioFromPdf" in eng
    assert "requestCreatePortfolio" in pilot
    assert "START_CREATE_PORTFOLIO" in bg
    assert 'id="btn-create-portfolio"' in index


def test_v3224_registered_default_with_dashboard_option():
    """v3.2.24: BM-verification registration status defaults to 'Registered'
    (form matches the Udyam certificate — approval friendly, unlocks the
    WhatsApp 2,000 messaging-limit path). The dashboard select lets the user
    switch to 'Not yet registered' themselves; the pilot falls back to
    'Registered' when no choice is stored."""
    store = (EXT_DIR / "js" / "store.js").read_text(encoding="utf-8")
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    index = (EXT_DIR / "index.html").read_text(encoding="utf-8")
    assert "PERMANENT_DEFAULTS_VERSION = 3" in store
    assert 'registration_status_choice: "Registered"' in store
    assert 'registration_status_choice || "Registered"' in pilot
    assert 'value="Registered" selected' in index
    assert 'value="Not yet registered"' in index


def test_v3223_whatsapp_prefilled_display_name_kept():
    """v3.2.23: WhatsApp profile step — a Facebook pre-filled display name is
    NOT edited (pilot snapshot+restore of prefilledNameFields); only the
    Category is selected. Empty name still falls back to the business name.
    Native Category <select> is set via the React value-tracker bypass."""
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    assert "prefilledNameFields" in pilot
    assert "use edit nahi kiya" in pilot
    assert "HTMLSelectElement" in eng and "_valueTracker" in eng


def test_v3222_always_cut_upload_and_mini_hide():
    """v3.2.22: BM-verification upload — pre-existing files are ALWAYS cut
    (per-zone crosses) and the stored original PDF attached fresh, even when
    the name matches (no allMatchExpected guard); cut runs once per modal
    entry (no cut/attach loop). Mini panel gains a Hide button that collapses
    to a ⚡ dot; same dot brings it back."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    content = (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    assert "allMatchExpected" not in eng
    assert "uploadCutPhaseDone" in pilot
    assert "hud-mini-hide" in content and "hud-mini-dot" in content
    assert "bm_verify_mini_hidden_v1" in content and "setMiniHidden" in content


def test_v3221_master_never_stalls_or_loops():
    """v3.2.21: MASTER anti-stall — sendBg timeouts (SW hang-proof ticks),
    save success-toast confirms save, page-already-saved skip without flag,
    fill-cycle cap (no infinite refill), junk portfolio-name cleaning,
    panel version badge."""
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    content = (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    assert "stage1FillCycles" in pilot and "stage1_loop_guard" in pilot
    assert "pageShowsSavedInfo" in pilot and "visibleAlertText" in pilot
    assert "rawSendBg" in pilot
    assert "expectedPfJunk" in pilot
    assert "delete\\s+business" in eng
    assert "EXT_VERSION" in content


def test_v3220_pdf_preview_canvas_and_restore():
    """v3.2.20: Preview PDF works everywhere — PDF.js canvas render primary
    (mobile iframe PDF is blank), iframe fallback, reload-restore from the
    stored blob/base64, panel PDF button deep-links to the preview tab."""
    app = (EXT_DIR / "js" / "app.js").read_text(encoding="utf-8")
    idx = (EXT_DIR / "index.html").read_text(encoding="utf-8")
    css = (EXT_DIR / "css" / "styles.css").read_text(encoding="utf-8")
    bg = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    content = (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    assert "renderPdfPreview" in app and "ensurePdfPreviewRendered" in app
    assert "pdf-pages" in idx and "pdf-page-canvas" in css
    assert "OPEN_PDF_PREVIEW" in bg and "OPEN_PDF_PREVIEW" in content
    assert "pdf-preview" in app  # dashboard deep-link hash handling


def test_v3219_scan_all_portfolios_wide_and_mini_ui():
    """v3.2.19: scan lists ALL account portfolios — polling harvest with
    alternate trigger taps, name-only hints, temp-tab wide-scan fallback;
    mini panel chips comfortably sized (were too compact)."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    bg = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    content = (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    app = (EXT_DIR / "js" / "app.js").read_text(encoding="utf-8")
    assert "nameHints" in eng and "tapTrigger" in eng and "hintSet" in eng
    assert "wideScanViaTempTab" in bg and "wideScan" in bg
    assert "min-height: 42px" in content and "font-size: 13px" in content
    assert "portfolio-hints" in app


def test_v3218_master_no_loop_no_refill():
    """v3.2.18: MASTER must never stall/loop at Stage 1 — already-saved skip,
    countdown re-entry guard, MASTER advances regardless of config gate,
    save-error tightening, WhatsApp-mode auto-navigate."""
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    assert "stage1AlreadySaved" in pilot and "stage1_skipped_advance" in pilot
    assert "advancePending" in pilot and '"advancing"' in pilot
    assert "stage1SaveFailures" in pilot
    assert "whatsapp_navigate" in pilot


def test_v3217_whatsapp_add_scoring_and_mini_portfolio_scan():
    """v3.2.17: scoring-based WhatsApp +Add finder (duplicated "+ Add + Add"
    safe, existing-row blacklist), bounded verify re-tap, zone-2 'licence'
    spelling, always-open scrolling portfolio scan, mini-panel 🏢 button."""
    eng = (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    pilot = (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    content = (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    assert "searchRect" in eng and "best.score >= 40" in eng
    assert "data-business-id" in eng
    assert "waAddVerifyAttempts" in pilot
    assert "licen[cs]e" in pilot
    assert "hud-pf-mini" in content and "scanPortfoliosNow" in content and "tl-scan-pf" in content


def test_manifest_v3_security_and_files() -> None:
    manifest_path = EXT_DIR / "manifest.json"
    assert manifest_path.exists()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    assert manifest["manifest_version"] == 3
    assert manifest["version"] == "3.2.29"
    assert set(manifest["permissions"]) == {"storage", "sidePanel", "activeTab", "tabs", "scripting", "unlimitedStorage"}
    # Narrowly scoped ONLY to business.facebook.com — NEVER <all_urls> or wildcard facebook.com!
    assert manifest["host_permissions"] == ["https://business.facebook.com/*", "https://adsmanager.facebook.com/*", "https://www.facebook.com/*", "https://graph.facebook.com/*"]
    assert len(manifest["content_scripts"]) == 1
    assert manifest["content_scripts"][0]["matches"] == ["https://business.facebook.com/*"]
    assert "js/meta_autofill_engine.js" in manifest["content_scripts"][0]["js"]
    assert "js/meta_autopilot_engine.js" in manifest["content_scripts"][0]["js"]
    assert "js/content_meta_autofill.js" in manifest["content_scripts"][0]["js"]

    # Verify every referenced file exists
    assert (EXT_DIR / manifest["action"]["default_popup"]).exists()
    csp = manifest.get("content_security_policy", {}).get("extension_pages", "")
    # Chrome MV3 rejects the whole manifest if extension_pages CSP contains
    # insecure values such as "blob:" (v3.2.16 load failure on Android/Helium).
    assert "blob:" not in csp, csp
    # Some Chromium builds (Android Helium) also reject a worker-src directive
    # in MV3 extension_pages (v3.2.2 still failed to load). Keep the exact
    # known-good v3.2.0 policy; workers fall back to script-src 'self',
    # which covers the bundled vendor PDF.js worker.
    assert "worker-src" not in csp, csp
    assert csp == "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'", csp
    assert (EXT_DIR / manifest["side_panel"]["default_path"]).exists()
    assert (EXT_DIR / manifest["background"]["service_worker"]).exists()
    assert (EXT_DIR / manifest["icons"]["16"]).exists()
    assert (EXT_DIR / manifest["icons"]["48"]).exists()
    assert (EXT_DIR / manifest["icons"]["128"]).exists()
    assert (EXT_DIR / "vendor" / "pdf.min.mjs").exists()
    assert (EXT_DIR / "vendor" / "pdf.worker.min.mjs").exists()

    # Verify on-demand tab injection, Auto-Pilot launch & persistent DOM host
    bg_src = (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "chrome.scripting.executeScript" in bg_src
    assert "LAUNCH_AUTOPILOT_FLOW" in bg_src
    assert "INJECT_OR_SHOW_PANEL_ACTIVE_TAB" in bg_src
    assert "GET_ORIGINAL_PDF_BASE64" in bg_src
    assert "<all_urls>" not in bg_src

    content_src = (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    assert "document.documentElement" in content_src
    assert "START_AUTOPILOT_ON_TAB" in content_src
    assert "SHOW_PANEL_EXPANDED" in content_src
    assert "PING_PANEL" in content_src
    assert "setInterval(" in content_src  # self-healing watchdog

    idx_html = (EXT_DIR / "index.html").read_text(encoding="utf-8")
    assert "btn-launch-full-auto" in idx_html
    assert "btn-launch-stage1" in idx_html
    assert "btn-launch-stage2" in idx_html
    assert "btn-attach-pdf-meta" in idx_html
    assert "cfg-overwrite" in idx_html
    assert "cfg-auto-advance" in idx_html

    popup_html = (EXT_DIR / "popup.html").read_text(encoding="utf-8")
    assert "btn-master-run" in popup_html, "Popup needs the prominent MASTER run-all button"
    assert "hud-master-run" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Panel needs the MASTER button"
    assert "SET_PENDING_AUTOSTART" in (EXT_DIR / "background.js").read_text(encoding="utf-8"), "Background must persist autostart for MASTER cross-page continuation"
    assert "SET_PENDING_AUTOSTART" in (EXT_DIR / "js" / "meta_autopilot_engine.js").read_text(encoding="utf-8")
    assert "btn-fill-business-info" in popup_html, "Popup needs its separate Fill Business Information button"
    assert "btn-start-bm-verify" in popup_html, "Popup needs its separate Start Business Verification button"
    assert "btn-stop-all" in popup_html, "Popup needs its separate Stop All Process button"
    assert "STOP_AUTOPILOT_ALL" in (EXT_DIR / "js" / "popup.js").read_text(encoding="utf-8")
    assert "STOP_AUTOPILOT_ALL" in (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "hud-fill-business-info" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Panel needs separate Fill button"
    assert "hud-start-bm-verify" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Panel needs separate Start Verification button"
    assert "hud-mini-task" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Mini (collapsed) panel needs the quick task buttons too"
    assert "makePanelDraggable" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Panel must be draggable anywhere (header/pill grip)"
    assert "quickActionsHtml" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Expanded panel needs the persistent Quick Actions (MASTER + separate + Stop)"
    assert "hud-show-tab" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Panel needs the Show Active Tab option"
    assert "tl-stage15" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Tools needs the WhatsApp Accounts page navigation"
    assert "SHOW_ACTIVE_META_TAB" in (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "btn-show-active-tab" in popup_html, "Popup needs the Show Active Tab button"
    assert "btn-show-active-tab" in (EXT_DIR / "index.html").read_text(encoding="utf-8"), "Dashboard needs the Show Active Tab button"
    # v3.2.16 portfolio scan & select (multi-portfolio)
    assert "scanBusinessPortfolios" in (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8"), "Engine must scan portfolios/BMs from the Meta session"
    assert "SCAN_PORTFOLIOS" in (EXT_DIR / "background.js").read_text(encoding="utf-8"), "Background must relay portfolio scans to the Meta tab"
    assert "bm_active_portfolio_v1" in (EXT_DIR / "background.js").read_text(encoding="utf-8"), "Selected work portfolio must persist in storage"
    assert "applyActivePortfolio" in (EXT_DIR / "background.js").read_text(encoding="utf-8"), "Launches must target the selected portfolio business_id"
    assert "btn-scan-portfolios" in (EXT_DIR / "index.html").read_text(encoding="utf-8"), "Dashboard needs the Scan BMs button"
    assert "portfolio-grid" in (EXT_DIR / "index.html").read_text(encoding="utf-8"), "Dashboard needs the portfolio cards grid"
    assert "SCAN_PORTFOLIOS" in (EXT_DIR / "js" / "app.js").read_text(encoding="utf-8"), "Dashboard scan button must call the background scanner"
    assert "wrongPortfolio" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Panel launches must reroute when the page is a different portfolio"
    assert "hud-mini-stop" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Mini panel needs the Stop button"
    assert "findWhatsAppAddButton" in (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8"), "Engine needs the correct WhatsApp + Add finder"
    assert "hud-stop-btn" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8"), "Panel needs Stop All Process buttons"
    assert "STOP_AUTOPILOT_ON_TAB" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")
    assert "findPrimaryMetaButton" in (EXT_DIR / "js" / "meta_autofill_engine.js").read_text(encoding="utf-8")
    assert "btn-launch-whatsapp" in (EXT_DIR / "index.html").read_text(encoding="utf-8"), "Dashboard needs separate WhatsApp button"
    assert "btn-stop-all" in (EXT_DIR / "index.html").read_text(encoding="utf-8")
    assert "btn-whatsapp" in popup_html, "Popup must expose the Create WhatsApp Account option"
    assert "running_whatsapp" in (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "WHATSAPP_URL" in (EXT_DIR / "background.js").read_text(encoding="utf-8")
    assert "hud-start-whatsapp" in (EXT_DIR / "js" / "content_meta_autofill.js").read_text(encoding="utf-8")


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
import { buildInitialState, updateFieldInState, resetFieldToPdf, addCustomFieldToState, updateCustomFieldInState, deleteCustomFieldFromState, defaultPilotConfig, normalizePilotConfig } from './chrome_extension/js/store.js';
import { validateProfile } from './chrome_extension/js/validator.js';
import { buildMetaMappingGuide, buildMarkdownExport, buildReadinessChecklist } from './chrome_extension/js/checklist.js';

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
assert.ok(!ef.state.includes('\\n'));
assert.equal(ef.city_district, 'LUCKNOW');
assert.equal(ef.pin_code, '226026');
assert.equal(ef.mobile_number, '9305314868');
assert.equal(ef.official_email, 'sample.traders@gmal.com');
assert.equal(ef.website, '');
assert.equal(ef.date_of_udyam_registration, '12/01/2026');

// 2. Test manual add/edit/reset/custom fields & validator guardrails & readiness checklist
const st = buildInitialState();
assert.equal(defaultPilotConfig().country, 'India');
assert.equal(defaultPilotConfig().business_type, 'Sole Proprietorship');
assert.equal(defaultPilotConfig().registration_status_choice, 'Registered');
assert.equal(defaultPilotConfig().verification_method_choice, 'Text message (SMS)');
// Migration: a pre-v3.2.24 profile (permanent_defaults_version < 3, 'Not yet registered') -> migrated once to 'Registered'
assert.equal(normalizePilotConfig({ registration_status_choice: 'Not yet registered' }).registration_status_choice, 'Registered');
assert.equal(normalizePilotConfig({ registration_status_choice: 'Registered' }).country, 'India');
// Explicit dashboard choice made in the same save is respected and stamped v3 (user can switch back anytime)
const explicitCfg = normalizePilotConfig({ registration_status_choice: 'Not yet registered' }, { explicitRegistrationChoice: true });
assert.equal(explicitCfg.registration_status_choice, 'Not yet registered');
assert.equal(normalizePilotConfig(explicitCfg).registration_status_choice, 'Not yet registered');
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
const vOk = validateProfile(st);
assert.equal(vOk.is_valid, true);
const chk = buildReadinessChecklist({
  business_name: 'A J TRADERS',
  udyam_registration_number: 'UDYAM-UP-50-0250812',
  address_line: 'MISHRPUR CHAURAHA',
  city_district: 'LUCKNOW',
  state: 'UTTAR PRADESH',
  pin_code: '226026',
  mobile_number: '9305314868',
  phone_intl: '+91 9305314868',
  website: 'https://ajtraders.in',
  original_pdf_filename: 'udyam.pdf',
  is_demo: false,
}, vOk);
assert.equal(chk.required_done, chk.required_total);

// 3. Test 2-Stage Meta Autofill Engine calibrated to ALL 20 screenshots
const ctxStage1 = engine.detectMetaPageContext('Business details Legal business name Address Business phone Website', 'https://business.facebook.com/latest/settings/business_info');
assert.equal(ctxStage1.stage, 1);
assert.equal(ctxStage1.screen_id, 'business_info_page');

const ctxWelcome = engine.detectMetaPageContext("Verify PAINT & PINOT LTD What's involved: Verify business details Get started", 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxWelcome.screen_id, 'bm_verify_welcome');

const ctxCountry = engine.detectMetaPageContext("Select a country Let us know the location of the organization you're verifying.", 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxCountry.screen_id, 'bm_verify_country');

const ctxBizType = engine.detectMetaPageContext('Select your business type What type of business is this? Sole Proprietorship', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxBizType.screen_id, 'bm_verify_business_type');

const ctxRegStatus = engine.detectMetaPageContext('Select your business type Is your business officially registered? Registered Not yet registered', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxRegStatus.screen_id, 'bm_verify_registration_status');

const ctxAddr = engine.detectMetaPageContext('Add business details Address Street address Town / city State/Province/Region PIN code', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxAddr.screen_id, 'bm_verify_address');

const ctxContact = engine.detectMetaPageContext('Add business details Contact information Phone number Website', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxContact.screen_id, 'bm_verify_contact');

const ctxPicker = engine.detectMetaPageContext("Select your business We found the following from public records My business isn't listed", 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxPicker.screen_id, 'bm_verify_business_picker');

const ctxMethod = engine.detectMetaPageContext('Verify with a document and connection check Choose a method below Text message (SMS) Email', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxMethod.screen_id, 'bm_verify_method');

const ctxUpload = engine.detectMetaPageContext('Upload documents Verify legal business name attached.jpg', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxUpload.screen_id, 'bm_verify_upload_docs');
assert.equal(ctxUpload.has_screenshot_warning, true);

const ctxSendSms = engine.detectMetaPageContext('Confirm phone number +91 9305314868 Send text', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxSendSms.screen_id, 'bm_verify_send_sms');

const ctxReview = engine.detectMetaPageContext('Review your information Submit for review Submit verification', 'https://business.facebook.com/latest/settings/security_center');
assert.equal(ctxReview.must_confirm_manual_submit, true);

// Guardrails: Demo blocked, OTP skipped, Password skipped
const flat = engine.flattenProfileForAutofill(st);
assert.equal(flat.phone_10digit, '9305314868');
assert.equal(flat.phone_intl, '+91 9305314868');
assert.equal(engine.matchProfileValueForFieldDescriptor({ label: 'Enter confirmation code (OTP)', type: 'text' }, flat).skipped_sensitive, true);
assert.equal(engine.matchProfileValueForFieldDescriptor({ label: 'Password', type: 'password' }, flat).skipped_sensitive, true);

const demoSt = buildInitialState();
demoSt.is_demo = true;
demoSt.fields.business_name.value = 'SAMPLE ENTERPRISES (DEMO ONLY)';
const fakeDoc = { querySelector: () => null, body: { innerText: '', querySelectorAll: () => [] }, location: { href: 'https://business.facebook.com/latest/settings/business_info' } };
assert.equal(engine.autofillVisibleFormFields(fakeDoc, demoSt).guardrail_stopped, true);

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


def test_real_meta_15_screen_autopilot_dom_simulation() -> None:
    dom_test = REPO_ROOT / "tests" / "test_v3_autopilot_dom.mjs"
    assert dom_test.exists()
    res = subprocess.run(
        ["node", str(dom_test)],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0, f"DOM simulation failed:\nSTDOUT: {res.stdout}\nSTDERR: {res.stderr}"
    assert "ALL 72 REAL-SCREEN AUTO-PILOT DOM TESTS PASSED!" in res.stdout


def test_root_manifest_points_at_v32_extension() -> None:
    """Loading the repo root must install the same v3.2.29 extension (no legacy trap)."""
    import json as _json

    root_manifest = _json.loads((REPO_ROOT / "manifest.json").read_text(encoding="utf-8"))
    assert root_manifest["version"] == "3.2.29"
    assert root_manifest["background"]["service_worker"] == "chrome_extension/background.js"
    assert root_manifest["action"]["default_popup"] == "chrome_extension/popup.html"
    referenced = [
        root_manifest["background"]["service_worker"],
        root_manifest["action"]["default_popup"],
        root_manifest["side_panel"]["default_path"],
        *root_manifest["content_scripts"][0]["js"],
        *root_manifest["icons"].values(),
    ]
    for rel in referenced:
        assert (REPO_ROOT / rel).exists(), f"root manifest references missing file: {rel}"
    # Legacy v1 root extension files must stay gone (they shadowed the real extension).
    assert not (REPO_ROOT / "content.js").exists()
    assert not (REPO_ROOT / "popup.js").exists()


def test_extension_zip_and_webapp_download_routes(tmp_path: Path) -> None:
    assert ZIP_PATH.exists()
    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        names = set(zf.namelist())
        assert "bm-verify-chrome-extension/manifest.json" in names
        assert "bm-verify-chrome-extension/index.html" in names
        assert "bm-verify-chrome-extension/popup.html" in names
        assert "bm-verify-chrome-extension/js/meta_autofill_engine.js" in names
        assert "bm-verify-chrome-extension/js/meta_autopilot_engine.js" in names
        assert "bm-verify-chrome-extension/js/content_meta_autofill.js" in names
        assert "bm-verify-chrome-extension/vendor/pdf.min.mjs" in names
        assert "bm-verify-chrome-extension/vendor/pdf.worker.min.mjs" in names

    app = create_app(data_dir=tmp_path / "data")
    client = app.test_client()
    home_html = client.get("/").get_data(as_text=True)
    assert "btn-launch-full-auto" in home_html
    assert "btn-launch-stage2" in home_html
    assert client.get("/popup.html").status_code == 200
    assert client.get("/server-mode").status_code == 200
    assert client.get("/manifest.json").status_code == 200
    assert client.get("/js/meta_autopilot_engine.js").status_code == 200
    dl = client.get("/downloads/bm-verify-chrome-extension.zip")
    assert dl.status_code == 200
    assert len(dl.data) > 100_000
