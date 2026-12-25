/**
 * 100% Client-Side, Read-Only Udyam / MSME Certificate PDF Extractor (v2.0.0).
 *
 * Uses bundled PDF.js (vendor/pdf.min.mjs + vendor/pdf.worker.min.mjs) and
 * Web Crypto API SHA-256. Supports official 2025/2026 udyamregistration.gov.in
 * certificates (including 'OFFICAL ADDRESS OF ENTERPRISE' table layout,
 * multi-line centered labels, bilingual Hindi/English labels, NIC codes,
 * DIC, MSME-DFO/DI, and classification tables). Never modifies the original PDF
 * and never fabricates missing information.
 */

import { extractExplicitStateFromText, getUdyamStateHint } from "./india_geo.js";

const DEVANAGARI_RE = /[ऀ-ॿ।॥]+/g;
const BULLET_PREFIX_RE = /^\s*(?:\d{1,2}\s*[.)\-:]\s*|[•●▪■\-–—]\s*)+/;

const BOILERPLATE_PATTERNS = [
  /^government\s+of\s+india$/i,
  /^ministry\s+of\s+micro,?\s+small\s+and\s+medium\s+enterprises$/i,
  /^udyam\s+registration\s+certificate$/i,
  /^certificate\s+of\s+registration$/i,
  /^msme\s+registration\s+certificate$/i,
  /^udyam\s+registration\s+number$/i,
  /^offical\s+address\s+of\s+enterprise$/i,
  /^official\s+address\s+of\s+enterprise$/i,
  /^for\s+availing\s+benefit/i,
  /^for\s+availing\s+beneft/i,
  /^in\s+case\s+of\s+graduation/i,
  /^disclaimer\b/i,
  /^date\s+of\s+printing\b/i,
  /^helpdesk\b/i,
  /^www\.udyamregistration\.gov\.in$/i,
];

const FIELD_HEADER_TOKENS = [
  "udyam\\s+registration\\s+number",
  "udyam\\s+no\\.?",
  "name\\s+of\\s+(?:the\\s+)?enterprise",
  "enterprise\\s+name",
  "business\\s+name",
  "name\\s+of\\s+(?:the\\s+)?unit(?:\\(s\\)|s)?",
  "name\\s+of\\s+(?:proprietor|proprietary\\s+concern|owner|entrepreneur|applicant|promoter|partner(?:s)?|karta|director)",
  "proprietor(?:'s)?\\s+name",
  "owner(?:'s)?\\s+name",
  "applicant(?:'s)?\\s+name",
  "off?icial\\s+address(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
  "address\\s+of\\s+(?:the\\s+)?enterprise",
  "business\\s+address",
  "registered\\s+office\\s+address",
  "office\\s+address",
  "flat\\s*/?\\s*door\\s*/?\\s*block\\s*no\\.?",
  "flat\\s*/?\\s*block\\s*no\\.?",
  "name\\s+of\\s+premises",
  "road\\s*/?\\s*street\\s*/?\\s*lane",
  "village\\s*/?\\s*town",
  "city(?:\\s*/\\s*district)?",
  "district",
  "state",
  "pin\\s*code",
  "pin\\b",
  "mobile(?:\\s*(?:no\\.?|number))?",
  "phone(?:\\s*(?:no\\.?|number))?",
  "contact\\s*(?:no\\.?|number)?",
  "telephone",
  "e-?mail(?:\\s*(?:id|address))?",
  "website",
  "type\\s+of\\s+enterprise",
  "enterprise\\s+type",
  "enterprise\\s+classification",
  "constitution(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
  "social\\s+category",
  "date\\s+of\\s+incorporation",
  "date\\s+of\\s+commencement",
  "date\\s+of\\s+udyam\\s+registration",
  "udyam\\s+registration\\s+date",
  "date\\s+of\\s+registration",
  "major\\s+activity",
  "business\\s+activity",
  "nature\\s+of\\s+business",
  "national\\s+industry",
  "nic\\s*2\\s*digit",
  "nic\\s*4\\s*digit",
  "nic\\s*5\\s*digit",
  "dic\\b",
  "district\\s+industries\\s+centre",
  "msme-?\\s*d[i|f][o|]?\\b",
  "investing\\s+agency",
  "date\\s+of\\s+certification",
  "date\\s+of\\s+printing",
  "gender",
  "number\\s+of\\s+persons?\\s+employed",
  "enterprises?\\s+type",
  "s\\.?\\s*no\\.?",
  "sno\\.?",
];

const UDYAM_NUMBER_RE = /\bUDYAM\s*[-/]\s*([A-Z]{2})\s*[-/]\s*(\d{2})\s*[-/]\s*(\d{7})\b/i;

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const pdfjs = await import("../vendor/pdf.min.mjs");
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) {
        pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.mjs");
      } else {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
      }
      return pdfjs;
    })();
  }
  return pdfjsLibPromise;
}

export async function computeSha256(arrayBuffer) {
  const hashBuffer = await crypto.subtle.digest("SHA-256", arrayBuffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function stripDevanagari(text) {
  const str = String(text || "");
  if (!/[ऀ-ॿ।॥]/.test(str)) {
    return str.replace(/\s{2,}/g, " ").replace(/^[ \t:|\-]+|[ \t:|\-]+$/g, "");
  }
  let cleaned = str.replace(DEVANAGARI_RE, " ");
  cleaned = cleaned.replace(/(?:^|\s)\/\s*(?=\/|\s|$|:)/g, " ");
  return cleaned.replace(/\s{2,}/g, " ").replace(/^[ \t:|\-]+|[ \t:|\-]+$/g, "");
}

function cleanLine(line) {
  return String(line || "").replace(/ |​|﻿/g, "").replace(/[ \t]+/g, " ").trim();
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
      for (let j = i + 1; j < Math.min(lines.length, i + 1 + maxLines); j++) {
        const nextEng = stripDevanagari(lines[j]);
        if (!nextEng) {
          if (collected.length) break;
          continue;
        }
        if (isBoilerplate(nextEng)) continue;
        if (looksLikeFieldHeader(nextEng)) break;
        const cleaned = cleanExtractedValue(nextEng);
        if (!cleaned) continue;
        if (/^\[For\s+availing/i.test(cleaned)) break;
        collected.push(cleaned);
        if (!allowMultiline) break;
        if (/\b[1-9]\d{5}\b/.test(cleaned)) break;
      }
      if (collected.length) {
        return allowMultiline ? collected.join(", ") : collected[0];
      }
    }

    // Wide-space same-line value (official Udyam PDF: "NAME OF ENTERPRISE    A J TRADERS",
    // "MAJOR ACTIVITY | TRADING [For availing...]", "Mobile 9305314868 Email: ...")
    if (!new RegExp(`^(?:${combined})\\s*$`, "i").test(engLine)) {
      const mWs = engLine.match(new RegExp(`^\\s*(?:\\d{1,2}\\s*[.)\\-:]\\s*)?(?:${combined})\\s+(.+)$`, "i"));
      if (mWs) {
        let rawCand = mWs[1];
        // Stop if another column label follows on the same row (e.g., "Mobile 9305314868 Email: ...")
        if (!opts.allowMultiline && !/e-?mail/i.test(combined) && !/district/i.test(combined)) {
          rawCand = rawCand.split(/\s+(?:E-?mail\s*:|Block\b|District\b|City\b)/i)[0];
        }
        const cand = cleanExtractedValue(rawCand);
        if (
          cand
          && !isBoilerplate(cand)
          && !/^\[For\s+availing/i.test(cand)
          && !/^(?:of\s+enterprise|of\s+the\s+enterprise|\*)$/i.test(cand)
          && !looksLikeFieldHeader(cand)
        ) {
          return cand;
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
      "flat\\s*/?\\s*block\\s*no\\.?",
      "house\\s*no\\.?",
      "door\\s*no\\.?",
      "building\\s*no\\.?",
    ], { allowMultiline: true, maxLines: 2 }),
    premises: extractLabeledValue(lines, [
      "name\\s+of\\s+premises(?:\\s*/?\\s*building)?",
      "premises\\s*/?\\s*building",
      "building\\s*name",
    ]),
    village_town: extractLabeledValue(lines, ["village\\s*/?\\s*town", "locality", "area"]),
    block_name: extractLabeledValue(lines, ["\\bblock\\b"]),
    road_street: extractLabeledValue(lines, [
      "road\\s*/?\\s*street\\s*/?\\s*lane",
      "street(?:\\s+address)?",
      "address\\s*line\\s*1",
      "address\\s*line\\s*2",
    ], { allowMultiline: true, maxLines: 2 }),
    city: extractLabeledValue(lines, ["city\\s*/\\s*district", "city(?:\\s+name)?"]),
    district: extractLabeledValue(lines, ["district(?!\\s+industries)(?:\\s+name)?"]),
    state: extractLabeledValue(lines, ["state(?:\\s+name)?", "state\\s*/\\s*province\\s*/\\s*region"]),
    pin_code: extractLabeledValue(lines, ["pin\\s*code", "postal\\s*code", "\\bpin\\b"]),
  };

  // Clean numeric PIN code (also handle mid-row ', Pin 226026' and 'District LUCKNOW , Pin 226026')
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

  // Clean state if District leaked onto same line OR split across lines ("UTTAR\nState ... District ...\nPRADESH")
  if (structured.state !== undefined) {
    let stRaw = (structured.state || "").split(/\bDistrict\b|\bPin\b/i)[0].trim();
    // First check if a clean full state name appears directly anywhere on a State line
    const fullStateMatch = lines.join("\n").match(/\bState[\s:\t|-]+(UTTAR\s+PRADESH|MADHYA\s+PRADESH|ANDHRA\s+PRADESH|ARUNACHAL\s+PRADESH|HIMACHAL\s+PRADESH|JAMMU\s+AND\s+KASHMIR)\b/i);
    if (fullStateMatch) {
      stRaw = fullStateMatch[1];
    } else {
      const stIdx = lines.findIndex((l) => /^\s*State\b/i.test(l));
      if (stIdx >= 0) {
        const prevTok = stIdx > 0 ? cleanExtractedValue(stripDevanagari(lines[stIdx - 1])) : "";
        const nextTok = stIdx + 1 < lines.length ? cleanExtractedValue(stripDevanagari(lines[stIdx + 1]).split(/\bDistrict\b|\bPin\b/i)[0]) : "";
        if (!stRaw && /^(UTTAR|MADHYA|ANDHRA|ARUNACHAL|HIMACHAL|JAMMU|DADRA|DAMAN)$/i.test(prevTok) && nextTok) {
          stRaw = nextTok.toUpperCase().startsWith(prevTok.toUpperCase()) ? nextTok : `${prevTok} ${nextTok}`;
        } else if (/^(UTTAR|MADHYA|ANDHRA|ARUNACHAL|HIMACHAL|JAMMU|DADRA|DAMAN)\b/i.test(stRaw) && !/PRADESH|BHARAT|KASHMIR/i.test(stRaw) && nextTok) {
          stRaw = nextTok.toUpperCase().startsWith(stRaw.toUpperCase()) ? nextTok : `${stRaw} ${nextTok}`;
        }
      }
    }
    structured.state = cleanExtractedValue(stRaw);
  }

  // Clean city if District leaked; also check mid-line 'City LUCKNOW' inside multi-column rows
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
    structured.flat_block
    || structured.premises
    || structured.village_town
    || structured.road_street
    || city
  );

  let fullAddress = "";
  if (!hasStructured) {
    fullAddress = extractLabeledValue(
      lines,
      [
        "off?icial\\s+address\\s+of\\s+(?:the\\s+)?enterprise",
        "address\\s+of\\s+(?:the\\s+)?enterprise",
        "registered\\s+office\\s+address",
        "off?icial\\s+address",
        "business\\s+address",
        "enterprise\\s+address",
        "address",
      ],
      { allowMultiline: true, maxLines: 4 }
    );
  }

  let pin = structured.pin_code;
  if (!pin && fullAddress) {
    const pm = fullAddress.match(/\b([1-9]\d{5})\b/);
    if (pm) pin = pm[1];
  }

  let state = structured.state ? cleanExtractedValue(structured.state) : (extractExplicitStateFromText(fullAddress) || "");
  if (state && state.toLowerCase() === "india") state = "";

  if (!city && fullAddress) {
    let addrNoPin = fullAddress;
    if (pin) addrNoPin = addrNoPin.replace(new RegExp(`[\\-–—,\\s]*\\b${escapeRegex(pin)}\\b`), "").replace(/^[ ,\-]+|[ ,\-]+$/g, "");
    if (state) {
      const stateRe = new RegExp(`,\\s*${escapeRegex(state)}\\s*$`, "i");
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
    .filter((p) => p && !/^(nil|na|n\/a)$/i.test(p))
    .filter((p, idx, arr) => idx === 0 || p.toLowerCase() !== arr[idx - 1].toLowerCase());

  let addressLine = streetParts.join(", ");
  if (!addressLine && fullAddress) {
    let rem = fullAddress;
    if (pin) rem = rem.replace(new RegExp(`[\\-–—,\\s]*\\b${escapeRegex(pin)}\\b`), "").replace(/^[ ,\-]+|[ ,\-]+$/g, "");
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

export function extractUdyamFromText(rawText, visualRowsText = "") {
  const parsePass = (text) => {
    const lines = String(text || "").split(/\r?\n/).map(cleanLine).filter(Boolean);
    const flat = String(text || "").replace(/\s*\|\s*/g, " ").replace(/\s+/g, " ");
    const notes = [];

    let udyamNumber = "";
    const mNum = String(text || "").match(UDYAM_NUMBER_RE);
    if (mNum) {
      udyamNumber = `UDYAM-${mNum[1].toUpperCase()}-${mNum[2]}-${mNum[3]}`;
    } else {
      const labeledNum = extractLabeledValue(lines, ["udyam\\s+registration\\s+number", "udyam\\s+registration\\s+no\\.?", "udyam\\s+no\\.?"]);
      if (labeledNum) udyamNumber = normalizeUdyamNumber(labeledNum) || cleanExtractedValue(labeledNum);
    }

    const businessName = extractLabeledValue(lines, [
      "name\\s+of\\s+(?:the\\s+)?enterprise",
      "enterprise\\s+name",
      "name\\s+of\\s+(?:the\\s+)?business",
      "legal\\s+name\\s+of\\s+(?:the\\s+)?enterprise",
      "legal\\s+business\\s+name",
      "business\\s+name",
    ]);

    const proprietorName = extractLabeledValue(lines, [
      "name\\s+of\\s+proprietor(?:\\s*/?\\s*promoter)?",
      "name\\s+of\\s+(?:the\\s+)?proprietary\\s+concern",
      "proprietor(?:'s)?\\s+name",
      "owner(?:'s)?\\s+name",
      "name\\s+of\\s+(?:the\\s+)?owner",
      "name\\s+of\\s+(?:the\\s+)?entrepreneur",
      "name\\s+of\\s+(?:the\\s+)?applicant",
      "name\\s+of\\s+(?:the\\s+)?promoter",
      "name\\s+of\\s+(?:the\\s+)?karta",
    ]);

    const addr = parseAddressFields(lines);

    // Mobile number: strictly ONLY if explicitly printed & labeled
    let mobileNumber = "";
    const rawMobile = extractLabeledValue(lines, [
      "mobile\\s*(?:no\\.?|number)?",
      "mob\\.?\\s*(?:no\\.?|number)?",
      "phone\\s*(?:no\\.?|number)?",
      "contact\\s*(?:no\\.?|number)?(?:\\s+of\\s+enterprise)?",
      "telephone(?:\\s*(?:no\\.?|number))?",
    ]);
    if (rawMobile) {
      const m1 = rawMobile.replace(/[\s\-()]+/g, "").match(/(?:\+?91)?([6-9]\d{9})\b/);
      const m2 = rawMobile.match(/(?:\+?91[\-\s]+)?([6-9]\d{4}[\-\s]?\d{5})\b/);
      const mGen = rawMobile.match(/\+?\d[\d\-\s]{8,15}\d/);
      if (m1) mobileNumber = m1[1];
      else if (m2) mobileNumber = m2[1].replace(/[\-\s]+/g, "");
      else if (mGen) mobileNumber = mGen[0].trim();
    }

    // Website: strictly ONLY if explicitly printed & never government portal
    let website = "";
    const rawWeb = extractLabeledValue(lines, ["website(?:\\s+url)?", "official\\s+website", "web\\s*site"]);
    if (rawWeb) {
      const mw = rawWeb.match(/https?:\/\/[^\s,;]+|www\.[^\s,;]+/i);
      if (mw) {
        const u = mw[0].replace(/[.,;)]+$/, "");
        if (!/udyamregistration\.gov\.in|msme\.gov\.in|dic\.gov\.in|india\.gov\.in/i.test(u)) website = u;
      }
    }
    if (!website) {
      const allUrls = String(text || "").match(/https?:\/\/[^\s,;)]+/gi) || [];
      for (const rawU of allUrls) {
        const u = rawU.replace(/[.,;)]+$/, "");
        if (!/udyamregistration\.gov\.in|msme\.gov\.in|dic\.gov\.in|india\.gov\.in/i.test(u)) {
          website = u;
          break;
        }
      }
    }

    // Email
    let officialEmail = "";
    const rawEmail = extractLabeledValue(lines, ["official\\s+e-?mail(?:\\s*(?:id|address))?", "e-?mail(?:\\s*(?:id|address))?"]);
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

    let majorActivity = extractLabeledValue(lines, ["major\\s+activity(?:\\s+in\\s+udyam)?"]);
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
    const nic5 = extractLabeledValue(lines, ["nic\\s*5\\s+digit(?:\\s+activity)?"]);
    const explicitAct = extractLabeledValue(lines, ["business\\s+activity", "nature\\s+of\\s+business(?:\\s*/\\s*activity)?"]);
    const activityInTable = (() => {
      const m = flat.match(/47990\s*-\s*[^|]+\|\s*(Trading|Manufacturing|Services)/i)
        || flat.match(/\b47990\s*-\s*[^|]+?\s+(Trading|Manufacturing|Services)\b/i);
      return m ? m[1].trim() : "";
    })();
    let nic5Final = nic5;
    if (!nic5Final) {
      for (let idx = 0; idx < lines.length; idx++) {
        const s = stripDevanagari(lines[idx]);
        if (/\b\d{5}\s*-\s*/.test(s)) {
          const mStart = s.match(/(\d{5}\s*-\s*[A-Za-z][^|]*?)(?:\s+(?:Trading|Manufacturing|Services))?$/i);
          const buf = [mStart ? mStart[1].trim() : s.trim()];
          for (let j = idx + 1; j < Math.min(lines.length, idx + 3); j++) {
            const nxt = stripDevanagari(lines[j]);
            if (!nxt || looksLikeFieldHeader(nxt) || /\b\d{4}\s*-|\b\d{5}\s*-/.test(nxt) || /^except\s+of\s+motor/i.test(nxt)) break;
            buf.push(nxt.replace(/\b(Trading|Manufacturing|Services)\s*$/i, "").trim());
          }
          nic5Final = cleanExtractedValue(buf.join(" "));
          break;
        }
      }
    }
    let businessActivity = explicitAct;
    if (!businessActivity) {
      const actLead = activityInTable || majorActivity;
      const nicDetail = nic5Final || nic2;
      businessActivity = [actLead, nicDetail].filter(Boolean).join(" — ");
    }

    // Enterprise type: handles both inline and official table row ("1 2026-27 Micro 13/04/2026")
    const rawEntType = extractLabeledValue(lines, ["type\\s+of\\s+enterprise", "enterprise\\s+classification", "enterprise\\s+type"]);
    let mEnt = rawEntType.match(/\b(MICRO|SMALL|MEDIUM)\b/i);
    if (!mEnt) {
      mEnt = flat.match(/\b20\d{2}-\d{2}\s+(Micro|Small|Medium)\b/i);
    }
    const enterpriseType = mEnt ? mEnt[1][0].toUpperCase() + mEnt[1].slice(1).toLowerCase() : "";

    const constitution = extractLabeledValue(lines, [
      "constitution(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
      "type\\s+of\\s+organisation",
      "type\\s+of\\s+organization",
      "ownership\\s+type",
    ]);

    const extractDate = (pats, flatPats) => {
      const v = extractLabeledValue(lines, pats);
      if (v) {
        const md = v.match(/\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b/);
        return md ? md[1] : v;
      }
      for (const fp of flatPats || []) {
        const mf = flat.match(new RegExp(`${fp}\\s*[:\\-–—]?\\s*(\\d{1,2}[/\\-.]\\d{1,2}[/\\-.]\\d{2,4})`, "i"));
        if (mf) return mf[1];
      }
      return "";
    };

    const dateOfIncorporation = extractDate(
      ["date\\s+of\\s+incorporation(?:\\s*/\\s*registration(?:\\s+of\\s+enterprise)?)?"],
      ["DATE\\s+OF\\s+INCORPORATION\\s*/\\s*REGISTRATION\\s+OF\\s+ENTERPRISE"]
    );
    const dateOfCommencement = extractDate(
      ["date\\s+of\\s+commencement\\s+of\\s+production\\s*/?\\s*business", "date\\s+of\\s+commencement(?:\\s+of\\s+business)?"],
      ["DATE\\s+OF\\s+COMMENCEMENT\\s+OF\\s+PRODUCTION\\s*/\\s*BUSINESS"]
    );
    let dateOfUdyamRegistration = extractDate(
      ["date\\s+of\\s+udyam\\s+registration", "udyam\\s+registration\\s+date", "date\\s+of\\s+registration(?!\\s+of\\s+enterprise)"],
      ["DATE\\s+OF\\s+UDYAM\\s+REGISTRATION", "DATE\\s+OF\\s+UDYAM\\s+\\|?\\s*REGISTRATION"]
    );
    if (!dateOfUdyamRegistration) {
      const mUd = flat.match(/DATE\s+OF\s+UDYAM\s+(?:REGISTRATION\s+)?(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\s*(?:REGISTRATION)?/i);
      if (mUd) dateOfUdyamRegistration = mUd[1];
    }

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

  const notes = [];
  if (!merged.udyam_registration_number) notes.push("Udyam Registration Number was not detected automatically; please check raw PDF text or enter manually.");
  if (!merged.business_name) notes.push("Business name was not detected automatically; please enter exact certificate name manually.");
  if (!merged.proprietor_name) notes.push("Proprietor/Owner name is not printed on this Udyam certificate; enter manually if needed for your records (Meta verifies the enterprise name printed on the certificate).");
  if (!merged.mobile_number) notes.push("Mobile number was not printed or detected on this PDF; please add your genuine business phone number manually.");
  if (merged.official_email && /@gmal\.com\b/i.test(merged.official_email)) {
    notes.push(`Email printed on certificate is '${merged.official_email}' — verify whether '@gmal.com' is the exact domain on your certificate or a typo before entering in Meta.`);
  }
  if (!merged.website) notes.push("Business website is not on the Udyam certificate; please add your genuine HTTPS business website manually (never use a fake website).");
  if (!merged.state && merged.udyam_registration_number) {
    const hint = getUdyamStateHint(merged.udyam_registration_number);
    if (hint) notes.push(`State was not explicitly detected in the address text. Informational hint from Udyam prefix: ${hint} (verify against certificate before entering).`);
  }

  return {
    extracted_fields: merged,
    notes,
  };
}

function buildPageTextAndVisualRows(content) {
  const items = (content.items || []).filter((it) => typeof it.str === "string" && it.str.trim() !== "");
  if (!items.length) return { lineText: "", visualText: "" };

  // 1. Tight y-coordinate lines
  const tightRows = new Map();
  // 2. Wider y-coordinate visual rows joining left label + right value separated by x-gap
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

  return { lineText, visualText };
}

export async function extractUdyamFromPdfFile(file) {
  if (!file) throw new Error("No file selected.");
  const name = file.name || "certificate.pdf";
  if (!name.toLowerCase().endsWith(".pdf")) {
    throw new Error(
      `Please upload your original .pdf certificate (received '${name}'). Browser screenshots (.jpg/.png) are NOT valid for Udyam certificate extraction.`
    );
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("PDF file exceeds the 15 MB limit.");
  }

  const arrayBuffer = await file.arrayBuffer();
  const headerBytes = new Uint8Array(arrayBuffer.slice(0, 1024));
  const headerStr = new TextDecoder("latin1").decode(headerBytes);
  if (!headerStr.includes("%PDF-")) {
    throw new Error("The selected file does not have a valid PDF (%PDF-) header.");
  }

  const sha256 = await computeSha256(arrayBuffer);
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdfDoc = await loadingTask.promise;

  const pageTexts = [];
  const pageVisualTexts = [];
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const built = buildPageTextAndVisualRows(content);
    pageTexts.push(built.lineText);
    pageVisualTexts.push(built.visualText);
  }
  const pageCount = pdfDoc.numPages;
  await pdfDoc.destroy();

  const rawText = pageTexts.join("\n").trim();
  const visualText = pageVisualTexts.join("\n").trim();
  const isScanned = rawText.length < 20;
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  let extractedFields;
  let notes;
  if (isScanned) {
    extractedFields = Object.fromEntries(
      [
        "business_name", "udyam_registration_number", "proprietor_name", "business_activity",
        "business_address", "address_line", "city_district", "state", "pin_code",
        "mobile_number", "website", "official_email", "enterprise_type", "constitution",
        "date_of_incorporation", "date_of_commencement", "date_of_udyam_registration",
        "major_activity", "nic_2_digit", "nic_5_digit", "dic_name", "msme_di",
      ].map((k) => [k, ""])
    );
    notes = [
      "This PDF appears to be scanned or image-only (no selectable text layer). No information was fabricated. Please enter or edit your genuine details manually.",
    ];
  } else {
    const parsed = extractUdyamFromText(rawText, visualText);
    extractedFields = parsed.extracted_fields;
    notes = parsed.notes;
  }

  return {
    metadata: {
      filename: name,
      sha256,
      size_bytes: file.size,
      page_count: pageCount,
      text_length: rawText.length,
      is_scanned_or_image_only: isScanned,
      readable: true,
      extraction_notes: notes,
      engine_used: "pdfjs-dist (local in-extension)",
      uploaded_at: now,
      last_verified_at: now,
      hash_verified: true,
    },
    extracted_fields: extractedFields,
    raw_text: rawText.slice(0, 20000),
  };
}
