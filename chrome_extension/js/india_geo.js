/**
 * Indian States, Union Territories, and Udyam 2-letter state codes.
 * Strictly for validation, autocomplete, and informational hints — never used
 * to fabricate missing business details.
 */

export const INDIAN_STATES_AND_UTS = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Lakshadweep",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];

export const STATE_ALIASES = {
  "nct of delhi": "Delhi",
  "new delhi": "Delhi",
  delhi: "Delhi",
  orissa: "Odisha",
  pondicherry: "Puducherry",
  uttaranchal: "Uttarakhand",
  "jammu & kashmir": "Jammu and Kashmir",
  "jammu and kashmir": "Jammu and Kashmir",
  "andaman & nicobar islands": "Andaman and Nicobar Islands",
  "andaman & nicobar": "Andaman and Nicobar Islands",
  "dadra & nagar haveli": "Dadra and Nagar Haveli and Daman and Diu",
  "daman & diu": "Dadra and Nagar Haveli and Daman and Diu",
  "dnh and dd": "Dadra and Nagar Haveli and Daman and Diu",
  tamilnadu: "Tamil Nadu",
  "tamil nadu": "Tamil Nadu",
  "uttar pradesh": "Uttar Pradesh",
  "west bengal": "West Bengal",
  "madhya pradesh": "Madhya Pradesh",
  "himachal pradesh": "Himachal Pradesh",
  "arunachal pradesh": "Arunachal Pradesh",
  "andhra pradesh": "Andhra Pradesh",
};

export const UDYAM_STATE_CODES = {
  AN: "Andaman and Nicobar Islands",
  AP: "Andhra Pradesh",
  AR: "Arunachal Pradesh",
  AS: "Assam",
  BR: "Bihar",
  CH: "Chandigarh",
  CG: "Chhattisgarh",
  DN: "Dadra and Nagar Haveli and Daman and Diu",
  DL: "Delhi",
  GA: "Goa",
  GJ: "Gujarat",
  HP: "Himachal Pradesh",
  HR: "Haryana",
  JH: "Jharkhand",
  JK: "Jammu and Kashmir",
  KA: "Karnataka",
  KL: "Kerala",
  LA: "Ladakh",
  LD: "Lakshadweep",
  MH: "Maharashtra",
  ML: "Meghalaya",
  MN: "Manipur",
  MP: "Madhya Pradesh",
  MZ: "Mizoram",
  NL: "Nagaland",
  OD: "Odisha",
  PB: "Punjab",
  PY: "Puducherry",
  RJ: "Rajasthan",
  SK: "Sikkim",
  TN: "Tamil Nadu",
  TR: "Tripura",
  TS: "Telangana",
  UK: "Uttarakhand",
  UP: "Uttar Pradesh",
  WB: "West Bengal",
};

export function normalizeStateLookup(stateText) {
  const cleaned = String(stateText || "").trim().toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ");
  if (!cleaned) return null;
  for (const official of INDIAN_STATES_AND_UTS) {
    if (cleaned === official.toLowerCase()) return official;
  }
  if (STATE_ALIASES[cleaned]) return STATE_ALIASES[cleaned];
  const compact = cleaned.replace(/[.,]/g, "");
  if (STATE_ALIASES[compact]) return STATE_ALIASES[compact];
  return null;
}

export function extractExplicitStateFromText(text) {
  if (!text) return null;
  const candidates = [];
  const seen = new Set();
  for (const official of INDIAN_STATES_AND_UTS) {
    const low = official.toLowerCase();
    if (!seen.has(low)) {
      candidates.push(official);
      seen.add(low);
    }
  }
  for (const alias of Object.keys(STATE_ALIASES)) {
    if (alias.length >= 4 && !seen.has(alias)) {
      candidates.push(alias);
      seen.add(alias);
    }
  }
  candidates.sort((a, b) => b.length - a.length);

  for (const phrase of candidates) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, "i");
    const m = text.match(re);
    if (m) return m[0].trim();
  }
  return null;
}

export function getUdyamStateHint(udyamNumber) {
  if (!udyamNumber) return null;
  const m = String(udyamNumber).trim().match(/^UDYAM[-/\s]([A-Z]{2})[-/\s]\d{2}[-/\s]\d{7}$/i);
  if (!m) return null;
  return UDYAM_STATE_CODES[m[1].toUpperCase()] || null;
}

export const INDIAN_STATES = INDIAN_STATES_AND_UTS;

export function formatIndiaPhoneIntl(phoneRaw) {
  const digits = String(phoneRaw || "").replace(/\D/g, "");
  if (!digits) return "";
  let ten = digits;
  if (digits.length === 12 && digits.startsWith("91")) ten = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) ten = digits.slice(1);
  if (ten.length === 10) return `+91${ten}`;
  return digits.startsWith("91") ? `+${digits}` : `+91${digits}`;
}
