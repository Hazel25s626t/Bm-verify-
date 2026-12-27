/**
 * BM Verify v3.2.10 — ES module bootstrap for the extension UI page (index.html).
 * Classic <script> tags cannot parse `export` syntax, so every module is loaded
 * here and exposed on globalThis.BmVerify* before the classic app.js runs.
 */
import * as Models from "./models.js";
import * as IndiaGeo from "./india_geo.js";
import * as Validator from "./validator.js";
import * as Checklist from "./checklist.js";
import * as Store from "./store.js";
import * as Extractor from "./extractor.js";

globalThis.BmVerifyModels = Models;
globalThis.BmVerifyIndiaGeo = IndiaGeo;
globalThis.BmVerifyValidator = Validator;
globalThis.BmVerifyChecklist = Checklist;
globalThis.BmVerifyStore = Store;
globalThis.BmVerifyExtractor = Extractor;

const s = document.createElement("script");
s.src = "js/app.js";
s.onerror = () => {
  const b = document.getElementById("status-banner") || document.body;
  b.textContent = "Failed to load app.js — please reload the extension page.";
};
document.body.appendChild(s);
