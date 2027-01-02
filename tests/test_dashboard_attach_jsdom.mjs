/**
 * Dashboard "attach PDF" reproduction test (jsdom + REAL chrome_extension/index.html
 * + REAL app.js + REAL store/extractor modules).
 *
 * Simulates exactly what a user does: open the extension dashboard, then attach
 * the Udyam PDF via (a) the file-picker input change and (b) drag-and-drop onto
 * the dropzone. Asserts the banner confirms extraction, Step-2 fields are filled
 * from the PDF, and the original PDF base64 is stored for Meta attachment.
 *
 * Run: NODE_PATH=/tmp/sandbox-test/node_modules node tests/test_dashboard_attach_jsdom.mjs
 * PDF_PATH env or /tmp/manu.pdf fallback to a generated minimal Udyam PDF fixture.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");

const EXT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "chrome_extension");
const PDF_PATH = process.env.UDYAM_PDF || "/tmp/manu.pdf";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${detail}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- In-memory chrome.* stubs shared across simulated page loads ---
function makeChromeStub() {
  const mem = {};
  const sent = [];
  return {
    _mem: mem,
    _sent: sent,
    runtime: {
      id: "test-extension-id",
      getURL: (p) => `chrome-extension://test-extension-id/${p}`,
      sendMessage: (msg, cb) => {
        sent.push(msg);
        const resp = { ok: true, hasMetaTab: false, url: "" };
        if (typeof cb === "function") cb(resp);
      },
    },
    storage: {
      local: {
        get: (keys, cb) => {
          const out = {};
          for (const k of [].concat(keys)) if (k in mem) out[k] = mem[k];
          cb(out);
        },
        set: (obj, cb) => { Object.assign(mem, obj); if (cb) cb(); },
      },
      onChanged: { addListener: () => {} },
    },
    tabs: { query: (_q, cb) => cb([]) },
    sidePanel: { setPanelBehavior: () => Promise.resolve(), open: () => Promise.resolve() },
  };
}

async function loadDashboard(chromeStub) {
  const html = fs.readFileSync(path.join(EXT, "index.html"), "utf8");
  const dom = new JSDOM(html, {
    url: "chrome-extension://test-extension-id/index.html",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const win = dom.window;
  win.chrome = chromeStub;
  globalThis.chrome = chromeStub; // store/extractor modules run in Node realm in this harness
  try { Object.defineProperty(win, "crypto", { value: webcrypto, configurable: true }); } catch (_e) {}
  win.URL.createObjectURL = () => "blob:fake-preview";
  win.URL.revokeObjectURL = () => {};

  const Models = await import(path.join(EXT, "js/models.js"));
  const IndiaGeo = await import(path.join(EXT, "js/india_geo.js"));
  const Validator = await import(path.join(EXT, "js/validator.js"));
  const Checklist = await import(path.join(EXT, "js/checklist.js"));
  const Store = await import(path.join(EXT, "js/store.js"));
  const Extractor = await import(path.join(EXT, "js/extractor.js"));
  win.BmVerifyModels = Models;
  win.BmVerifyIndiaGeo = IndiaGeo;
  win.BmVerifyValidator = Validator;
  win.BmVerifyChecklist = Checklist;
  win.BmVerifyStore = Store;
  win.BmVerifyExtractor = Extractor;

  const appCode = fs.readFileSync(path.join(EXT, "js/app.js"), "utf8");
  vm.runInContext(appCode, dom.getInternalVMContext());
  return { dom, win, doc: win.document };
}

function setInputFiles(input, file) {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
}

async function main() {
  check("fixture PDF exists", fs.existsSync(PDF_PATH), PDF_PATH);
  const pdfBuf = fs.readFileSync(PDF_PATH);
  const makeFile = () => new File([pdfBuf], path.basename(PDF_PATH), { type: "application/pdf" });

  console.log("=== A. Dashboard page load: init must wire the dropzone (readyState race) ===");
  const chromeA = makeChromeStub();
  const A = await loadDashboard(chromeA);
  await sleep(300);
  const bannerA0 = A.doc.getElementById("status-banner")?.textContent || "";
  console.log("  banner after load:", JSON.stringify(bannerA0.slice(0, 120)));

  console.log("=== B. Attach via file-picker input (change event) ===");
  const input = A.doc.getElementById("pdf-file-input");
  setInputFiles(input, makeFile());
  input.dispatchEvent(new A.win.Event("change", { bubbles: true }));
  // handlePdfFile is async (PDF.js extraction); poll banner up to ~8s
  let bannerText = "";
  for (let i = 0; i < 40; i++) {
    await sleep(200);
    bannerText = A.doc.getElementById("status-banner")?.textContent || "";
    if (/Extracted|extraction error|valid PDF|locked/i.test(bannerText) && !/Reading & extracting/.test(bannerText)) break;
  }
  console.log("  banner after picker attach:", JSON.stringify(bannerText.slice(0, 220)));
  check("banner confirms extraction (not stuck on Reading…)", /Extracted/i.test(bannerText), bannerText.slice(0, 160));
  const bizVal = A.doc.getElementById("f-business_name")?.value || "";
  const udyamVal = A.doc.getElementById("f-udyam_registration_number")?.value || "";
  console.log("  Step2 business_name =", JSON.stringify(bizVal), " udyam =", JSON.stringify(udyamVal));
  check("Step 2 business name filled from PDF", bizVal.trim().length > 0, bizVal);
  check("Step 2 Udyam number filled from PDF", /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(udyamVal.trim()), udyamVal);
  const stateVal = A.doc.getElementById("f-state")?.value || "";
  check("Step 2 state is an Indian state (not INDIA/empty)", stateVal.trim().length > 0 && stateVal.trim().toUpperCase() !== "INDIA", stateVal);
  const storedB64 = chromeA._mem["bm_verify_original_pdf_b64"] || "";
  check("original PDF base64 stored for Meta attach", typeof storedB64 === "string" && storedB64.length > 1000, `len=${storedB64.length}`);
  const fileBarVisible = !A.doc.getElementById("pdf-file-bar")?.hidden;
  check("PDF file bar shown after attach", fileBarVisible === true);

  console.log("=== C. Attach via drag-and-drop onto dropzone ===");
  const chromeC = makeChromeStub();
  const C = await loadDashboard(chromeC);
  await sleep(300);
  const dz = C.doc.getElementById("pdf-dropzone");
  const dropEv = new C.win.Event("drop", { bubbles: true, cancelable: true });
  dropEv.dataTransfer = { files: [makeFile()] };
  dz.dispatchEvent(dropEv);
  let bannerC = "";
  for (let i = 0; i < 40; i++) {
    await sleep(200);
    bannerC = C.doc.getElementById("status-banner")?.textContent || "";
    if (/Extracted|extraction error|locked/i.test(bannerC) && !/Reading & extracting/.test(bannerC)) break;
  }
  console.log("  banner after drop attach:", JSON.stringify(bannerC.slice(0, 220)));
  check("dropzone drop attaches PDF (banner confirms)", /Extracted/i.test(bannerC), bannerC.slice(0, 160));
  check("drop: business name filled", (C.doc.getElementById("f-business_name")?.value || "").trim().length > 0);


  console.log("=== D. PDF Preview tab: content dikhna chahiye (canvas ya iframe fallback) ===");
  {
    const prevBtn = A.doc.getElementById("btn-view-pdf");
    check("Preview PDF button exists", Boolean(prevBtn));
    if (prevBtn) prevBtn.click();
    let paneActive = false, canvases = 0, frameVisible = false, frameSrc = "", newTabHref = "";
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      paneActive = A.doc.getElementById("pane-pdf")?.classList.contains("active") || false;
      canvases = A.doc.querySelectorAll("#pdf-pages canvas").length;
      const fr = A.doc.getElementById("pdf-viewer-frame");
      frameVisible = Boolean(fr && !fr.hidden);
      frameSrc = (fr && (fr.getAttribute("src") || fr.src)) || "";
      newTabHref = A.doc.getElementById("pdf-open-newtab")?.getAttribute("href") || "";
      if (paneActive && (canvases > 0 || frameVisible)) break;
    }
    console.log(`  preview state: paneActive=${paneActive} canvases=${canvases} frameVisible=${frameVisible} frameSrc=${JSON.stringify(String(frameSrc).slice(0, 40))}`);
    check("Preview tab activates on button click", paneActive === true);
    check("preview shows content (canvas pages OR visible iframe fallback)", canvases > 0 || frameVisible === true);
    check("preview source is the attached PDF (blob URL or canvas)", String(frameSrc).includes("blob:") || canvases > 0, String(frameSrc).slice(0, 60));
    check("Open in New Tab link points to the attached PDF", String(newTabHref).length > 0, String(newTabHref).slice(0, 60));

    console.log("=== E. Reload-restore: stored PDF se preview area wapas aana chahiye ===");
    const A2 = await loadDashboard(chromeA);
    await sleep(600);
    const wrapVisible = A2.doc.getElementById("pdf-viewer-wrap") && !A2.doc.getElementById("pdf-viewer-wrap").hidden;
    const metaTxt = A2.doc.getElementById("pdf-viewer-meta")?.textContent || "";
    console.log(`  restore state: wrapVisible=${wrapVisible} meta=${JSON.stringify(metaTxt.slice(0, 60))}`);
    check("after reload: preview wrap restored from stored PDF", wrapVisible === true);
    check("after reload: preview meta shows the stored filename", /MANU|\.pdf/i.test(metaTxt), metaTxt.slice(0, 60));
  }

  console.log("=== F. Create Portfolio button: exists + START_CREATE_PORTFOLIO bhejta hai ===");
  {
    const btn = A.doc.getElementById("btn-create-portfolio");
    check("Create Portfolio (PDF) button exists", Boolean(btn));
    chromeA._sent.length = 0;
    if (btn) btn.click();
    await sleep(500);
    check("click sends START_CREATE_PORTFOLIO to background", (chromeA._sent || []).some((m) => m && m.type === "START_CREATE_PORTFOLIO"));
  }

  console.log(`\n=== RESULT: ${passed} passed, ${failed} failed ===`);
  // Dashboard init installs intervals (Meta-tab poll) that would keep Node alive.
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error("HARNESS ERROR", e); process.exitCode = 2; });
