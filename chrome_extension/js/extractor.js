/**
 * 100% Client-Side, Read-Only Udyam / MSME / Business Certificate PDF Extractor (v3.2.12).
 *
 * Uses bundled PDF.js (vendor/pdf.min.mjs + vendor/pdf.worker.min.mjs) with
 * automatic main-thread fallback for strict Brave/Chrome MV3 CSPs, plus optional
 * local Flask server fallback when running inside Live Preview (/).
 * Supports official 2022-2026 udyamregistration.gov.in certificates (exact match
 * to Print _ Udyam Registration Certificate PDFs, multi-line labels, Hindi/English
 * bilingual layouts, older 2020-2022 Udyam formats, GST REG-06 / Trade License PDFs,
 * and scanned/image-only detection with paste-text recovery).
 *
 * Never modifies the original PDF and never fabricates missing details.
 */

import { extractExplicitStateFromText, getUdyamStateHint, normalizeStateLookup } from "./india_geo.js";

const DEVANAGARI_RE = /[\u0900-\u097F।॥]+/g;
const BULLET_PREFIX_RE = /^\s*(?:\d{1,2}\s*[.)\-:]\s*|[•●▪■\-–—]\s*)+/;

const BOILERPLATE_PATTERNS = [
  /^government\s+of\s+india$/i,
  /^ministry\s+of\s+micro,?\s+small\s+and\s+medium\s+enterprises$/i,
  /^\(?msme\)?$/i,
  /^udyam\s+registration\s+certificate$/i,
  /^certificate\s+of\s+registration$/i,
  /^msme\s+registration\s+certificate$/i,
  /^udyam\s+registration\s+number$/i,
  /^off?icial\s+address\s+of\s+(?:the\s+)?enterprise$/i,
  /^for\s+availing\s+benefit/i,
  /^for\s+availing\s+beneft/i,
  /^in\s+case\s+of\s+graduation/i,
  /^disclaimer\b/i,
  /^date\s+of\s+printing\b/i,
  /^helpdesk\b/i,
  /^www\.udyamregistration\.gov\.in$/i,
  /^udyam\s+registration$/i,
  /^number$/i,
  /^enterprise$/i,
  /^entrepreneur$/i,
  /^incorporation$/i,
  /^\/\s*registration\s+of$/i,
  /^production\/?\s*business$/i,
  /^of$/i,
  /^of\s+enterprise$/i,
  /^of\s+udyam$/i,
  /^classification\s+code\(s\)$/i,
  /^national\s+industry$/i,
  /^nic$/i,
  /^sno\.?$/i,
  /^s\.?\s*no\.?$/i,
  /^classification\s+year$/i,
  /^classification\s+date$/i,
  /^enterprise\s+type$/i,
  /^activity$/i,
  /^name\s+of\s+unit\(s\)$/i,
  /^name\s+of$/i,
  /^premises\/?$/i,
  /^building$/i,
  /^flat\/?\s*door\/?\s*block$/i,
  /^no\.?$/i,
  /^registration$/i,
  /^centre:?$/i,
  /^centre$/i,
  /^2\.\s*msme-?dfo:?$/i,
];

const FIELD_HEADER_TOKENS = [
  "udyam\\s+registration\\s+number",
  "udyam\\s+registration",
  "udyam\\s+no\\.?",
  "udyam\\s+number",
  "name\\s+of\\s+(?:the\\s+)?enterprise",
  "enterprise\\s+name",
  "legal\\s+name\\s+of\\s+(?:the\\s+)?business",
  "legal\\s+name",
  "trade\\s+name",
  "business\\s+name",
  "name\\s+of\\s+(?:the\\s+)?unit(?:\\(s\\)|s)?",
  "name\\s+of\\s+(?:proprietor|proprietary\\s+concern|owner|entrepreneur|applicant|promoter|partner(?:s)?|karta|director)",
  "proprietor(?:'s)?\\s+name",
  "owner(?:'s)?\\s+name",
  "applicant(?:'s)?\\s+name",
  "off?icial\\s+address(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
  "principal\\s+place\\s+of\\s+business",
  "address\\s+of\\s+(?:the\\s+)?enterprise",
  "business\\s+address",
  "registered\\s+office\\s+address",
  "office\\s+address",
  "flat\\s*/?\\s*door\\s*/?\\s*block(?:\\s*no\\.?)?",
  "flat\\s*/?\\s*block(?:\\s*no\\.?)?",
  "house\\s*no\\.?",
  "door\\s*no\\.?",
  "building\\s*no\\.?",
  "name\\s+of\\s+premises(?:\\s*/?\\s*building)?",
  "premises(?:\\s*/?\\s*building)?",
  "road\\s*/?\\s*street\\s*/?\\s*lane",
  "street(?:\\s+address)?",
  "address\\s*line\\s*[12]",
  "village\\s*/?\\s*town",
  "locality",
  "city(?:\\s*/\\s*district)?",
  "district(?!\\s+industries)",
  "\\bblock\\b",
  "state(?:\\s*/\\s*province)?",
  "pin\\s*code",
  "postal\\s*code",
  "\\bpin\\b",
  "mobile(?:\\s*(?:no\\.?|number))?",
  "mob\\.?\\s*(?:no\\.?|number)?",
  "phone(?:\\s*(?:no\\.?|number))?",
  "contact\\s*(?:no\\.?|number)?",
  "telephone",
  "e-?mail(?:\\s*(?:id|address))?",
  "website(?:\\s+url)?",
  "official\\s+website",
  "type\\s+of\\s+enterprise",
  "enterprise\\s+type",
  "enterprise\\s+classification",
  "constitution(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
  "type\\s+of\\s+organi[sz]ation",
  "ownership\\s+type",
  "social\\s+category",
  "date\\s+of\\s+incorporation",
  "date\\s+of\\s+commencement",
  "date\\s+of\\s+udyam\\s+registration",
  "udyam\\s+registration\\s+date",
  "date\\s+of\\s+registration",
  "major\\s+activity",
  "main\\s+activity",
  "business\\s+activity",
  "nature\\s+of\\s+business",
  "national\\s+industry",
  "nic\\s*2\\s*digit",
  "nic\\s*4\\s*digit",
  "nic\\s*5\\s*digit",
  "gstin",
  "\\bdic\\b",
  "district\\s+industries\\s+centre",
  "msme-?\\s*d[i|f][o|]?\\b",
  "investing\\s+agency",
  "date\\s+of\\s+certification",
  "date\\s+of\\s+printing",
  "date\\s+of\\s+issue",
  "date\\s+of\\s+liability",
  "gender",
  "number\\s+of\\s+persons?\\s+employed",
  "enterprises?\\s+type",
  "s\\.?\\s*no\\.?",
  "sno\\.?",
];

const UDYAM_NUMBER_RE = /\bUDYAM\s*[-/]\s*([A-Z]{2})\s*[-/]\s*(\d{2})\s*[-/]\s*(\d{7})\b/i;
const GSTIN_RE = /\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/;

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const pdfjs = await import("../vendor/pdf.min.mjs");
      // Resolve the worker relative to THIS module file (works whether the
      // extension is loaded from chrome_extension/ or from the repo root).
      if (typeof import.meta !== "undefined" && import.meta.url) {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
      } else if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) {
        pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.mjs");
      }
      return pdfjs;
    })();
  }
  return pdfjsLibPromise;
}

export function arrayBufferToBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function computeSha256(arrayBuffer) {
  const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function stripDevanagari(text) {
  const str = String(text || "");
  if (!/[\u0900-\u097F।॥]/.test(str)) {
    return str.replace(/\s{2,}/g, " ").replace(/^[ \t:|\-]+|[ \t:|\-]+$/g, "");
  }
  let cleaned = str.replace(DEVANAGARI_RE, " ");
  cleaned = cleaned.replace(/(?:^|\s)\/\s*(?=\/|\s|$|:)/g, " ");
  return cleaned.replace(/\s{2,}/g, " ").replace(/^[ \t:|\-]+|[ \t:|\-]+$/g, "");
}

function cleanLine(line) {
  return String(line || "").replace(/\u00A0|\u200B|\uFEFF/g, " ").replace(/[ \t]+/g, " ").trim();
}

function isBoilerplate(text) {
  const low = stripDevanagari(text).replace(/^[ :.\-\[\]]+|[ :.\-\[\]]+$/g, "").toLowerCase();
  if (!low) return true;
  return BOILERPLATE_PATTERNS.some((re) => re.test(low));
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function looksLikeFieldHeader(line) {
  const eng = stripDevanagari(line.replace(BULLET_PREFIX_RE, "")).toLowerCase();
  if (!eng) return false;
  return FIELD_HEADER_TOKENS.some((tok) => new RegExp(`^(?:${tok})\\s*(?:[:\\-*(]|$)`, "i").test(eng));
}

function cleanExtractedValue(val) {
  return stripDevanagari(String(val || "").replace(/[\r\n]+/g, " "))
    .replace(/^[ \t:|\-•●*]+|[ \t:|\-•●*]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function normalizeUdyamNumber(raw) {
  const m = String(raw || "").match(UDYAM_NUMBER_RE);
  if (!m) return "";
  return `UDYAM-${m[1].toUpperCase()}-${m[2]}-${m[3]}`;
}

/**
 * Extract a value by label, cleanly handling:
 *  - Inline "Label: Value"
 *  - Wide-space "Label   Value" / "Label | Value"
 *  - Split multi-line headers like:
 *      "Flat/Door/Block"
 *      "No."
 *      "MISHRPUR"
 *      "CHAURAHA"
 *  - Bilingual Hindi + English on same or adjacent lines
 */
function extractLabeledValue(lines, labelPatterns, opts = {}) {
  const allowMultiline = Boolean(opts.allowMultiline);
  const maxLines = opts.maxLines || 3;
  const combined = labelPatterns.map((p) => `(?:${p})`).join("|");
  const inlineRe = new RegExp(`^\\s*(?:\\d{1,2}\\s*[.)\\-:]\\s*)?(?:${combined})\\s*[:\\-–—]\\s*(.+)$`, "i");
  const standaloneRe = new RegExp(`^\\s*(?:\\d{1,2}\\s*[.)\\-:]\\s*)?(?:${combined})\\s*[:\\-–—*]?\\s*$`, "i");

  for (let i = 0; i < lines.length; i++) {
    const engLine = stripDevanagari(lines[i]);
    if (!engLine) continue;

    const m = engLine.match(inlineRe);
    if (m) {
      const val = cleanExtractedValue(m[1]);
      if (val && !isBoilerplate(val) && !new RegExp(`^(?:${combined})$`, "i").test(val)) {
        return val;
      }
    }

    if (standaloneRe.test(engLine)) {
      const collected = [];
      for (let j = i + 1; j < Math.min(lines.length, i + 1 + maxLines + 2); j++) {
        const nextEng = stripDevanagari(lines[j]);
        if (!nextEng) {
          if (collected.length) break;
          continue;
        }
        // Skip split label continuation lines like "No." right after "Flat/Door/Block", or "Building" right after "Name of Premises/"
        if (!collected.length && /^(?:no\.?|building|name|\(s\)|centre:?)$/i.test(nextEng)) {
          continue;
        }
        if (isBoilerplate(nextEng)) continue;
        if (looksLikeFieldHeader(nextEng)) break;
        const cleaned = cleanExtractedValue(nextEng);
        if (!cleaned) continue;
        if (/^\[For\s+availing/i.test(cleaned)) break;
        collected.push(cleaned);
        if (!allowMultiline) break;
        if (collected.length >= maxLines) break;
        if (/\b[1-9]\d{5}\b/.test(cleaned)) break;
      }
      if (collected.length) {
        return allowMultiline ? collected.join(" ") : collected[0];
      }
    }

    if (!new RegExp(`^(?:${combined})\\s*$`, "i").test(engLine)) {
      const mWs = engLine.match(new RegExp(`^\\s*(?:\\d{1,2}\\s*[.)\\-:]\\s*)?(?:${combined})\\s+(.+)$`, "i"));
      if (mWs) {
        let rawCand = mWs[1];
        if (!opts.allowMultiline && !/e-?mail/i.test(combined) && !/district/i.test(combined)) {
          rawCand = rawCand.split(/\s+(?:E-?mail\s*:|Block\b|District\b|City\b|State\b|Pin\b)/i)[0];
        }
        const cand = cleanExtractedValue(rawCand);
        if (
          cand &&
          !isBoilerplate(cand) &&
          !/^\[For\s+availing/i.test(cand) &&
          !/^(?:of\s+enterprise|of\s+the\s+enterprise|no\.?|\*)$/i.test(cand) &&
          !looksLikeFieldHeader(cand)
        ) {
          if (allowMultiline) {
            const parts = [cand];
            for (let j = i + 1; j < Math.min(lines.length, i + maxLines); j++) {
              const nxt = stripDevanagari(lines[j]);
              if (!nxt || isBoilerplate(nxt) || looksLikeFieldHeader(nxt)) break;
              parts.push(cleanExtractedValue(nxt));
            }
            return parts.join(" ");
          }
          return cand;
        }
      }
    }
  }
  return "";
}

/**
 * Hindi-label fallback extractor for bilingual / Hindi-first Udyam certificates.
 */
function extractHindiLabeled(lines, hindiLabelRe) {
  for (let i = 0; i < lines.length; i++) {
    const ln = cleanLine(lines[i]);
    if (!ln) continue;
    if (hindiLabelRe.test(ln)) {
      // First try English remainder on same line
      const sameLine = stripDevanagari(ln.replace(hindiLabelRe, ""));
      if (sameLine && sameLine.length >= 3 && !isBoilerplate(sameLine) && !looksLikeFieldHeader(sameLine)) {
        return cleanExtractedValue(sameLine);
      }
      // Otherwise check next 1-2 lines for clean English/value text
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
        const cand = stripDevanagari(lines[j]);
        if (cand && cand.length >= 3 && !isBoilerplate(cand) && !looksLikeFieldHeader(cand)) {
          return cleanExtractedValue(cand);
        }
      }
    }
  }
  return "";
}

function parseAddressFields(lines) {
  const structured = {
    flat_block: extractLabeledValue(lines, [
      "flat\\s*/?\\s*door\\s*/?\\s*block\\s*no\\.?",
      "flat\\s*/?\\s*door\\s*/?\\s*block",
      "flat\\s*/?\\s*block\\s*no\\.?",
      "flat\\s*/?\\s*block",
      "house\\s*no\\.?",
      "door\\s*no\\.?",
      "building\\s*no\\.?",
    ], { allowMultiline: true, maxLines: 3 }),
    premises: extractLabeledValue(lines, [
      "name\\s+of\\s+premises(?:\\s*/?\\s*building)?",
      "premises\\s*/?\\s*building",
      "building\\s*name",
    ], { allowMultiline: true, maxLines: 2 }),
    village_town: extractLabeledValue(lines, ["village\\s*/?\\s*town", "locality", "area"], { allowMultiline: true, maxLines: 2 }),
    block_name: extractLabeledValue(lines, ["\\bblock\\b"], { allowMultiline: true, maxLines: 2 }),
    road_street: extractLabeledValue(lines, [
      "road\\s*/?\\s*street\\s*/?\\s*lane",
      "street(?:\\s+address)?",
      "address\\s*line\\s*1",
      "address\\s*line\\s*2",
    ], { allowMultiline: true, maxLines: 3 }),
    city: extractLabeledValue(lines, ["city\\s*/\\s*district", "city(?:\\s+name)?"], { allowMultiline: false, maxLines: 1 }),
    district: extractLabeledValue(lines, ["district(?!\\s+industries)(?:\\s+name)?"], { allowMultiline: false, maxLines: 1 }),
    state: extractLabeledValue(lines, ["state(?:\\s+name)?", "state\\s*/\\s*province\\s*/\\s*region"], { allowMultiline: true, maxLines: 2 }),
    pin_code: extractLabeledValue(lines, ["pin\\s*code", "postal\\s*code", "\\bpin\\b"], { allowMultiline: false, maxLines: 1 }),
  };

  // Clean numeric PIN code (also handle mid-row ', Pin 226026' and 'LUCKNOW , Pin 226026')
  if (structured.pin_code) {
    const pm = structured.pin_code.match(/\b([1-9]\d{5})\b/);
    structured.pin_code = pm ? pm[1] : "";
  }
  if (!structured.pin_code) {
    for (const ln of lines) {
      const pm = stripDevanagari(ln).match(/\bPin\s*[:\-]?\s*([1-9]\d{5})\b/i);
      if (pm) {
        structured.pin_code = pm[1];
        break;
      }
    }
  }
  if (!structured.pin_code) {
    // Fallback: find a 6-digit PIN inside address section (NOT dates like 2021/2026 and NOT mobile 9305314868)
    const addrStart = lines.findIndex((l) => /address\s+of\s+(?:the\s+)?enterprise|principal\s+place\s+of\s+business|registered\s+office/i.test(stripDevanagari(l)));
    if (addrStart >= 0) {
      const slice = lines.slice(addrStart, addrStart + 28).map(stripDevanagari).join("\n");
      const mPin = slice.match(/\b([1-9]\d{5})\b/);
      if (mPin) structured.pin_code = mPin[1];
    }
  }
  if (!structured.district) {
    for (const ln of lines) {
      const md = stripDevanagari(ln).match(/\bDistrict(?!\s+industries)\s*[:\-]?\s+([A-Za-z][A-Za-z\s]{1,35}?)(?=\s*,?\s*Pin\b|$)/i);
      if (md) {
        const cand = cleanExtractedValue(md[1]);
        if (cand) {
          structured.district = cand;
          break;
        }
      }
    }
  }
  if (!structured.pin_code && structured.district) {
    const pm = structured.district.match(/\b([1-9]\d{5})\b/);
    if (pm) structured.pin_code = pm[1];
  }
  if (structured.district) {
    structured.district = cleanExtractedValue(structured.district.replace(/,?\s*\bPin\b.*$/i, ""));
  }

  // Clean state if District leaked onto same line OR split across lines ("State\nUTTAR\nPRADESH")
  if (structured.state !== undefined) {
    let stRaw = (structured.state || "").split(/\bDistrict\b|\bPin\b/i)[0].trim();
    const joinedLines = lines.map(stripDevanagari).join("\n");
    const fullStateMatch = joinedLines.match(
      /\bState[\s:\t|-]+(UTTAR\s+PRADESH|MADHYA\s+PRADESH|ANDHRA\s+PRADESH|ARUNACHAL\s+PRADESH|HIMACHAL\s+PRADESH|JAMMU\s+AND\s+KASHMIR)\b/i
    );
    if (fullStateMatch) {
      stRaw = fullStateMatch[1];
    } else {
      const stIdx = lines.findIndex((l) => /^\s*State\b/i.test(stripDevanagari(l)));
      if (stIdx >= 0) {
        const prevTok = stIdx > 0 ? cleanExtractedValue(stripDevanagari(lines[stIdx - 1])) : "";
        const nextTok = stIdx + 1 < lines.length ? cleanExtractedValue(stripDevanagari(lines[stIdx + 1]).split(/\bDistrict\b|\bPin\b/i)[0]) : "";
        if (!stRaw && /^(UTTAR|MADHYA|ANDHRA|ARUNACHAL|HIMACHAL|JAMMU|DADRA|DAMAN)$/i.test(prevTok) && nextTok && !looksLikeFieldHeader(nextTok)) {
          stRaw = nextTok.toUpperCase().startsWith(prevTok.toUpperCase()) ? nextTok : `${prevTok} ${nextTok}`;
        } else if (/^(UTTAR|MADHYA|ANDHRA|ARUNACHAL|HIMACHAL|JAMMU|DADRA|DAMAN)\b/i.test(stRaw) && !/PRADESH|BHARAT|KASHMIR/i.test(stRaw) && nextTok && !looksLikeFieldHeader(nextTok)) {
          stRaw = nextTok.toUpperCase().startsWith(stRaw.toUpperCase()) ? nextTok : `${stRaw} ${nextTok}`;
        }
      }
    }
    structured.state = cleanExtractedValue(stRaw);
  }

  let explicitCity = structured.city;
  if (!explicitCity) {
    for (const ln of lines) {
      const mc = stripDevanagari(ln).match(/\bCity\s*[:\-]?\s+([A-Za-z][A-Za-z\s]{1,35}?)(?=\s+(?:District|State|Pin|Mobile|Block)\b|$)/i);
      if (mc) {
        const cand = cleanExtractedValue(mc[1]);
        if (cand && !/^(of|and)$/i.test(cand)) {
          explicitCity = cand;
          break;
        }
      }
    }
  }
  let city = explicitCity || structured.district || "";
  if (city) {
    city = cleanExtractedValue(city.split(/\bDistrict\b|\bState\b|\bPin\b/i)[0]);
  }

  const hasStructured = Boolean(
    structured.flat_block ||
    structured.premises ||
    structured.village_town ||
    structured.road_street ||
    city
  );

  let fullAddress = "";
  if (!hasStructured) {
    fullAddress = extractLabeledValue(
      lines,
      [
        "off?icial\\s+address\\s+of\\s+(?:the\\s+)?enterprise",
        "principal\\s+place\\s+of\\s+business",
        "address\\s+of\\s+(?:the\\s+)?enterprise",
        "registered\\s+office\\s+address",
        "off?icial\\s+address",
        "business\\s+address",
        "enterprise\\s+address",
        "address",
      ],
      { allowMultiline: true, maxLines: 5 }
    );
  }

  let pin = structured.pin_code;
  if (!pin && fullAddress) {
    const pm = fullAddress.match(/\b([1-9]\d{5})\b/);
    if (pm) pin = pm[1];
  }

  let state = "";
  if (structured.state) {
    const normSt = normalizeStateLookup(structured.state);
    state = (normSt || (structured.state.toLowerCase() !== "india" ? cleanExtractedValue(structured.state) : "")).toUpperCase();
  }
  if (!state && fullAddress) {
    const found = extractExplicitStateFromText(fullAddress);
    if (found && found.toLowerCase() !== "india") {
      state = (normalizeStateLookup(found) || found).toUpperCase();
    }
  }
  if (!state) {
    // Check lines near address section for any explicit Indian state (never India itself!)
    const addrStart = lines.findIndex((l) => /address\s+of\s+(?:the\s+)?enterprise|principal\s+place\s+of\s+business|registered\s+office/i.test(stripDevanagari(l)));
    if (addrStart >= 0) {
      const addrSlice = lines.slice(addrStart, addrStart + 26).map(stripDevanagari).join("\n");
      const found = extractExplicitStateFromText(addrSlice);
      if (found && found.toLowerCase() !== "india") {
        state = (normalizeStateLookup(found) || found).toUpperCase();
      }
    }
  }

  if (!city && fullAddress) {
    let addrNoPin = fullAddress;
    if (pin) addrNoPin = addrNoPin.replace(new RegExp(`[\\-–—,:\\s]*\\b${escapeRegex(pin)}\\b`), "").replace(/^[ ,\-]+|[ ,\-]+$/g, "");
    if (state) {
      const stateRe = new RegExp(`,?\\s*${escapeRegex(state)}\\s*$`, "i");
      const mState = addrNoPin.match(stateRe);
      if (mState) {
        const beforeState = addrNoPin.slice(0, mState.index).replace(/^[ ,\-]+|[ ,\-]+$/g, "");
        if (beforeState.includes(",")) {
          const parts = beforeState.split(",").map((p) => p.trim()).filter(Boolean);
          if (parts.length && parts[parts.length - 1].length <= 40) {
            city = parts[parts.length - 1];
          }
        }
      }
    }
  }

  const streetParts = [
    structured.flat_block,
    structured.premises,
    structured.village_town,
    structured.block_name,
    structured.road_street,
  ]
    .map((p) => cleanExtractedValue(p))
    .filter((p) => p && !/^(nil|na|n\/a|no\.?)$/i.test(p))
    // Dedupe whole components (e.g. Flat=ARA, Village=PIRO, Block=ARA, Road=ARA
    // -> "ARA, PIRO") instead of only consecutive repeats; values stay exact.
    .filter((p, idx, arr) => arr.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === idx);

  let addressLine = streetParts.join(", ");
  if (!addressLine && fullAddress) {
    let rem = fullAddress;
    if (pin) rem = rem.replace(new RegExp(`[\\-–—,:\\s]*\\b${escapeRegex(pin)}\\b`), "").replace(/^[ ,\-]+|[ ,\-]+$/g, "");
    if (state) rem = rem.replace(new RegExp(`,?\\s*${escapeRegex(state)}\\s*$`, "i"), "").replace(/^[ ,\-]+|[ ,\-]+$/g, "");
    if (city && rem.toLowerCase().endsWith(city.toLowerCase())) {
      rem = rem.slice(0, rem.length - city.length).replace(/^[ ,\-]+|[ ,\-]+$/g, "");
    }
    if (rem && rem.toLowerCase() !== city.toLowerCase() && rem.toLowerCase() !== state.toLowerCase()) {
      addressLine = rem;
    }
  }

  let businessAddress = fullAddress;
  if (!businessAddress) {
    const assembled = [addressLine, city, state].filter(Boolean).join(", ");
    businessAddress = assembled && pin ? `${assembled} - ${pin}` : assembled;
  }

  return {
    business_address: businessAddress,
    address_line: addressLine,
    city_district: city,
    state,
    pin_code: pin,
  };
}

/**
 * Parse full NIC 5-digit activity without truncating multi-line descriptions!
 */
function extractNic5AndActivity(lines, flat) {
  let nic5Final = "";
  let majorFromTable = "";

  for (let idx = 0; idx < lines.length; idx++) {
    const s = stripDevanagari(lines[idx]);
    const m5 = s.match(/\b(\d{5})\s*-\s*(.+)$/);
    if (m5) {
      const code5 = m5[1];
      const buf = [`${code5} - ${cleanExtractedValue(m5[2])}`];
      for (let j = idx + 1; j < Math.min(lines.length, idx + 6); j++) {
        const nxt = stripDevanagari(lines[j]);
        if (!nxt || looksLikeFieldHeader(nxt) || isBoilerplate(nxt) || /\b\d{4,5}\s*-/.test(nxt)) break;
        const mTr = nxt.match(/\b(Trading|Manufacturing|Services)\s*$/i);
        if (mTr) {
          const before = nxt.slice(0, mTr.index).trim();
          if (before) buf.push(cleanExtractedValue(before));
          if (!majorFromTable) majorFromTable = mTr[1];
          break;
        }
        if (/^(Trading|Manufacturing|Services)$/i.test(nxt)) {
          if (!majorFromTable) majorFromTable = nxt;
          break;
        }
        if (/^except\s+of\s+motor/i.test(nxt)) break;
        buf.push(cleanExtractedValue(nxt));
      }
      nic5Final = cleanExtractedValue(buf.join(" "));
      break;
    }
  }

  if (!majorFromTable) {
    const mFlat = flat.match(/\b\d{5}\s*-\s*[^|]+?\s+(Trading|Manufacturing|Services)\b/i);
    if (mFlat) majorFromTable = mFlat[1];
  }

  return { nic5Final, majorFromTable };
}

/**
 * Column-aware reader for the official Udyam certificate table layout.
 * Uses PDF.js glyph x/y positions so multi-line cells (e.g. Flat/Door/Block
 * "MISHRPUR CHAURAHA", wrapped NIC 5-digit "47990 - Other retail sale not in
 * stores, stalls or markets") are reassembled exactly as printed.
 * Returns only fields it could read with confidence; {} when layout not found.
 */
export function parseUdyamLayout(pagesItems) {
  const out = {};
  const pages = Array.isArray(pagesItems) ? pagesItems : [];
  if (!pages.length) return out;
  const items = (pages[0] || []).map((it) => ({ x: it.x, y: it.y, s: String(it.s || "").trim() })).filter((it) => it.s);

  const findOne = (re) => items.find((it) => re.test(it.s));
  const flatAnchor = findOne(/^Flat\/Door\/Block$/i);
  if (!flatAnchor) return out;
  const L = flatAnchor.x; // left label column
  const colLeftVal = [L + 70, L + 135];
  const colRightLabel = [L + 130, L + 190];
  const colRightVal = [L + 185, L + 300];
  const inX = (x, [a, b]) => x >= a && x < b;

  // Read a value cell for one label anchor: value items in column whose y is inside
  // the band between this label and its neighbours (midpoints), sorted top->bottom.
  const readBands = (anchors, valCol, yMin, yMax) => {
    const sorted = anchors.slice().sort((a, b) => b.y - a.y);
    const res = {};
    sorted.forEach((a, i) => {
      const above = i > 0 ? (sorted[i - 1].y + a.y) / 2 : a.y + 9;
      const below = i < sorted.length - 1 ? (a.y + sorted[i + 1].y) / 2 : yMin - 1;
      const vals = items
        .filter((it) => inX(it.x, valCol) && it.y <= Math.min(above, yMax) && it.y > below && it.y >= yMin)
        .sort((p, q) => q.y - p.y || p.x - q.x)
        .map((it) => it.s);
      res[a.key] = vals.join(" ").replace(/\s{2,}/g, " ").trim();
    });
    return res;
  };

  const leftLabelRe = [
    [/^Flat\/Door\/Block/i, "flat"],
    [/^Village\/Town/i, "village"],
    [/^Road\/Street\/Lane/i, "road"],
    [/^State$/i, "state"],
    [/^Mobile$/i, "mobile"],
  ];
  const rightLabelRe = [
    [/^Name\s+of$/i, "premises"],
    [/^Block$/i, "block"],
    [/^City$/i, "city"],
    [/^District$/i, "district"],
    [/^Email:?$/i, "email"],
  ];
  const yTop = flatAnchor.y + 12;
  const yBottom = 150;
  const leftAnchors = [];
  for (const [re, key] of leftLabelRe) {
    const it = items.find((x) => inX(x.x, [L - 3, L + 30]) && re.test(x.s) && x.y <= yTop && x.y >= yBottom);
    if (it) leftAnchors.push({ key, y: it.y });
  }
  const rightAnchors = [];
  const rightX = items.find((x) => /^Name\s+of$/i.test(x.s) && inX(x.x, colRightLabel) && x.y <= yTop && x.y >= yBottom);
  if (rightX) rightAnchors.push({ key: "premises", y: rightX.y });
  for (const [re, key] of rightLabelRe.slice(1)) {
    const it = items.find((x) => inX(x.x, colRightLabel) && re.test(x.s) && x.y <= yTop && x.y >= yBottom);
    if (it) rightAnchors.push({ key, y: it.y });
  }
  // Need the Flat anchor too (its band starts at the top of the address block)
  leftAnchors.push({ key: "flat", y: flatAnchor.y });

  const lv = readBands(leftAnchors, colLeftVal, yBottom, yTop + 2);
  const rv = readBands(rightAnchors, colRightVal, yBottom, yTop + 2);
  const val = { ...lv, ...rv };

  const cleanCell = (s) => String(s || "").replace(/\s*,\s*$/, "").trim();
  const flat = cleanCell(val.flat);
  const premises = cleanCell(val.premises);
  const village = cleanCell(val.village);
  const block = cleanCell(val.block);
  const road = cleanCell(val.road);
  const parts = [flat, premises, village, block, road]
    .filter((p) => p && !/^(nil|na|n\/a)$/i.test(p))
    .filter((p, idx, arr) => arr.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === idx);
  if (parts.length) out.address_line = parts.join(", ");

  const districtCell = cleanCell(val.district);
  const pinM = districtCell.match(/\b([1-9]\d{5})\b/) || (val.city || "").match(/\b([1-9]\d{5})\b/);
  if (pinM) out.pin_code = pinM[1];
  const cityVal = cleanCell(val.city).replace(/,?\s*Pin\b.*$/i, "").trim();
  const distVal = districtCell.replace(/,?\s*Pin\b.*$/i, "").replace(/\s*\d{6}$/, "").trim();
  if (cityVal) out.city_district = cityVal;
  else if (distVal) out.city_district = distVal;
  if (val.state) out.state = val.state.trim().toUpperCase();
  if (val.mobile) {
    const mm = val.mobile.replace(/\s+/g, "").match(/([6-9]\d{9})/);
    if (mm) out.mobile_number = mm[1];
  }
  if (val.email) {
    const me = val.email.match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
    if (me) out.official_email = me[0];
  }

  const addrParts = [out.address_line, out.city_district, out.state].filter(Boolean);
  if (addrParts.length) {
    out.business_address = out.pin_code
      ? `${addrParts.join(", ")} - ${out.pin_code}`
      : addrParts.join(", ");
  }

  // NIC 5 Digit column (wrapped multi-line description) and Activity column
  const nicHdr = items.find((it) => /^NIC\s*5\s*Digit$/i.test(it.s));
  const actHdr = items.find((it) => /^Activity$/i.test(it.s) && nicHdr && it.y > nicHdr.y - 2 && it.y < nicHdr.y + 2);
  if (nicHdr) {
    const yLo = nicHdr.y - 50;
    const yHi = nicHdr.y - 1;
    const nicCol = [nicHdr.x - 30, nicHdr.x + 60];
    const nicVals = items
      .filter((it) => inX(it.x, nicCol) && it.y <= yHi && it.y >= yLo && /\S/.test(it.s))
      .sort((p, q) => q.y - p.y || p.x - q.x)
      .map((it) => it.s);
    const nic = nicVals.join(" ").replace(/\s{2,}/g, " ").trim();
    if (/^\d{5}\s*-/.test(nic)) out.nic_5_digit = nic;
    if (actHdr) {
      const actVals = items
        .filter((it) => it.x >= actHdr.x - 6 && it.y <= yHi && it.y >= yLo && /\S/.test(it.s))
        .sort((p, q) => q.y - p.y || p.x - q.x)
        .map((it) => it.s);
      const act = actVals.join(" ").replace(/\s{2,}/g, " ").trim();
      const mAct = act.match(/^(Trading|Manufacturing|Services)\b/i);
      if (mAct) out.major_activity = mAct[1];
    }
  }
  const nic2Hdr = items.find((it) => /^NIC\s*2\s*Digit$/i.test(it.s));
  if (nic2Hdr && nicHdr) {
    const nic2Vals = items
      .filter((it) => inX(it.x, [nic2Hdr.x - 40, nic2Hdr.x + 70]) && it.y <= nicHdr.y - 1 && it.y >= nicHdr.y - 50 && /\S/.test(it.s))
      .sort((p, q) => q.y - p.y || p.x - q.x)
      .map((it) => it.s);
    const n2 = nic2Vals.join(" ").replace(/\s{2,}/g, " ").trim();
    if (/^\d{2}\s*-/.test(n2)) out.nic_2_digit = n2;
  }
  if (out.nic_5_digit || out.major_activity) {
    out.business_activity = [out.major_activity, out.nic_5_digit].filter(Boolean).join(" — ");
  }
  return out;
}

export function extractUdyamFromText(rawText, visualRowsText = "") {
  const parsePass = (text) => {
    const lines = String(text || "").split(/\r?\n/).map(cleanLine).filter(Boolean);
    const flat = String(text || "").replace(/\s*\|\s*/g, " ").replace(/\s+/g, " ");
    const notes = [];

    // 1. Registration Number (Udyam or GSTIN fallback)
    let udyamNumber = "";
    const mNum = String(text || "").match(UDYAM_NUMBER_RE);
    if (mNum) {
      udyamNumber = `UDYAM-${mNum[1].toUpperCase()}-${mNum[2]}-${mNum[3]}`;
    } else {
      const labeledNum =
        extractLabeledValue(lines, ["udyam\\s+registration\\s+number", "udyam\\s+registration\\s+no\\.?", "udyam\\s+no\\.?", "udyam\\s+number"]) ||
        extractHindiLabeled(lines, /उद्यम\s*पंजीकरण\s*(?:संख्या|नं\.?)/);
      if (labeledNum) {
        udyamNumber = normalizeUdyamNumber(labeledNum) || cleanExtractedValue(labeledNum);
      }
    }
    if (!udyamNumber) {
      const mGst = String(text || "").match(GSTIN_RE);
      if (mGst) udyamNumber = mGst[1].toUpperCase();
    }

    // 2. Business Name (Udyam + Hindi + GST / Trade License / Shop Act fallbacks)
    let businessName = extractLabeledValue(lines, [
      "name\\s+of\\s+(?:the\\s+)?enterprise",
      "enterprise\\s+name",
      "name\\s+of\\s+(?:the\\s+)?business",
      "legal\\s+name\\s+of\\s+(?:the\\s+)?enterprise",
      "legal\\s+business\\s+name",
      "business\\s+name",
      "legal\\s+name(?!\\s+of\\s+proprietor)",
      "trade\\s+name",
    ]);
    if (!businessName) {
      businessName = extractHindiLabeled(lines, /(?:उद्यम|इकाई|व्यवसाय|फर्म)\s*का\s*नाम/);
    }

    // 3. Proprietor / Owner Name (strictly if explicitly printed!)
    let proprietorName = extractLabeledValue(lines, [
      "name\\s+of\\s+proprietor(?:\\s*/?\\s*promoter)?",
      "name\\s+of\\s+(?:the\\s+)?proprietary\\s+concern",
      "proprietor(?:'s)?\\s+name",
      "owner(?:'s)?\\s+name",
      "name\\s+of\\s+(?:the\\s+)?owner",
      "name\\s+of\\s+(?:the\\s+)?entrepreneur",
      "name\\s+of\\s+(?:the\\s+)?applicant",
      "name\\s+of\\s+(?:the\\s+)?promoter",
      "name\\s+of\\s+(?:the\\s+)?karta",
      "name\\s+of\\s+(?:the\\s+)?director",
    ]);
    if (!proprietorName) {
      proprietorName = extractHindiLabeled(lines, /(?:प्रोपराइटर|स्वामी|आवेदक|उद्यमी)\s*का\s*नाम/);
    }

    // 4. Address (Structured Udyam + Unstructured / GST fallback)
    const addr = parseAddressFields(lines);

    // 5. Mobile Number (strictly if printed & labeled, OR GST contact mobile)
    let mobileNumber = "";
    const rawMobile = extractLabeledValue(lines, [
      "mobile\\s*(?:no\\.?|number)?",
      "mob\\.?\\s*(?:no\\.?|number)?",
      "phone\\s*(?:no\\.?|number)?",
      "contact\\s*(?:no\\.?|number)?(?:\\s+of\\s+enterprise)?",
      "telephone(?:\\s*(?:no\\.?|number))?",
    ]) || extractHindiLabeled(lines, /मोबाइल\s*(?:नंबर|नं\.?|संख्या)?/);
    if (rawMobile) {
      const m1 = rawMobile.replace(/[\s\-()]+/g, "").match(/(?:\+?91)?([6-9]\d{9})\b/);
      const m2 = rawMobile.match(/(?:\+?91[\-\s]+)?([6-9]\d{4}[\-\s]?\d{5})\b/);
      const mGen = rawMobile.match(/\+?\d[\d\-\s]{8,15}\d/);
      if (m1) mobileNumber = m1[1];
      else if (m2) mobileNumber = m2[1].replace(/[\-\s]+/g, "");
      else if (mGen) mobileNumber = mGen[0].trim();
    }

    // 6. Website (strictly ONLY genuine printed URL, never government portals)
    let website = "";
    const rawWeb = extractLabeledValue(lines, ["website(?:\\s+url)?", "official\\s+website", "web\\s*site"]);
    if (rawWeb) {
      const mw = rawWeb.match(/https?:\/\/[^\s,;]+|www\.[^\s,;]+/i);
      if (mw) {
        const u = mw[0].replace(/[.,;)]+$/, "");
        if (!/udyamregistration\.gov\.in|msme\.gov\.in|dic\.gov\.in|india\.gov\.in|gst\.gov\.in/i.test(u)) website = u;
      }
    }
    if (!website) {
      const allUrls = String(text || "").match(/https?:\/\/[^\s,;)]+/gi) || [];
      for (const rawU of allUrls) {
        const u = rawU.replace(/[.,;)]+$/, "");
        if (!/udyamregistration\.gov\.in|msme\.gov\.in|dic\.gov\.in|india\.gov\.in|gst\.gov\.in/i.test(u)) {
          website = u;
          break;
        }
      }
    }

    // 7. Official Email
    let officialEmail = "";
    const rawEmail =
      extractLabeledValue(lines, ["official\\s+e-?mail(?:\\s*(?:id|address))?", "e-?mail(?:\\s*(?:id|address))?"]) ||
      extractHindiLabeled(lines, /ईमेल\s*(?:आईडी|पता)?/);
    if (rawEmail) {
      const me = rawEmail.match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
      if (me) officialEmail = me[0];
    }
    if (!officialEmail) {
      for (const ln of lines) {
        if (/\bemail\b/i.test(ln)) {
          const me = ln.match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
          if (me) {
            officialEmail = me[0];
            break;
          }
        }
      }
    }

    // 8. Major Activity & Full NIC 5-Digit Activity (non-truncating!)
    let majorActivity = extractLabeledValue(lines, ["major\\s+activity(?:\\s+in\\s+udyam)?", "main\\s+activity"]) ||
      extractHindiLabeled(lines, /मुख्य\s*गतिविधि/);
    if (majorActivity) {
      majorActivity = cleanExtractedValue(majorActivity.replace(/\[For\s+availing.*$/i, ""));
      const mRev = majorActivity.match(/^([A-Za-z]{3,20})\s*(?:\|\s*)+major\s+activity\b/i);
      if (mRev) majorActivity = mRev[1].trim();
      majorActivity = cleanExtractedValue(majorActivity.replace(/\bmajor\s+activity\b.*$/i, ""));
      if (/^social\s+category/i.test(majorActivity) || looksLikeFieldHeader(majorActivity)) {
        majorActivity = "";
      }
    }
    if (!majorActivity) {
      for (let idx = 0; idx < lines.length; idx++) {
        const ln = stripDevanagari(lines[idx]);
        const mRev = ln.match(/^([A-Za-z]{3,20})\s*(?:\|\s*)+major\s+activity\b/i);
        if (mRev && !/^(social|major)$/i.test(mRev[1])) {
          majorActivity = mRev[1].trim();
          break;
        }
        if (/^major\s+activity$/i.test(ln) && idx > 0) {
          const prev = stripDevanagari(lines[idx - 1]);
          if (/^(TRADING|MANUFACTURING|SERVICES)$/i.test(prev)) {
            majorActivity = prev;
            break;
          }
        }
      }
    }

    const nic2 = extractLabeledValue(lines, ["nic\\s*2\\s*digit(?:\\s+activity)?"]);
    const explicitAct = extractLabeledValue(lines, ["business\\s+activity", "nature\\s+of\\s+business(?:\\s*/\\s*activity)?"]);
    const { nic5Final, majorFromTable } = extractNic5AndActivity(lines, flat);
    if (!majorActivity && majorFromTable) {
      majorActivity = majorFromTable;
    }

    let businessActivity = explicitAct;
    if (!businessActivity) {
      const actLead = majorActivity;
      const nicDetail = nic5Final || nic2;
      businessActivity = [actLead, nicDetail].filter(Boolean).join(" — ");
    }

    // 9. Enterprise Type & Constitution (handles Udyam + Hindi + Proprietary default hint)
    const rawEntType = extractLabeledValue(lines, ["type\\s+of\\s+enterprise", "enterprise\\s+classification", "enterprise\\s+type"]);
    let mEnt = rawEntType.match(/\b(MICRO|SMALL|MEDIUM)\b/i);
    if (!mEnt) mEnt = flat.match(/\b20\d{2}-\d{2}\s+(Micro|Small|Medium)\b/i);
    const enterpriseType = mEnt ? mEnt[1][0].toUpperCase() + mEnt[1].slice(1).toLowerCase() : "";

    let constitution = extractLabeledValue(lines, [
      "constitution(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
      "type\\s+of\\s+organisation",
      "type\\s+of\\s+organization",
      "ownership\\s+type",
    ]);
    if (!constitution && /proprietary|sole\s+proprietor|एकल\s*स्वामित्व/i.test(text)) {
      constitution = "Proprietary";
    }

    // 10. Dates (handles split multi-line headers like "DATE OF UDYAM\nREGISTRATION\n12/01/2026")
    const extractDate = (pats, flatPats) => {
      const v = extractLabeledValue(lines, pats);
      if (v) {
        const md = v.match(/\b(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})\b/);
        return md ? md[1] : "";
      }
      for (const fp of flatPats || []) {
        const mf = flat.match(new RegExp(`${fp}\\s*[:\\-–—]?\\s*(\\d{1,2}[\\/\\-.]\\d{1,2}[\\/\\-.]\\d{2,4})`, "i"));
        if (mf) return mf[1];
      }
      return "";
    };

    const dateOfIncorporation = extractDate(
      ["date\\s+of\\s+incorporation(?:\\s*/\\s*registration(?:\\s+of\\s+enterprise)?)?", "date\\s+of\\s+incorporation"],
      ["DATE\\s+OF\\s+INCORPORATION\\s*/\\s*REGISTRATION\\s+OF\\s+ENTERPRISE", "DATE\\s+OF\\s+INCORPORATION"]
    );
    const dateOfCommencement = extractDate(
      ["date\\s+of\\s+commencement\\s+of\\s+production\\s*/?\\s*business", "date\\s+of\\s+commencement(?:\\s+of\\s+business)?"],
      ["DATE\\s+OF\\s+COMMENCEMENT\\s+OF\\s+PRODUCTION\\s*/\\s*BUSINESS", "DATE\\s+OF\\s+COMMENCEMENT"]
    );
    let dateOfUdyamRegistration = extractDate(
      ["date\\s+of\\s+udyam\\s+registration", "udyam\\s+registration\\s+date", "date\\s+of\\s+registration(?!\\s+of\\s+enterprise)"],
      ["DATE\\s+OF\\s+UDYAM\\s+REGISTRATION", "DATE\\s+OF\\s+UDYAM\\s+\\|?\\s*REGISTRATION"]
    );
    if (!dateOfUdyamRegistration) {
      // Handle split 3-line block: DATE OF UDYAM \n REGISTRATION \n 12/01/2026
      const mUd = flat.match(/DATE\s+OF\s+UDYAM\s+(?:REGISTRATION\s+)?(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})\s*(?:REGISTRATION)?/i);
      if (mUd) dateOfUdyamRegistration = mUd[1];
    }

    // 11. DIC & MSME-DI
    let dicName = extractLabeledValue(lines, ["(?:\\d+\\.\\s*)?district\\s+industries\\s+centre(?:\\s*\\(dic\\))?", "(?:\\d+\\.\\s*)?dic(?:\\s+name)?"]);
    if (!dicName) {
      const mDic = flat.match(/(?:\d+\.\s*)?District\s+Industries\s+(?:Centre\s*:?\s*(?:\d+\.\s*)?)?([A-Z][A-Za-z\s]+\([^)]+\))(?:\s*Centre:?)?/i);
      if (mDic) dicName = cleanExtractedValue(mDic[1]);
    }
    const msmeDi = extractLabeledValue(lines, ["(?:\\d+\\.\\s*)?msme-?\\s*di(?:\\s*/\\s*investing\\s+agency)?", "(?:\\d+\\.\\s*)?msme-?\\s*dfo", "investing\\s+agency"]);

    return {
      extracted_fields: {
        business_name: businessName,
        udyam_registration_number: udyamNumber,
        proprietor_name: proprietorName,
        business_activity: businessActivity,
        business_address: addr.business_address,
        address_line: addr.address_line,
        city_district: addr.city_district,
        state: addr.state,
        pin_code: addr.pin_code,
        mobile_number: mobileNumber,
        website,
        official_email: officialEmail,
        enterprise_type: enterpriseType,
        constitution,
        date_of_incorporation: dateOfIncorporation,
        date_of_commencement: dateOfCommencement,
        date_of_udyam_registration: dateOfUdyamRegistration,
        major_activity: majorActivity,
        nic_2_digit: nic2,
        nic_5_digit: nic5Final,
        dic_name: dicName,
        msme_di: msmeDi,
      },
      notes,
    };
  };

  const primary = parsePass(rawText);
  const merged = { ...primary.extracted_fields };
  if (visualRowsText && visualRowsText.trim()) {
    const vis = parsePass(visualRowsText).extracted_fields;
    for (const [k, v] of Object.entries(vis)) {
      if (v && (!merged[k] || (k === "major_activity" && looksLikeFieldHeader(merged[k])))) {
        merged[k] = v;
      }
    }
  }

  // Infer Sole Proprietorship constitution hint ONLY if explicitly proprietary OR proprietor printed
  if (!merged.constitution && merged.proprietor_name) {
    merged.constitution = "Proprietary";
  }

  const notes = [];
  if (!merged.udyam_registration_number) notes.push("Registration Number was not detected automatically; please check raw PDF text or enter manually.");
  if (!merged.business_name) notes.push("Business name was not detected automatically; please enter exact certificate name manually.");
  if (!merged.proprietor_name) notes.push("Proprietor/Owner name is not printed on this certificate; enter manually if needed for your records (Meta verifies the enterprise name printed on the certificate).");
  if (!merged.mobile_number) notes.push("Mobile number was not printed or detected on this PDF; please add your genuine business phone number manually.");
  if (merged.official_email && /@gmal\.com\b/i.test(merged.official_email)) {
    notes.push(`Email printed on certificate is '${merged.official_email}' — verify whether '@gmal.com' is the exact domain on your certificate or a typo before entering in Meta.`);
  }
  if (!merged.website) notes.push("Business website is not printed on the Udyam certificate; add your genuine HTTPS business website manually if Meta asks for it (never fabricate a website).");
  if (!merged.state && merged.udyam_registration_number) {
    const hint = getUdyamStateHint(merged.udyam_registration_number);
    if (hint) notes.push(`State was not explicitly detected in the address text. Informational hint from registration prefix: ${hint} (verify against certificate before entering).`);
  }

  return {
    extracted_fields: merged,
    notes,
  };
}

/**
 * Extract fields directly from pasted certificate text (great fallback for scanned/image-only PDFs!).
 */
export function extractUdyamFromPastedText(pastedText, visualRowsText = "") {
  const cleaned = String(pastedText || "").trim();
  if (!cleaned) throw new Error("Please paste the certificate text first.");
  const parsed = extractUdyamFromText(cleaned, visualRowsText);
  return {
    metadata: {
      filename: "pasted_certificate_text",
      sha256: "",
      size_bytes: cleaned.length,
      page_count: 1,
      text_length: cleaned.length,
      is_scanned_or_image_only: false,
      readable: true,
      extraction_notes: parsed.notes,
      doc_format: /udyam/i.test(cleaned) ? "Udyam Registration Certificate" : /gstin|form\s+gst/i.test(cleaned) ? "GST Registration Certificate" : "Business Certificate Text",
      engine_used: "in-browser text parser",
    },
    extracted_fields: parsed.extracted_fields,
    raw_text: cleaned.slice(0, 20000),
  };
}

function buildPageTextAndVisualRows(content) {
  const items = (content.items || []).filter((it) => typeof it.str === "string" && it.str.trim() !== "");
  const positioned = items.map((it) => ({ x: it.transform ? it.transform[4] : 0, y: it.transform ? it.transform[5] : 0, s: it.str.trim() }));
  if (!items.length) return { lineText: "", visualText: "", positioned };

  const tightRows = new Map();
  const visualBands = [];

  for (const it of items) {
    const x = it.transform ? it.transform[4] : 0;
    const y = it.transform ? it.transform[5] : 0;
    const str = it.str.trim();
    const kTight = Math.round(y / 3) * 3;
    if (!tightRows.has(kTight)) tightRows.set(kTight, []);
    tightRows.get(kTight).push({ x, str });

    let placed = false;
    for (const band of visualBands) {
      if (Math.abs(y - band.y) <= 8) {
        band.items.push({ x, str, y });
        placed = true;
        break;
      }
    }
    if (!placed) {
      visualBands.push({ y, items: [{ x, str, y }] });
    }
  }

  const sortedYs = Array.from(tightRows.keys()).sort((a, b) => b - a);
  const lineText = sortedYs
    .map((y) =>
      tightRows
        .get(y)
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(" ")
        .replace(/\s{2,}/g, " ")
        .trim()
    )
    .filter(Boolean)
    .join("\n");

  visualBands.sort((a, b) => b.y - a.y);
  const visualText = visualBands
    .map((band) => {
      const sorted = band.items.sort((a, b) => a.x - b.x);
      let out = "";
      for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i];
        if (i === 0) {
          out = cur.str;
        } else {
          const prev = sorted[i - 1];
          const gap = cur.x - prev.x;
          const sep = gap > 28 ? " | " : " ";
          out += sep + cur.str;
        }
      }
      return out.replace(/\s{2,}/g, " ").trim();
    })
    .filter(Boolean)
    .join("\n");

  return { lineText, visualText, positioned };
}

async function tryLocalServerPdfFallback(file) {
  // Only attempt local Flask server /api/pdf/upload when running on http:// or https:// (Live Preview / Server Mode)
  if (typeof fetch !== "function" || typeof window === "undefined" || !window.location) return null;
  if (!/^https?:$/i.test(window.location.protocol || "")) return null;
  try {
    const fd = new FormData();
    fd.append("pdf", file, file.name);
    const resp = await fetch("/api/pdf/upload", { method: "POST", body: fd });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data || !data.extracted_fields) return null;
    return data;
  } catch (_err) {
    return null;
  }
}

function emptyExtractedFields() {
  return Object.fromEntries(
    [
      "business_name", "udyam_registration_number", "proprietor_name", "business_activity",
      "business_address", "address_line", "city_district", "state", "pin_code",
      "mobile_number", "website", "official_email", "enterprise_type", "constitution",
      "date_of_incorporation", "date_of_commencement", "date_of_udyam_registration",
      "major_activity", "nic_2_digit", "nic_5_digit", "dic_name", "msme_di",
    ].map((k) => [k, ""])
  );
}

export async function extractUdyamFromPdfFile(file) {
  if (!file) throw new Error("No file selected.");
  const name = file.name || "certificate.pdf";
  if (!/\.pdf$/i.test(name) && file.type !== "application/pdf") {
    throw new Error(
      `Please upload your original .pdf certificate (received '${name}'). Browser screenshots (.jpg/.png) are NOT valid for Udyam certificate extraction.`
    );
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error("PDF file exceeds the 20 MB limit.");
  }

  const arrayBuffer = await file.arrayBuffer();
  const headerBytes = new Uint8Array(arrayBuffer.slice(0, 1024));
  const headerStr = new TextDecoder("latin1").decode(headerBytes);
  if (!headerStr.includes("%PDF-")) {
    throw new Error("The selected file does not have a valid PDF (%PDF-) header.");
  }

  const sha256 = await computeSha256(arrayBuffer);
  let rawText = "";
  let visualText = "";
  let pageCount = 1;
  let engineUsed = "pdfjs-dist (local in-extension)";

  // Tier 1 & 2: PDF.js with worker -> automatic main-thread retry (resilient in Brave Shields & MV3!)
  let pdfExtracted = false;
  let layoutPages = [];
  try {
    const pdfjs = await getPdfJs();
    let pdfDoc = null;
    const docParams = {
      data: new Uint8Array(arrayBuffer.slice(0)),
      isEvalSupported: false,
      useSystemFonts: true,
      disableFontFace: true,
    };
    try {
      pdfDoc = await pdfjs.getDocument(docParams).promise;
    } catch (_workerErr) {
      // Strict Brave / MV3 CSP fallbacks (PDF.js v4 removed the fake-worker
      // path — setting workerSrc="" only falls back to a wrong default URL):
      //  Tier 1b: explicit module Worker instance via workerPort.
      //  Tier 1c: blob-shim module worker (only where page CSP permits blob: workers,
      //  e.g. the local web preview; MV3 extension_pages forbids blob: in manifest CSP).
      const workerUrl = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
      let lastErr = _workerErr;
      if (typeof Worker !== "undefined") {
        try {
          pdfjs.GlobalWorkerOptions.workerPort = new Worker(workerUrl, { type: "module" });
          pdfDoc = await pdfjs.getDocument({ ...docParams, data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
          engineUsed = "pdfjs-dist (explicit module worker fallback)";
        } catch (e1b) {
          lastErr = e1b;
        }
      }
      if (!pdfDoc && typeof Worker !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        try {
          const shimUrl = URL.createObjectURL(new Blob([`import ${JSON.stringify(workerUrl)};`], { type: "text/javascript" }));
          pdfjs.GlobalWorkerOptions.workerPort = new Worker(shimUrl, { type: "module" });
          pdfDoc = await pdfjs.getDocument({ ...docParams, data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
          engineUsed = "pdfjs-dist (blob-shim module worker fallback)";
        } catch (e1c) {
          lastErr = e1c;
        }
      }
      if (!pdfDoc) throw lastErr;
    }

    const pageTexts = [];
    const pageVisualTexts = [];
    const pagesItems = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const content = await page.getTextContent();
      const built = buildPageTextAndVisualRows(content);
      pageTexts.push(built.lineText);
      pageVisualTexts.push(built.visualText);
      pagesItems.push(built.positioned || []);
    }
    pageCount = pdfDoc.numPages;
    await pdfDoc.destroy();

    rawText = pageTexts.join("\n").trim();
    visualText = pageVisualTexts.join("\n").trim();
    layoutPages = pagesItems;
    pdfExtracted = true;
  } catch (pdfjsErr) {
    // Tier 3: If running inside local Live Preview server, auto-fallback to Python /api/pdf/upload!
    const srv = await tryLocalServerPdfFallback(file);
    if (srv && srv.extracted_fields) {
      const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      return {
        metadata: {
          filename: name,
          sha256: (srv.metadata && srv.metadata.sha256) || sha256,
          size_bytes: file.size,
          page_count: (srv.metadata && srv.metadata.page_count) || 1,
          text_length: (srv.raw_text || "").length,
          is_scanned_or_image_only: Boolean(srv.metadata && srv.metadata.is_scanned_or_image_only),
          readable: true,
          extraction_notes: srv.extraction_notes || (srv.metadata && srv.metadata.extraction_notes) || [],
          doc_format: /udyam/i.test(srv.raw_text || "") ? "Udyam Registration Certificate" : "Business Certificate PDF",
          engine_used: "local Python server fallback",
          uploaded_at: now,
          last_verified_at: now,
          hash_verified: true,
        },
        extracted_fields: srv.extracted_fields,
        raw_text: (srv.raw_text || "").slice(0, 20000),
      };
    }
    // Even if PDF.js completely failed in a strict browser, lock the original PDF unmodified and let user paste/enter text!
    rawText = "";
    visualText = "";
    engineUsed = `fallback (${pdfjsErr.message || "pdfjs unavailable"})`;
  }

  const isScanned = !pdfExtracted || rawText.length < 20;
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  let extractedFields;
  let notes;
  let docFormat = "PDF Document";
  if (isScanned) {
    // Try server fallback if available in Live Preview for scanned PDFs!
    const srv = await tryLocalServerPdfFallback(file);
    if (srv && srv.extracted_fields && Object.values(srv.extracted_fields).some((v) => String(v || "").trim())) {
      extractedFields = { ...emptyExtractedFields(), ...srv.extracted_fields };
      notes = srv.extraction_notes || ["Extracted via local server PDF engine."];
      docFormat = "Udyam / Business Certificate PDF";
    } else {
      extractedFields = emptyExtractedFields();
      notes = [
        !pdfExtracted
          ? `Browser PDF engine error (${engineUsed}). Your original PDF is still locked unmodified — click 'Paste Certificate Text' below or type your genuine details.`
          : "This PDF appears to be scanned or image-based (no selectable text layer). Your original PDF is locked unmodified — click 'Paste Certificate Text' below or type your printed details.",
      ];
    }
  } else {
    const parsed = extractUdyamFromText(rawText, visualText);
    extractedFields = parsed.extracted_fields;
    notes = parsed.notes;
    const layout = parseUdyamLayout(layoutPages);
    for (const [k, v] of Object.entries(layout)) {
      if (v) extractedFields[k] = v;
    }
    // Recompute notes after layout overrides
    notes = notes.filter((n) => !/Mobile number was not|State was not explicitly/i.test(n));
    if (!extractedFields.mobile_number) notes.push("Mobile number was not printed or detected on this PDF; please add your genuine business phone number manually.");
    if (/udyam\s+registration\s+certificate/i.test(rawText)) docFormat = "Udyam Registration Certificate";
    else if (/gstin|form\s+gst\s+reg/i.test(rawText)) docFormat = "GST Registration Certificate";
    else if (/shop\s+and\s+establishment|trade\s+licen[cs]e/i.test(rawText)) docFormat = "Shop & Establishment / Trade License";
    else if (/udyam-/i.test(rawText)) docFormat = "Udyam Registration Certificate";
    else docFormat = "Business Certificate PDF";
  }

  return {
    metadata: {
      filename: name,
      sha256,
      size_bytes: file.size,
      page_count: pageCount,
      text_length: rawText.length,
      is_scanned_or_image_only: isScanned && !Object.values(extractedFields).some((v) => String(v || "").trim()),
      readable: true,
      extraction_notes: notes,
      doc_format: docFormat,
      engine_used: engineUsed,
      uploaded_at: now,
      last_verified_at: now,
      hash_verified: true,
    },
    extracted_fields: extractedFields,
    raw_text: rawText.slice(0, 20000),
  };
}

// Backwards-compatible alias so any legacy call site works seamlessly
export const extractProfileFromPdfFile = extractUdyamFromPdfFile;
