"""Indian States, Union Territories, Udyam state codes (informational only),
and PIN code utilities.

IMPORTANT: Nothing in this module is ever used to fabricate or silently guess
missing business information. It is strictly used for validation and optional
UI autocomplete / informational hints.
"""

from __future__ import annotations

# All 28 States and 8 Union Territories of India (official English names)
INDIAN_STATES_AND_UTS: list[str] = [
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
]

# Common historical / alternate spellings seen on Indian certificates -> canonical official name
STATE_ALIASES: dict[str, str] = {
    "nct of delhi": "Delhi",
    "new delhi": "Delhi",
    "delhi": "Delhi",
    "orissa": "Odisha",
    "pondicherry": "Puducherry",
    "uttaranchal": "Uttarakhand",
    "jammu & kashmir": "Jammu and Kashmir",
    "jammu and kashmir": "Jammu and Kashmir",
    "andaman & nicobar islands": "Andaman and Nicobar Islands",
    "andaman & nicobar": "Andaman and Nicobar Islands",
    "dadra & nagar haveli": "Dadra and Nagar Haveli and Daman and Diu",
    "daman & diu": "Dadra and Nagar Haveli and Daman and Diu",
    "dnh and dd": "Dadra and Nagar Haveli and Daman and Diu",
    "tamilnadu": "Tamil Nadu",
    "tamil nadu": "Tamil Nadu",
    "uttar pradesh": "Uttar Pradesh",
    "west bengal": "West Bengal",
    "madhya pradesh": "Madhya Pradesh",
    "himachal pradesh": "Himachal Pradesh",
    "arunachal pradesh": "Arunachal Pradesh",
    "andhra pradesh": "Andhra Pradesh",
}

# Official Udyam 2-letter state codes (Ministry of MSME) — used ONLY for informational hints,
# NEVER to auto-fill or fabricate missing address/state fields.
UDYAM_STATE_CODES: dict[str, str] = {
    "AN": "Andaman and Nicobar Islands",
    "AP": "Andhra Pradesh",
    "AR": "Arunachal Pradesh",
    "AS": "Assam",
    "BR": "Bihar",
    "CH": "Chandigarh",
    "CG": "Chhattisgarh",
    "DN": "Dadra and Nagar Haveli and Daman and Diu",
    "DL": "Delhi",
    "GA": "Goa",
    "GJ": "Gujarat",
    "HP": "Himachal Pradesh",
    "HR": "Haryana",
    "JH": "Jharkhand",
    "JK": "Jammu and Kashmir",
    "KA": "Karnataka",
    "KL": "Kerala",
    "LA": "Ladakh",
    "LD": "Lakshadweep",
    "MH": "Maharashtra",
    "ML": "Meghalaya",
    "MN": "Manipur",
    "MP": "Madhya Pradesh",
    "MZ": "Mizoram",
    "NL": "Nagaland",
    "OD": "Odisha",
    "PB": "Punjab",
    "PY": "Puducherry",
    "RJ": "Rajasthan",
    "SK": "Sikkim",
    "TN": "Tamil Nadu",
    "TR": "Tripura",
    "TS": "Telangana",
    "UK": "Uttarakhand",
    "UP": "Uttar Pradesh",
    "WB": "West Bengal",
}


def normalize_state_lookup(state_text: str) -> str | None:
    """Return canonical Indian State/UT name if recognized, else None.

    Preserves the original text untouched when storing profile data; this is
    strictly for validation and normalization lookup.
    """
    cleaned = " ".join(state_text.strip().lower().replace("&", "and").split())
    if not cleaned:
        return None

    # Direct match against official list
    for official in INDIAN_STATES_AND_UTS:
        if cleaned == official.lower():
            return official

    # Alias map
    if cleaned in STATE_ALIASES:
        return STATE_ALIASES[cleaned]

    # Common punctuation spacing variations (e.g. "JAMMU AND KASHMIR", "A & N ISLANDS")
    compact = cleaned.replace(".", "").replace(",", "")
    if compact in STATE_ALIASES:
        return STATE_ALIASES[compact]

    # Partial match for multi-word states/UTs when clearly stated (e.g., "STATE: BIHAR")
    for alias, canonical in sorted(STATE_ALIASES.items(), key=lambda kv: -len(kv[0])):
        if len(alias) >= 4 and compact == alias:
            return canonical

    return None


def extract_explicit_state_from_text(text: str) -> str | None:
    """Find an Indian state/UT explicitly written in text (longest match first).

    Returns the exact matched phrase as written in `text` (preserving original
    spelling/casing from the certificate) rather than altering it.
    """
    if not text:
        return None

    # Build candidate phrases ordered longest-first to avoid substring shadowing
    candidates: list[tuple[str, str]] = []
    seen: set[str] = set()
    for official in INDIAN_STATES_AND_UTS:
        low = official.lower()
        if low not in seen:
            candidates.append((official, official))
            seen.add(low)
    for alias, official in STATE_ALIASES.items():
        if len(alias) >= 4 and alias not in seen:
            candidates.append((alias, official))
            seen.add(alias)

    candidates.sort(key=lambda item: -len(item[0]))

    import re

    for phrase, _canonical in candidates:
        pattern = r"(?<![A-Za-z])" + re.escape(phrase) + r"(?![A-Za-z])"
        m = re.search(pattern, text, flags=re.IGNORECASE)
        if m:
            # Return the exact substring from the source document
            return m.group(0).strip()

    return None


def get_udyam_state_hint(udyam_number: str) -> str | None:
    """Return informational state name corresponding to the 2-letter code in a
    Udyam Registration Number (e.g., UDYAM-BR-10-0012345 -> 'Bihar').

    Used ONLY as a non-authoritative UI hint when state is missing — never
    silently filled into the business profile.
    """
    import re

    if not udyam_number:
        return None
    m = re.match(r"^\s*UDYAM[-/\s]([A-Z]{2})[-/\s]\d{2}[-/\s]\d{7}\s*$", udyam_number, flags=re.IGNORECASE)
    if not m:
        return None
    code = m.group(1).upper()
    return UDYAM_STATE_CODES.get(code)
