"""Read-only Udyam / MSME Certificate PDF Extractor for India.

Design guarantees:
1. NEVER modifies the original PDF (reads raw bytes, computes SHA-256).
2. NEVER fabricates or guesses missing information.
3. Extracts exact business name, Udyam Registration Number, proprietor name,
   official address (plus street, city/district, state, PIN code), mobile number
   (if present), business activity, website/email (if explicitly present), and
   other relevant registration details.
4. Handles English and Hindi/English bilingual Udyam certificates, key-value
   layouts, and tabular MSME/Udyam forms.
"""

from __future__ import annotations

import hashlib
import io
import re
from pathlib import Path
from typing import Any

from .india_geo import extract_explicit_state_from_text, normalize_state_lookup
from .models import ExtractedDocument

# Matches bilingual Devanagari characters and decorative separators
_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F\u0964\u0965]+")
_BULLET_OR_NUM_PREFIX_RE = re.compile(r"^\s*(?:[\d]{1,2}\s*[.)\-:]\s*|[•●▪■\-–—]\s*)+")

# Known certificate boilerplate headers/footers that must never be mistaken for business fields
_BOILERPLATE_PATTERNS = [
    r"^government\s+of\s+india$",
    r"^ministry\s+of\s+micro,?\s+small\s+and\s+medium\s+enterprises$",
    r"^udyam\s+registration\s+certificate$",
    r"^certificate\s+of\s+registration$",
    r"^msme\s+registration\s+certificate$",
    r"^udyam\s+registration\s+number$",
    r"^date\s+of\s+ printing\b",
    r"^helpdesk\b",
    r"^www\.udyamregistration\.gov\.in$",
]

# Labels that mark the start of a new section/field (used to stop multi-line value capture)
_FIELD_HEADER_TOKENS = [
    r"udyam\s+registration\s+number",
    r"udyam\s+no\.?",
    r"name\s+of\s+(?:the\s+)?enterprise",
    r"enterprise\s+name",
    r"business\s+name",
    r"name\s+of\s+(?:proprietor|proprietary\s+concern|owner|entrepreneur|applicant|promoter|partner(?:s)?|karta|director)",
    r"proprietor(?:'s)?\s+name",
    r"owner(?:'s)?\s+name",
    r"applicant(?:'s)?\s+name",
    r"official\s+address(?:\s+of\s+(?:the\s+)?enterprise)?",
    r"address\s+of\s+(?:the\s+)?enterprise",
    r"business\s+address",
    r"registered\s+office\s+address",
    r"office\s+address",
    r"flat\s*/?\s*block\s*no\.?",
    r"name\s+of\s+premises",
    r"road\s*/?\s*street\s*/?\s*lane",
    r"village\s*/?\s*town",
    r"city(?:\s*/\s*district)?",
    r"district",
    r"state",
    r"pin\s*code",
    r"pin\b",
    r"mobile(?:\s*(?:no\.?|number))?",
    r"phone(?:\s*(?:no\.?|number))?",
    r"contact\s*(?:no\.?|number)?",
    r"telephone",
    r"e-?mail(?:\s*(?:id|address))?",
    r"website",
    r"type\s+of\s+enterprise",
    r"enterprise\s+type",
    r"enterprise\s+classification",
    r"constitution(?:\s+of\s+(?:the\s+)?enterprise)?",
    r"date\s+of\s+incorporation",
    r"date\s+of\s+commencement",
    r"date\s+of\s+udyam\s+registration",
    r"udyam\s+registration\s+date",
    r"date\s+of\s+registration",
    r"major\s+activity",
    r"business\s+activity",
    r"nature\s+of\s+business",
    r"nic\s*2\s*digit",
    r"nic\s*5\s*digit",
    r"national\s+industry\s+classification",
    r"dic\b",
    r"district\s+industries\s+centre",
    r"msme-?\s*di\b",
    r"investing\s+agency",
    r"date\s+of\s+certification",
    r"date\s+of\s+printing",
    r"social\s+category",
    r"gender",
    r"number\s+of\s+persons?\s+employed",
    r"enterprises?\s+type",
    r"s\.?\s*no\.?",
]

# Strict Udyam Registration Number pattern: UDYAM-XX-00-0000000
UDYAM_NUMBER_RE = re.compile(
    r"\bUDYAM\s*[-/]\s*([A-Z]{2})\s*[-/]\s*(\d{2})\s*[-/]\s*(\d{7})\b",
    flags=re.IGNORECASE,
)


def compute_sha256(data: bytes) -> str:
    """Compute SHA-256 hex digest of raw file bytes."""
    return hashlib.sha256(data).hexdigest()


def _strip_devanagari(text: str) -> str:
    """Remove Devanagari script characters (and stray bilingual slashes left behind)
    while preserving normal English text like 'PROPRIETOR / PROMOTER' untouched.
    """
    if not _DEVANAGARI_RE.search(text):
        cleaned = re.sub(r"\s{2,}", " ", text)
        return cleaned.strip(" \t:-|")
    cleaned = _DEVANAGARI_RE.sub(" ", text)
    cleaned = re.sub(r"(?:^|\s)/\s*(?=/|\s|$|:)", " ", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    return cleaned.strip(" \t:-|")


def _clean_line(line: str) -> str:
    """Clean a single line extracted from a PDF while preserving exact English text."""
    line = line.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    line = re.sub(r"[ \t]+", " ", line).strip()
    return line


def _is_boilerplate(text: str) -> bool:
    low = _strip_devanagari(text).strip(" :.-").lower()
    if not low:
        return True
    return any(re.match(pat, low) for pat in _BOILERPLATE_PATTERNS)


def _looks_like_field_header(line: str) -> bool:
    """Return True if a line begins with a known certificate field label."""
    eng = _strip_devanagari(_BULLET_OR_NUM_PREFIX_RE.sub("", line)).lower()
    if not eng:
        return False
    for token in _FIELD_HEADER_TOKENS:
        if re.match(r"^(?:" + token + r")\s*(?:[:\-]|$)", eng):
            return True
    return False


def _normalize_udyam_number(raw: str) -> str:
    m = UDYAM_NUMBER_RE.search(raw)
    if not m:
        return ""
    return f"UDYAM-{m.group(1).upper()}-{m.group(2)}-{m.group(3)}"


def _extract_text_pymupdf(data: bytes) -> tuple[str, int]:
    import pymupdf

    doc = pymupdf.open(stream=data, filetype="pdf")
    try:
        page_count = len(doc)
        pages_text: list[str] = []
        for page in doc:
            # Sort text blocks top-to-bottom, left-to-right for better reading order on official certificates
            txt = page.get_text("text", sort=True)
            if txt.strip():
                pages_text.append(txt)
        return "\n".join(pages_text), page_count
    finally:
        doc.close()


def _extract_text_and_tables_pdfplumber(data: bytes) -> tuple[str, list[list[list[str]]], int]:
    import pdfplumber

    all_text: list[str] = []
    all_tables: list[list[list[str]]] = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        page_count = len(pdf.pages)
        for page in pdf.pages:
            txt = page.extract_text(layout=False) or ""
            if txt.strip():
                all_text.append(txt)
            tables = page.extract_tables() or []
            for tbl in tables:
                cleaned_tbl = [
                    [(_clean_line(str(cell)) if cell is not None else "") for cell in row]
                    for row in tbl
                    if any(cell and str(cell).strip() for cell in row)
                ]
                if cleaned_tbl:
                    all_tables.append(cleaned_tbl)
    return "\n".join(all_text), all_tables, page_count


def _extract_text_pypdf(data: bytes) -> tuple[str, int]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts: list[str] = []
    for page in reader.pages:
        txt = page.extract_text() or ""
        if txt.strip():
            parts.append(txt)
    return "\n".join(parts), len(reader.pages)


def _build_kv_from_tables(tables: list[list[list[str]]]) -> dict[str, str]:
    """Extract key-value pairs from PDF tables."""
    kv: dict[str, str] = {}
    for tbl in tables:
        for row in tbl:
            cells = [_clean_line(c) for c in row if _clean_line(c)]
            if len(cells) >= 2:
                key = _strip_devanagari(cells[0]).strip(" :-").lower()
                val = _strip_devanagari(" ".join(cells[1:])).strip(" :-")
                if key and val and len(key) <= 65 and key not in kv:
                    kv[key] = val
    return kv


def _extract_labeled_value(
    lines: list[str],
    label_patterns: list[str],
    table_kv: dict[str, str],
    *,
    allow_multiline: bool = False,
    max_lines: int = 3,
) -> str:
    """Find value associated with any of `label_patterns` in table_kv or text lines.

    Supports:
    - Same-line colon/dash separation: "NAME OF ENTERPRISE: ABC TRADERS"
    - Bilingual labels: "उद्यम का नाम / NAME OF ENTERPRISE : ABC TRADERS"
    - Next-line values:
        NAME OF ENTERPRISE
        ABC TRADERS
    - Tabular key-value pairs
    """
    # 1. Check extracted table key-value pairs first
    for pat in label_patterns:
        for k, v in table_kv.items():
            if re.fullmatch(pat, k, flags=re.IGNORECASE):
                val = _clean_extracted_value(v)
                if val and not _is_boilerplate(val):
                    return val

    # 2. Scan text lines
    combined = "|".join(f"(?:{p})" for p in label_patterns)
    inline_re = re.compile(
        r"^\s*(?:[\d]{1,2}\s*[.)\-:]\s*)?(?:" + combined + r")\s*[:\-–—]\s*(.+)$",
        flags=re.IGNORECASE,
    )
    standalone_re = re.compile(
        r"^\s*(?:[\d]{1,2}\s*[.)\-:]\s*)?(?:" + combined + r")\s*[:\-–—]?\s*$",
        flags=re.IGNORECASE,
    )
    inline_nospace_re = re.compile(
        r"^\s*(?:[\d]{1,2}\s*[.)\-:]\s*)?(?:" + combined + r")\s*[:\-–—]\s*$",
        flags=re.IGNORECASE,
    )

    for i, raw_line in enumerate(lines):
        eng_line = _strip_devanagari(raw_line)
        if not eng_line:
            continue

        # Case A: Label and value on same line
        m = inline_re.match(eng_line)
        if m:
            val = _clean_extracted_value(m.group(1))
            if val and not _is_boilerplate(val) and not re.fullmatch(combined, val, flags=re.IGNORECASE):
                return val

        # Case B: Standalone label line, value on following line(s)
        if standalone_re.match(eng_line) or inline_nospace_re.match(eng_line):
            collected: list[str] = []
            for j in range(i + 1, min(len(lines), i + 1 + max_lines)):
                next_raw = lines[j]
                next_eng = _strip_devanagari(next_raw)
                if not next_eng:
                    if collected:
                        break
                    continue
                if _is_boilerplate(next_eng):
                    continue
                if _looks_like_field_header(next_eng):
                    break
                cleaned_next = _clean_extracted_value(next_eng)
                if not cleaned_next:
                    continue
                collected.append(cleaned_next)
                if not allow_multiline:
                    break
                # If this line already ends with a 6-digit PIN code or contains state+pin, stop
                if re.search(r"\b[1-9]\d{5}\b", cleaned_next):
                    break
            if collected:
                return ", ".join(collected) if allow_multiline else collected[0]

    return ""


def _clean_extracted_value(val: str) -> str:
    """Trim stray punctuation and bilingual artifacts without altering original wording."""
    val = _strip_devanagari(val)
    val = val.strip(" \t:-|•●")
    val = re.sub(r"\s{2,}", " ", val)
    return val.strip()


def _extract_udyam_number(raw_text: str, lines: list[str], table_kv: dict[str, str]) -> str:
    """Extract Udyam Registration Number strictly from document text or tables."""
    # 1. Direct strict regex across entire document text (highest precision)
    m = UDYAM_NUMBER_RE.search(raw_text)
    if m:
        return f"UDYAM-{m.group(1).upper()}-{m.group(2)}-{m.group(3)}"

    # 2. Check table_kv for labeled Udyam registration number
    for k, v in table_kv.items():
        if re.search(r"udyam\s*registration\s*(?:no|number)|udyam\s*no", k, flags=re.IGNORECASE):
            norm = _normalize_udyam_number(v)
            if norm:
                return norm
            # Preserve explicit value if certificate uses a slightly different official ID format
            cleaned = _clean_extracted_value(v)
            if cleaned and len(cleaned) >= 8:
                return cleaned

    # 3. Check labeled line
    labeled = _extract_labeled_value(
        lines,
        [
            r"udyam\s+registration\s+number",
            r"udyam\s+registration\s+no\.?",
            r"udyam\s+no\.?",
        ],
        table_kv,
    )
    if labeled:
        norm = _normalize_udyam_number(labeled)
        if norm:
            return norm
        cleaned = _clean_extracted_value(labeled)
        if cleaned and len(cleaned) >= 8:
            return cleaned

    return ""


def _extract_enterprise_name(lines: list[str], table_kv: dict[str, str]) -> str:
    return _extract_labeled_value(
        lines,
        [
            r"name\s+of\s+(?:the\s+)?enterprise",
            r"enterprise\s+name",
            r"name\s+of\s+(?:the\s+)?business",
            r"legal\s+name\s+of\s+(?:the\s+)?enterprise",
            r"legal\s+business\s+name",
            r"business\s+name",
        ],
        table_kv,
        allow_multiline=False,
    )


def _extract_proprietor_name(lines: list[str], table_kv: dict[str, str]) -> str:
    return _extract_labeled_value(
        lines,
        [
            r"name\s+of\s+proprietor(?:\s*/?\s*promoter)?",
            r"name\s+of\s+(?:the\s+)?proprietary\s+concern",
            r"proprietor(?:'s)?\s+name",
            r"owner(?:'s)?\s+name",
            r"name\s+of\s+(?:the\s+)?owner",
            r"name\s+of\s+(?:the\s+)?entrepreneur",
            r"name\s+of\s+(?:the\s+)?applicant",
            r"name\s+of\s+(?:the\s+)?promoter",
            r"name\s+of\s+promoter\s*/?\s*partner(?:s)?(?:\s*/?\s*director(?:s)?)?",
            r"name\s+of\s+(?:the\s+)?karta",
        ],
        table_kv,
        allow_multiline=False,
    )


def _parse_address_components(
    full_address: str,
    structured_parts: dict[str, str],
    udyam_number: str,
) -> dict[str, str]:
    """Split address into address_line, city_district, state, pin_code without
    inventing or fabricating missing parts.
    """
    result = {
        "business_address": "",
        "address_line": "",
        "city_district": "",
        "state": "",
        "pin_code": "",
    }

    # 1. Extract explicit PIN code if available from structured field or full address
    pin = structured_parts.get("pin_code", "").strip()
    if not pin:
        pin_match = re.search(r"\b([1-9]\d{5})\b", full_address)
        if pin_match:
            pin = pin_match.group(1)
    result["pin_code"] = pin

    # 2. Extract explicit State if available from structured field or full address
    state = structured_parts.get("state", "").strip()
    if state:
        state = _clean_extracted_value(state)
    elif full_address:
        state = extract_explicit_state_from_text(full_address) or ""
    result["state"] = state

    # 3. Extract explicit City / District if available from structured field or address tail
    city = structured_parts.get("city_district", "").strip()
    if city:
        city = _clean_extracted_value(city)
    elif full_address:
        # Pattern common in official Udyam certificates:
        # "..., PATNA, BIHAR - 800001" or "..., NEW DELHI, DELHI - 110024"
        addr_no_pin = full_address
        if pin:
            addr_no_pin = re.sub(r"[\-–—,\s]*\b" + re.escape(pin) + r"\b", "", addr_no_pin).strip(" ,-")
        if state:
            # Find state at end of address and take the comma-separated segment before it as city/district
            state_re = re.compile(r",?\s*" + re.escape(state) + r"\s*$", flags=re.IGNORECASE)
            m_state = state_re.search(addr_no_pin)
            if m_state:
                before_state = addr_no_pin[: m_state.start()].strip(" ,-")
                if "," in before_state:
                    parts = [p.strip() for p in before_state.split(",") if p.strip()]
                    if parts:
                        # Last segment before state is typically City/District (or Town)
                        candidate_city = parts[-1]
                        # Avoid treating very long street phrases as city
                        if len(candidate_city) <= 40:
                            city = candidate_city
        elif "," in addr_no_pin:
            parts = [p.strip() for p in addr_no_pin.split(",") if p.strip()]
            if len(parts) >= 2:
                # Last segment might be "PATNA, BIHAR"
                last = parts[-1]
                if len(last) <= 40 and normalize_state_lookup(parts[-2]):
                    city = parts[-2]

    result["city_district"] = city

    # 4. Address line (street / premises / locality)
    street_parts = [
        structured_parts.get("flat_block", "").strip(),
        structured_parts.get("premises", "").strip(),
        structured_parts.get("road_street", "").strip(),
        structured_parts.get("village_town", "").strip(),
    ]
    street_parts = [p for p in street_parts if p]
    if street_parts:
        result["address_line"] = ", ".join(street_parts)
    elif full_address:
        # Strip trailing city/state/pin from full_address to get street line when clearly separable
        rem = full_address
        if pin:
            rem = re.sub(r"[\-–—,\s]*\b" + re.escape(pin) + r"\b", "", rem).strip(" ,-")
        if state:
            rem = re.sub(r",?\s*" + re.escape(state) + r"\s*$", "", rem, flags=re.IGNORECASE).strip(" ,-")
        if city and rem.lower().endswith(city.lower()):
            rem = rem[: len(rem) - len(city)].strip(" ,-")
        # Only separate address_line if something remains and looks distinct from city/state
        if rem and rem.lower() not in {city.lower(), state.lower()}:
            result["address_line"] = rem

    # 5. Construct or preserve full business_address
    if full_address:
        result["business_address"] = full_address
    else:
        assembled = [
            p
            for p in [result["address_line"], result["city_district"], result["state"]]
            if p
        ]
        full_str = ", ".join(assembled)
        if full_str and result["pin_code"]:
            full_str = f"{full_str} - {result['pin_code']}"
        result["business_address"] = full_str

    # Keep udyam_number unused silently? We can avoid unused arg warning cleanly
    _ = udyam_number
    return result


def _extract_address(lines: list[str], table_kv: dict[str, str], udyam_number: str) -> dict[str, str]:
    """Extract official address and subfields from Udyam/MSME certificate."""
    structured_parts: dict[str, str] = {
        "flat_block": _extract_labeled_value(
            lines,
            [r"flat\s*/?\s*block\s*no\.?", r"house\s*no\.?", r"door\s*no\.?", r"building\s*no\.?"],
            table_kv,
        ),
        "premises": _extract_labeled_value(
            lines,
            [r"name\s+of\s+premises(?:\s*/?\s*building)?", r"building\s*name"],
            table_kv,
        ),
        "road_street": _extract_labeled_value(
            lines,
            [r"road\s*/?\s*street\s*/?\s*lane", r"street(?:\s+address)?", r"address\s*line\s*1", r"address\s*line\s*2"],
            table_kv,
        ),
        "village_town": _extract_labeled_value(
            lines,
            [r"village\s*/?\s*town", r"locality", r"area"],
            table_kv,
        ),
        "city_district": _extract_labeled_value(
            lines,
            [r"city\s*/\s*district", r"city(?:\s+name)?", r"district(?:\s+name)?"],
            table_kv,
        ),
        "state": _extract_labeled_value(
            lines,
            [r"state(?:\s+name)?"],
            table_kv,
        ),
        "pin_code": _extract_labeled_value(
            lines,
            [r"pin\s*code", r"postal\s*code", r"\bpin\b"],
            table_kv,
        ),
    }

    # Clean numeric PIN code if extracted with extra words
    if structured_parts["pin_code"]:
        pm = re.search(r"\b([1-9]\d{5})\b", structured_parts["pin_code"])
        structured_parts["pin_code"] = pm.group(1) if pm else ""

    # If City and District both exist separately in table_kv and differ, prefer City or combine cleanly
    explicit_district = _extract_labeled_value(lines, [r"district(?:\s+name)?"], table_kv)
    explicit_city = _extract_labeled_value(lines, [r"city(?:\s+name)?"], table_kv)
    if explicit_city and explicit_district and explicit_city.lower() != explicit_district.lower():
        structured_parts["city_district"] = explicit_city
    elif explicit_district and not structured_parts["city_district"]:
        structured_parts["city_district"] = explicit_district

    # Extract explicit official address block
    full_address = _extract_labeled_value(
        lines,
        [
            r"official\s+address\s+of\s+(?:the\s+)?enterprise",
            r"address\s+of\s+(?:the\s+)?enterprise",
            r"registered\s+office\s+address",
            r"official\s+address",
            r"business\s+address",
            r"enterprise\s+address",
            r"address",
        ],
        table_kv,
        allow_multiline=True,
        max_lines=4,
    )

    # Fallback: if no explicit full address label matched, but structured address fields did match
    if not full_address and any(structured_parts.values()):
        parts = [
            structured_parts["flat_block"],
            structured_parts["premises"],
            structured_parts["road_street"],
            structured_parts["village_town"],
            structured_parts["city_district"],
            structured_parts["state"],
        ]
        parts = [p for p in parts if p]
        full_address = ", ".join(parts)
        if full_address and structured_parts["pin_code"]:
            full_address = f"{full_address} - {structured_parts['pin_code']}"

    return _parse_address_components(full_address, structured_parts, udyam_number)


def _extract_mobile_number(lines: list[str], table_kv: dict[str, str]) -> str:
    """Extract genuine mobile/phone number ONLY if explicitly labeled/present in PDF."""
    raw_mobile = _extract_labeled_value(
        lines,
        [
            r"mobile\s*(?:no\.?|number)?",
            r"mob\.?\s*(?:no\.?|number)?",
            r"phone\s*(?:no\.?|number)?",
            r"contact\s*(?:no\.?|number)?(?:\s+of\s+enterprise)?",
            r"telephone(?:\s*(?:no\.?|number))?",
        ],
        table_kv,
    )
    if not raw_mobile:
        return ""

    # Match genuine Indian mobile number (10 digits starting with 6-9, optional +91 / 0 prefix)
    # or valid STD landline number clearly labeled as phone
    m = re.search(r"(?:\+?91[\-\s]?)?([6-9]\d{9})\b", re.sub(r"[\(\)\s\-]+", "", raw_mobile))
    if m:
        return m.group(1)

    # Check original raw text for +91 spaced format like "+91 98765 43210"
    m_spaced = re.search(r"(?:\+?91[\-\s]+)?([6-9]\d{4}[\-\s]?\d{5})\b", raw_mobile)
    if m_spaced:
        return re.sub(r"[\-\s]+", "", m_spaced.group(1))

    # If there is an explicit 10-digit or +91 number or valid STD phone number, return cleaned digits
    m_gen = re.search(r"\+?\d[\d\-\s]{8,15}\d", raw_mobile)
    if m_gen:
        return m_gen.group(0).strip()

    return ""


def _extract_website(raw_text: str, lines: list[str], table_kv: dict[str, str]) -> str:
    """Extract business website ONLY if explicitly present on the certificate."""
    labeled = _extract_labeled_value(
        lines,
        [r"website(?:\s+url)?", r"official\s+website", r"web\s*site"],
        table_kv,
    )
    if labeled:
        m = re.search(r"https?://[^\s,;]+|www\.[^\s,;]+", labeled, flags=re.IGNORECASE)
        if m:
            url = m.group(0).rstrip(".,;)")
            # Never return the government portal's own URL as the business's website
            if "udyamregistration.gov.in" not in url.lower() and "msme.gov.in" not in url.lower():
                return url

    # Check for explicit non-government URLs in the text if labeled near website
    for m in re.finditer(r"https?://[^\s,;)]+", raw_text, flags=re.IGNORECASE):
        url = m.group(0).rstrip(".,;)")
        low = url.lower()
        if any(gov in low for gov in ("udyamregistration.gov.in", "msme.gov.in", "dic.gov.in", "india.gov.in")):
            continue
        return url

    return ""


def _extract_email(lines: list[str], table_kv: dict[str, str]) -> str:
    raw_email = _extract_labeled_value(
        lines,
        [r"official\s+e-?mail(?:\s*(?:id|address))?", r"e-?mail(?:\s*(?:id|address))?"],
        table_kv,
    )
    if raw_email:
        m = re.search(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", raw_email)
        if m:
            return m.group(0)
    return ""


def _extract_enterprise_type(lines: list[str], table_kv: dict[str, str]) -> str:
    val = _extract_labeled_value(
        lines,
        [
            r"type\s+of\s+enterprise",
            r"enterprise\s+classification",
            r"enterprise\s+type",
            r"classification",
        ],
        table_kv,
    )
    if val:
        m = re.search(r"\b(MICRO|SMALL|MEDIUM)\b", val, flags=re.IGNORECASE)
        if m:
            return m.group(1).upper()
        return val
    return ""


def _extract_constitution(lines: list[str], table_kv: dict[str, str]) -> str:
    val = _extract_labeled_value(
        lines,
        [
            r"constitution(?:\s+of\s+(?:the\s+)?enterprise)?",
            r"type\s+of\s+organisation",
            r"type\s+of\s+organization",
            r"organisation\s+type",
            r"organization\s+type",
            r"ownership\s+type",
        ],
        table_kv,
    )
    return val


def _extract_date(lines: list[str], table_kv: dict[str, str], patterns: list[str]) -> str:
    val = _extract_labeled_value(lines, patterns, table_kv)
    if not val:
        return ""
    m = re.search(r"\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b", val)
    return m.group(1) if m else val


def _extract_activity_fields(
    lines: list[str],
    table_kv: dict[str, str],
) -> tuple[str, str, str, str]:
    """Return (business_activity, major_activity, nic_2_digit, nic_5_digit)."""
    major_activity = _extract_labeled_value(
        lines,
        [r"major\s+activity(?:\s+in\s+udyam)?"],
        table_kv,
    )
    nic_2 = _extract_labeled_value(
        lines,
        [r"nic\s*2\s*digit", r"nic\s*2\s*digit\s*activity"],
        table_kv,
    )
    nic_5 = _extract_labeled_value(
        lines,
        [r"nic\s*5\s*digit", r"nic\s*5\s*digit\s*activity"],
        table_kv,
    )
    explicit_activity = _extract_labeled_value(
        lines,
        [r"business\s+activity", r"nature\s+of\s+business(?:\s*/\s*activity)?", r"activity"],
        table_kv,
    )

    # Build a faithful business_activity strictly from explicitly printed activity lines
    activity_parts: list[str] = []
    if explicit_activity:
        activity_parts.append(explicit_activity)
    else:
        if major_activity:
            activity_parts.append(major_activity)
        if nic_5:
            activity_parts.append(f"NIC 5-Digit: {nic_5}")
        elif nic_2:
            activity_parts.append(f"NIC 2-Digit: {nic_2}")

    business_activity = " | ".join(activity_parts)
    return business_activity, major_activity, nic_2, nic_5


def extract_udyam_from_text(
    raw_text: str,
    tables: list[list[list[str]]] | None = None,
) -> tuple[dict[str, str], list[str]]:
    """Parse Udyam/MSME fields from already-extracted text and optional tables.

    Returns (extracted_fields, extraction_notes). Never fabricates missing data.
    """
    lines = [_clean_line(ln) for ln in raw_text.splitlines() if _clean_line(ln)]
    table_kv = _build_kv_from_tables(tables or [])
    notes: list[str] = []

    udyam_number = _extract_udyam_number(raw_text, lines, table_kv)
    business_name = _extract_enterprise_name(lines, table_kv)
    proprietor_name = _extract_proprietor_name(lines, table_kv)
    address_data = _extract_address(lines, table_kv, udyam_number)
    mobile_number = _extract_mobile_number(lines, table_kv)
    website = _extract_website(raw_text, lines, table_kv)
    official_email = _extract_email(lines, table_kv)
    business_activity, major_activity, nic_2, nic_5 = _extract_activity_fields(lines, table_kv)
    enterprise_type = _extract_enterprise_type(lines, table_kv)
    constitution = _extract_constitution(lines, table_kv)
    date_of_incorporation = _extract_date(
        lines, table_kv, [r"date\s+of\s+incorporation"]
    )
    date_of_commencement = _extract_date(
        lines,
        table_kv,
        [
            r"date\s+of\s+commencement\s+of\s+production\s*/?\s*business",
            r"date\s+of\s+commencement(?:\s+of\s+business)?",
        ],
    )
    date_of_udyam_registration = _extract_date(
        lines,
        table_kv,
        [
            r"date\s+of\s+udyam\s+registration",
            r"udyam\s+registration\s+date",
            r"date\s+of\s+registration",
        ],
    )
    dic_name = _extract_labeled_value(
        lines,
        [r"dic(?:\s+name)?", r"district\s+industries\s+centre"],
        table_kv,
    )
    msme_di = _extract_labeled_value(
        lines,
        [r"msme-?\s*di(?:\s*/\s*investing\s+agency)?", r"investing\s+agency"],
        table_kv,
    )

    extracted = {
        "business_name": business_name,
        "udyam_registration_number": udyam_number,
        "proprietor_name": proprietor_name,
        "business_activity": business_activity,
        "business_address": address_data["business_address"],
        "address_line": address_data["address_line"],
        "city_district": address_data["city_district"],
        "state": address_data["state"],
        "pin_code": address_data["pin_code"],
        "mobile_number": mobile_number,
        "website": website,
        "official_email": official_email,
        "enterprise_type": enterprise_type,
        "constitution": constitution,
        "date_of_incorporation": date_of_incorporation,
        "date_of_commencement": date_of_commencement,
        "date_of_udyam_registration": date_of_udyam_registration,
        "major_activity": major_activity,
        "nic_2_digit": nic_2,
        "nic_5_digit": nic_5,
        "dic_name": dic_name,
        "msme_di": msme_di,
    }

    # Helpful, honest extraction notes (never fabricating values)
    if not udyam_number:
        notes.append("Udyam Registration Number was not detected automatically; please inspect raw text or enter manually.")
    if not business_name:
        notes.append("Business name was not detected automatically; please enter exact certificate name manually.")
    if not mobile_number:
        notes.append("Mobile number was not printed or detected on this PDF; please add your genuine business phone number manually.")
    if not website:
        notes.append("Business website is not on the Udyam certificate; please add your genuine HTTPS business website manually (never use a fake website).")
    if not address_data["state"] and udyam_number:
        from .india_geo import get_udyam_state_hint

        hint_state = get_udyam_state_hint(udyam_number)
        if hint_state:
            notes.append(
                f"State was not explicitly detected in the address text. Informational hint from Udyam prefix: {hint_state} (verify and enter manually if matching certificate)."
            )

    return extracted, notes


def extract_udyam_from_pdf_bytes(data: bytes, filename: str = "document.pdf") -> ExtractedDocument:
    """Extract structured business information from an in-memory PDF without modifying it."""
    if not data or len(data) < 5 or b"%PDF-" not in data[:1024]:
        raise ValueError("The provided file is not a valid PDF document (missing %PDF- header).")

    sha256 = compute_sha256(data)
    size_bytes = len(data)

    errors: list[str] = []
    pymupdf_text = ""
    pymupdf_pages = 0
    try:
        pymupdf_text, pymupdf_pages = _extract_text_pymupdf(data)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"PyMuPDF error: {exc}")

    plumber_text = ""
    plumber_tables: list[list[list[str]]] = []
    plumber_pages = 0
    try:
        plumber_text, plumber_tables, plumber_pages = _extract_text_and_tables_pdfplumber(data)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"pdfplumber error: {exc}")

    pypdf_text = ""
    pypdf_pages = 0
    if not pymupdf_text.strip() and not plumber_text.strip():
        try:
            pypdf_text, pypdf_pages = _extract_text_pypdf(data)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"pypdf error: {exc}")

    page_count = max(pymupdf_pages, plumber_pages, pypdf_pages)
    raw_text = ""
    engine_used = "none"
    tables_for_parse: list[list[list[str]]] = plumber_tables

    # Choose richest extracted text, and merge table-aware parsing cleanly
    if pymupdf_text.strip() and plumber_text.strip():
        # Prefer PyMuPDF sorted layout for official certificates, but if plumber has more text lines, pick richer
        raw_text = pymupdf_text if len(pymupdf_text.strip()) >= len(plumber_text.strip()) * 0.9 else plumber_text
        engine_used = "pymupdf+pdfplumber"
    elif pymupdf_text.strip():
        raw_text = pymupdf_text
        engine_used = "pymupdf"
    elif plumber_text.strip():
        raw_text = plumber_text
        engine_used = "pdfplumber"
    elif pypdf_text.strip():
        raw_text = pypdf_text
        engine_used = "pypdf"
    else:
        raw_text = ""
        engine_used = "none"

    if page_count == 0 and errors:
        raise ValueError(f"Could not read PDF '{filename}': {'; '.join(errors)}")

    is_scanned = len(raw_text.strip()) < 20
    if is_scanned:
        notes = [
            "This PDF appears to be scanned or image-only (no selectable text layer was detected). "
            "No information was fabricated. Please manually enter or edit your genuine certificate details, "
            "and verify readability yourself before uploading to Meta."
        ]
        extracted = {k: "" for k in (
            "business_name", "udyam_registration_number", "proprietor_name", "business_activity",
            "business_address", "address_line", "city_district", "state", "pin_code",
            "mobile_number", "website", "official_email", "enterprise_type", "constitution",
            "date_of_incorporation", "date_of_commencement", "date_of_udyam_registration",
            "major_activity", "nic_2_digit", "nic_5_digit", "dic_name", "msme_di",
        )}
    else:
        extracted, notes = extract_udyam_from_text(raw_text, tables=tables_for_parse)
        # Cross-check with secondary engine if critical fields were missed
        if (not extracted["udyam_registration_number"] or not extracted["business_name"]) and plumber_text.strip() and raw_text != plumber_text:
            alt_extracted, _ = extract_udyam_from_text(plumber_text, tables=tables_for_parse)
            for k, v in alt_extracted.items():
                if v and not extracted.get(k):
                    extracted[k] = v
        if (not extracted["udyam_registration_number"] or not extracted["business_name"]) and pypdf_text.strip() and raw_text != pypdf_text:
            alt_extracted, _ = extract_udyam_from_text(pypdf_text, tables=tables_for_parse)
            for k, v in alt_extracted.items():
                if v and not extracted.get(k):
                    extracted[k] = v

    return ExtractedDocument(
        filename=filename,
        sha256=sha256,
        size_bytes=size_bytes,
        page_count=page_count,
        text_length=len(raw_text.strip()),
        is_scanned_or_image_only=is_scanned,
        readable=True,
        extracted_fields=extracted,
        extraction_notes=notes,
        raw_text=raw_text,
        engine_used=engine_used,
    )


def extract_udyam_from_pdf_path(pdf_path: str | Path) -> ExtractedDocument:
    """Read an original Udyam/MSME PDF from disk without modifying it."""
    path = Path(pdf_path).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"PDF file not found: {path}")
    if not path.is_file():
        raise ValueError(f"Path is not a regular file: {path}")
    if path.suffix.lower() != ".pdf":
        raise ValueError(f"Expected a .pdf file, got: {path.name}")
    data = path.read_bytes()
    return extract_udyam_from_pdf_bytes(data, filename=path.name)
