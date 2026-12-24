/**
 * 100% Client-Side, Read-Only Udyam / MSME Certificate PDF Extractor.
 *
 * Uses bundled PDF.js (vendor/pdf.min.mjs + vendor/pdf.worker.min.mjs) and
 * Web Crypto API SHA-256. Never modifies the original PDF and never fabricates
 * missing information.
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
  "name\\s+of\\s+(?:proprietor|proprietary\\s+concern|owner|entrepreneur|applicant|promoter|partner(?:s)?|karta|director)",
  "proprietor(?:'s)?\\s+name",
  "owner(?:'s)?\\s+name",
  "applicant(?:'s)?\\s+name",
  "official\\s+address(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
  "address\\s+of\\s+(?:the\\s+)?enterprise",
  "business\\s+address",
  "registered\\s+office\\s+address",
  "office\\s+address",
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
  "date\\s+of\\s+incorporation",
  "date\\s+of\\s+commencement",
  "date\\s+of\\s+udyam\\s+registration",
  "udyam\\s+registration\\s+date",
  "date\\s+of\\s+registration",
  "major\\s+activity",
  "business\\s+activity",
  "nature\\s+of\\s+business",
  "nic\\s*2\\s*digit",
  "nic\\s*5\\s+digit",
  "national\\s+industry\\s+classification",
  "dic\\b",
  "district\\s+industries\\s+centre",
  "msme-?\\s*di\\b",
  "investing\\s+agency",
  "date\\s+of\\s+certification",
  "date\\s+of\\s+printing",
  "social\\s+category",
  "gender",
  "number\\s+of\\s+persons?\\s+employed",
  "enterprises?\\s+type",
  "s\\.?\\s*no\\.?",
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
  const low = stripDevanagari(text).replace(/^[ :.-]+|[ :.-]+$/g, "").toLowerCase();
  if (!low) return true;
  return BOILERPLATE_PATTERNS.some((re) => re.test(low));
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function looksLikeFieldHeader(line) {
  const eng = stripDevanagari(line.replace(BULLET_PREFIX_RE, "")).toLowerCase();
  if (!eng) return false;
  return FIELD_HEADER_TOKENS.some((tok) => new RegExp(`^(?:${tok})\\s*(?:[:\\-]|$)`, "i").test(eng));
}

function cleanExtractedValue(val) {
  return stripDevanagari(val).replace(/^[ \t:|\-•●]+|[ \t:|\-•●]+$/g, "").replace(/\s{2,}/g, " ").trim();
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
  const standaloneRe = new RegExp(`^\\s*(?:\\d{1,2}\\s*[.)\\-:]\\s*)?(?:${combined})\\s*[:\\-–—]?\\s*$`, "i");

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
        collected.push(cleaned);
        if (!allowMultiline) break;
        if (/\b[1-9]\d{5}\b/.test(cleaned)) break;
      }
      if (collected.length) {
        return allowMultiline ? collected.join(", ") : collected[0];
      }
    }
  }
  return "";
}

function extractAddress(lines) {
  const structured = {
    flat_block: extractLabeledValue(lines, ["flat\\s*/?\\s*block\\s*no\\.?", "house\\s*no\\.?", "door\\s*no\\.?", "building\\s*no\\.?"]),
    premises: extractLabeledValue(lines, ["name\\s+of\\s+premises(?:\\s*/?\\s*building)?", "building\\s*name"]),
    road_street: extractLabeledValue(lines, ["road\\s*/?\\s*street\\s*/?\\s*lane", "street(?:\\s+address)?", "address\\s*line\\s*1", "address\\s*line\\s*2"]),
    village_town: extractLabeledValue(lines, ["village\\s*/?\\s*town", "locality", "area"]),
    city_district: extractLabeledValue(lines, ["city\\s*/\\s*district", "city(?:\\s+name)?", "district(?:\\s+name)?"]),
    state: extractLabeledValue(lines, ["state(?:\\s+name)?", "state\\s*/\\s*province\\s*/\\s*region"]),
    pin_code: extractLabeledValue(lines, ["pin\\s*code", "postal\\s*code", "\\bpin\\b"]),
  };

  if (structured.pin_code) {
    const pm = structured.pin_code.match(/\b([1-9]\d{5})\b/);
    structured.pin_code = pm ? pm[1] : "";
  }

  const fullAddress = extractLabeledValue(
    lines,
    [
      "official\\s+address\\s+of\\s+(?:the\\s+)?enterprise",
      "address\\s+of\\s+(?:the\\s+)?enterprise",
      "registered\\s+office\\s+address",
      "official\\s+address",
      "business\\s+address",
      "enterprise\\s+address",
      "address",
    ],
    { allowMultiline: true, maxLines: 4 }
  );

  let pin = structured.pin_code;
  if (!pin && fullAddress) {
    const pm = fullAddress.match(/\b([1-9]\d{5})\b/);
    if (pm) pin = pm[1];
  }

  let state = structured.state ? cleanExtractedValue(structured.state) : (extractExplicitStateFromText(fullAddress) || "");
  let city = structured.city_district ? cleanExtractedValue(structured.city_district) : "";

  if (!city && fullAddress) {
    let addrNoPin = fullAddress;
    if (pin) addrNoPin = addrNoPin.replace(new RegExp(`[\\-–—,\\s]*\\b${escapeRegex(pin)}\\b`), "").replace(/^[ ,\-]+|[ ,\-]+$/g, "");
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

  let streetParts = [structured.flat_block, structured.premises, structured.road_street, structured.village_town].filter(Boolean);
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

export function extractUdyamFromText(rawText) {
  const lines = String(rawText || "").split(/\r?\n/).map(cleanLine).filter(Boolean);
  const notes = [];

  let udyamNumber = "";
  const mNum = String(rawText || "").match(UDYAM_NUMBER_RE);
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

  const addr = extractAddress(lines);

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
      if (!/udyamregistration\.gov\.in|msme\.gov\.in/i.test(u)) website = u;
    }
  }

  // Email
  let officialEmail = "";
  const rawEmail = extractLabeledValue(lines, ["official\\s+e-?mail(?:\\s*(?:id|address))?", "e-?mail(?:\\s*(?:id|address))?"]);
  if (rawEmail) {
    const me = rawEmail.match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/);
    if (me) officialEmail = me[0];
  }

  const majorActivity = extractLabeledValue(lines, ["major\\s+activity(?:\\s+in\\s+udyam)?"]);
  const nic2 = extractLabeledValue(lines, ["nic\\s*2\\s*digit(?:\\s+activity)?"]);
  const nic5 = extractLabeledValue(lines, ["nic\\s*5\\s+digit(?:\\s+activity)?"]);
  const explicitAct = extractLabeledValue(lines, ["business\\s+activity", "nature\\s+of\\s+business(?:\\s*/\\s*activity)?"]);
  let businessActivity = explicitAct || [majorActivity, nic5 ? `NIC 5-Digit: ${nic5}` : (nic2 ? `NIC 2-Digit: ${nic2}` : "")].filter(Boolean).join(" | ");

  const rawEntType = extractLabeledValue(lines, ["type\\s+of\\s+enterprise", "enterprise\\s+classification", "enterprise\\s+type"]);
  const mEnt = rawEntType.match(/\b(MICRO|SMALL|MEDIUM)\b/i);
  const enterpriseType = mEnt ? mEnt[1].toUpperCase() : rawEntType;

  const constitution = extractLabeledValue(lines, [
    "constitution(?:\\s+of\\s+(?:the\\s+)?enterprise)?",
    "type\\s+of\\s+organisation",
    "type\\s+of\\s+organization",
    "ownership\\s+type",
  ]);

  const extractDate = (pats) => {
    const v = extractLabeledValue(lines, pats);
    if (!v) return "";
    const md = v.match(/\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b/);
    return md ? md[1] : v;
  };

  const dateOfIncorporation = extractDate(["date\\s+of\\s+incorporation"]);
  const dateOfCommencement = extractDate(["date\\s+of\\s+commencement\\s+of\\s+production\\s*/?\\s*business", "date\\s+of\\s+commencement(?:\\s+of\\s+business)?"]);
  const dateOfUdyamRegistration = extractDate(["date\\s+of\\s+udyam\\s+registration", "udyam\\s+registration\\s+date", "date\\s+of\\s+registration"]);
  const dicName = extractLabeledValue(lines, ["dic(?:\\s+name)?", "district\\s+industries\\s+centre"]);
  const msmeDi = extractLabeledValue(lines, ["msme-?\\s*di(?:\\s*/\\s*investing\\s+agency)?", "investing\\s+agency"]);

  if (!udyamNumber) notes.push("Udyam Registration Number was not detected automatically; please check raw PDF text or enter manually.");
  if (!businessName) notes.push("Business name was not detected automatically; please enter exact certificate name manually.");
  if (!mobileNumber) notes.push("Mobile number was not printed or detected on this PDF; please add your genuine business phone number manually.");
  if (!website) notes.push("Business website is not on the Udyam certificate; please add your genuine HTTPS business website manually (never use a fake website).");
  if (!addr.state && udyamNumber) {
    const hint = getUdyamStateHint(udyamNumber);
    if (hint) notes.push(`State was not explicitly detected in the address text. Informational hint from Udyam prefix: ${hint} (verify against certificate before entering).`);
  }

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
      nic_5_digit: nic5,
      dic_name: dicName,
      msme_di: msmeDi,
    },
    notes,
  };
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
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    // Reconstruct lines using y-coordinate grouping so tabular & multi-line Udyam certificates parse accurately
    const items = content.items.filter((it) => typeof it.str === "string" && it.str.trim() !== "");
    const rows = new Map();
    for (const it of items) {
      const y = Math.round((it.transform ? it.transform[5] : 0) / 3) * 3;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x: it.transform ? it.transform[4] : 0, str: it.str });
    }
    const sortedYs = Array.from(rows.keys()).sort((a, b) => b - a);
    const lines = sortedYs.map((y) =>
      rows
        .get(y)
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(" ")
        .replace(/\s{2,}/g, " ")
        .trim()
    );
    pageTexts.push(lines.join("\n"));
  }
  await pdfDoc.destroy();

  const rawText = pageTexts.join("\n").trim();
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
    const parsed = extractUdyamFromText(rawText);
    extractedFields = parsed.extracted_fields;
    notes = parsed.notes;
  }

  return {
    metadata: {
      filename: name,
      sha256,
      size_bytes: file.size,
      page_count: pdfDoc.numPages,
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
