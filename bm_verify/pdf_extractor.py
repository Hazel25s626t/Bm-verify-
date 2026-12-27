"""Read-only Udyam / MSME Certificate PDF Extractor for India.

Design guarantees:
1. NEVER modifies the original PDF (reads raw bytes, computes SHA-256).
2. NEVER fabricates or guesses missing information.
3. Extracts exact business name, Udyam Registration Number, proprietor name
   (only if printed), official address (including official Udyam 'OFFICAL ADDRESS'
   table layout, street, city/district, state, PIN), mobile number (if present),
   email (if present), business activity, website (only if explicitly present),
   and other relevant registration details (enterprise type, major activity, NIC,
   incorporation/commencement/Udyam registration dates, DIC, MSME-DFO/DI).
4. Handles official 2025/2026 udyamregistration.gov.in certificates, bilingual
   Hindi/English labels, and key-value/tabular MSME forms.
"""

from __future__ import annotations

import hashlib
import io
import re
from pathlib import Path

from .india_geo import extract_explicit_state_from_text, get_udyam_state_hint, normalize_state_lookup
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
    r"^offical\s+address\s+of\s+enterprise$",
    r"^official\s+address\s+of\s+enterprise$",
    r"^for\s+availing\s+benefit",
    r"^for\s+availing\s+beneft",
    r"^in\s+case\s+of\s+graduation",
    r"^disclaimer\b",
    r"^date\s+of\s+printing\b",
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
    r"name\s+of\s+(?:the\s+)?unit(?:\(s\)|s)?",
    r"name\s+of\s+(?:proprietor|proprietary\s+concern|owner|entrepreneur|applicant|promoter|partner(?:s)?|karta|director)",
    r"proprietor(?:'s)?\s+name",
    r"owner(?:'s)?\s+name",
    r"applicant(?:'s)?\s+name",
    r"official\s+address(?:\s+of\s+(?:the\s+)?enterprise)?",
    r"offical\s+address(?:\s+of\s+(?:the\s+)?enterprise)?",
    r"address\s+of\s+(?:the\s+)?enterprise",
    r"business\s+address",
    r"registered\s+office\s+address",
    r"office\s+address",
    r"flat\s*/?\s*door\s*/?\s*block\s*no\.?",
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
    r"social\s+category",
    r"date\s+of\s+incorporation",
    r"/\s*registration\s+of",
    r"date\s+of\s+commencement",
    r"date\s+of\s+udyam\s+registration",
    r"date\s+of\s+udyam",
    r"udyam\s+registration\s+date",
    r"date\s+of\s+registration",
    r"major\s+activity",
    r"business\s+activity",
    r"nature\s+of\s+business",
    r"national\s+industry",
    r"nic\s*2\s*digit",
    r"nic\s*4\s*digit",
    r"nic\s*5\s*digit",
    r"dic\b",
    r"district\s+industries\s+centre",
    r"msme-?\s*d[i|f][o|]?\b",
    r"investing\s+agency",
    r"date\s+of\s+certification",
    r"date\s+of\s+printing",
    r"gender",
    r"number\s+of\s+persons?\s+employed",
    r"enterprises?\s+type",
    r"s\.?\s*no\.?",
    r"sno\.?",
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
        return cleaned.strip(" \t:|-")
    cleaned = _DEVANAGARI_RE.sub(" ", text)
    cleaned = re.sub(r"(?:^|\s)/\s*(?=/|\s|$|:)", " ", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    return cleaned.strip(" \t:|-")


def _clean_line(line: str) -> str:
    """Clean a single line extracted from a PDF while preserving exact English text."""
    line = line.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    line = re.sub(r"[ \t]+", " ", line).strip()
    return line


def _clean_cell(cell: str) -> str:
    """Collapse internal newlines/whitespace inside a PDF table cell."""
    return _clean_line(re.sub(r"\s*\n\s*", " ", cell or ""))


def _is_boilerplate(text: str) -> bool:
    low = _strip_devanagari(text).strip(" :.-[]").lower()
    if not low:
        return True
    return any(re.match(pat, low) for pat in _BOILERPLATE_PATTERNS)


def _looks_like_field_header(line: str) -> bool:
    """Return True if a line begins with a known certificate field label."""
    eng = _strip_devanagari(_BULLET_OR_NUM_PREFIX_RE.sub("", line)).lower()
    if not eng:
        return False
    for token in _FIELD_HEADER_TOKENS:
        if re.match(r"^(?:" + token + r")\s*(?:[:\-*(]|$)", eng):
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
            txt = page.get_text("text", sort=True)
            if txt.strip():
                pages_text.append(txt)
        return "\n".join(pages_text), page_count
    finally:
        doc.close()


def _extract_visual_rows_pymupdf(data: bytes) -> str:
    """Reconstruct left-to-right visual rows from PyMuPDF block bounding boxes.

    On official 2025/2026 Udyam certificates, left-column labels (e.g. 'MAJOR ACTIVITY',
    'DATE OF UDYAM REGISTRATION', '1. District Industries Centre:') are vertically
    centered against right-column values, so line-sorted text splits them apart.
    Grouping blocks with vertical overlap reconstructs clean 'LABEL | VALUE' rows.
    """
    import pymupdf

    doc = pymupdf.open(stream=data, filetype="pdf")
    try:
        row_lines: list[str] = []
        for page in doc:
            d = page.get_text("dict")
            blocks: list[tuple[float, float, float, str]] = []
            for b in d.get("blocks", []):
                if "lines" not in b:
                    continue
                txt = " ".join(
                    "".join(s.get("text", "") for s in ln.get("spans", []))
                    for ln in b["lines"]
                )
                txt = _clean_line(txt)
                if txt:
                    y0, y1 = float(b["bbox"][1]), float(b["bbox"][3])
                    x0 = float(b["bbox"][0])
                    blocks.append((y0, y1, x0, txt))

            # Group blocks whose vertical spans overlap significantly into visual rows
            blocks.sort(key=lambda item: (item[0], item[2]))
            rows: list[list[tuple[float, float, float, str]]] = []
            for blk in blocks:
                y0, y1, x0, _txt = blk
                placed = False
                for row in rows:
                    ry0 = min(r[0] for r in row)
                    ry1 = max(r[1] for r in row)
                    overlap = min(y1, ry1) - max(y0, ry0)
                    min_h = max(1.0, min(y1 - y0, ry1 - ry0))
                    if overlap >= 0.55 * min_h or abs((y0 + y1) / 2 - (ry0 + ry1) / 2) <= 5.0:
                        row.append(blk)
                        placed = True
                        break
                if not placed:
                    rows.append([blk])

            rows.sort(key=lambda r: min(item[0] for item in r))
            for row in rows:
                row.sort(key=lambda item: item[2])
                row_lines.append(" | ".join(item[3] for item in row))
        return "\n".join(row_lines)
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
                    [(_clean_cell(str(cell)) if cell is not None else "") for cell in row]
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
    """Extract key-value pairs from PDF tables, including 4-column Udyam address tables."""
    kv: dict[str, str] = {}
    for tbl in tables:
        for row in tbl:
            cells = [_clean_cell(c) for c in row if _clean_cell(c)]
            # Handle 4-column key-value pairs like [label1, val1, label2, val2]
            if len(cells) == 4:
                k1 = _strip_devanagari(cells[0]).strip(" :*").lower()
                v1 = _clean_cell(cells[1]).strip(" :-")
                k2 = _strip_devanagari(cells[2]).strip(" :*").lower()
                v2 = _clean_cell(cells[3]).strip(" :-")
                if k1 and v1 and len(k1) <= 50 and k1 not in kv:
                    kv[k1] = v1
                if k2 and v2 and len(k2) <= 50 and k2 not in kv:
                    kv[k2] = v2
            elif len(cells) >= 2:
                key = _strip_devanagari(cells[0]).strip(" :*").lower()
                val = _clean_cell(" ".join(cells[1:])).strip(" :-")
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
    - Same-line wide-space separation (official 2026 Udyam PDF): "NAME OF ENTERPRISE    A J TRADERS"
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
        r"^\s*(?:[\d]{1,2}\s*[.)\-:]\s*)?(?:" + combined + r")\s*[:\-–—*]?\s*$",
        flags=re.IGNORECASE,
    )

    for i, raw_line in enumerate(lines):
        eng_line = _strip_devanagari(raw_line)
        if not eng_line:
            continue

        # Case A: Explicit colon/dash separator on same line
        m = inline_re.match(eng_line)
        if m:
            val = _clean_extracted_value(m.group(1))
            if val and not _is_boilerplate(val) and not re.fullmatch(combined, val, flags=re.IGNORECASE):
                return val

        # Case B: Standalone label line, value on following line(s)
        if standalone_re.match(eng_line):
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
                if cleaned_next.startswith("[For availing"):
                    break
                collected.append(cleaned_next)
                if not allow_multiline:
                    break
                if re.search(r"\b[1-9]\d{5}\b", cleaned_next):
                    break
            if collected:
                return ", ".join(collected) if allow_multiline else collected[0]

        # Case C: Label followed by spaces and inline value on SAME line (official Udyam PDF layout!)
        # e.g., "NAME OF ENTERPRISE   A J TRADERS" or "MAJOR ACTIVITY   TRADING" or "Mobile  9305314868"
        if not re.match(r"^(?:" + combined + r")\s*$", eng_line, flags=re.IGNORECASE):
            m_ws = re.match(
                r"^\s*(?:[\d]{1,2}\s*[.)\-:]\s*)?(?:" + combined + r")\s+(.+)$",
                eng_line,
                flags=re.IGNORECASE,
            )
            if m_ws:
                cand = _clean_extracted_value(m_ws.group(1))
                # Avoid capturing sub-headers or parenthetical annotations like "OF ENTERPRISE"
                if (
                    cand
                    and not _is_boilerplate(cand)
                    and not cand.startswith("[For availing")
                    and not re.match(r"^(?:of\s+enterprise|of\s+the\s+enterprise|\*)$", cand, flags=re.IGNORECASE)
                    and not _looks_like_field_header(cand)
                ):
                    return cand

    return ""


def _clean_extracted_value(val: str) -> str:
    """Trim stray punctuation, embedded newlines, and bilingual artifacts without altering original wording."""
    val = re.sub(r"[\r\n]+", " ", val or "")
    val = _strip_devanagari(val)
    val = val.strip(" \t:|-•●*")
    val = re.sub(r"\s{2,}", " ", val)
    return val.strip()


def _extract_udyam_number(raw_text: str, lines: list[str], table_kv: dict[str, str]) -> str:
    """Extract Udyam Registration Number strictly from document text or tables."""
    m = UDYAM_NUMBER_RE.search(raw_text)
    if m:
        return f"UDYAM-{m.group(1).upper()}-{m.group(2)}-{m.group(3)}"

    for k, v in table_kv.items():
        if re.search(r"udyam\s*registration\s*(?:no|number)|udyam\s*no", k, flags=re.IGNORECASE):
            norm = _normalize_udyam_number(v)
            if norm:
                return norm
            cleaned = _clean_extracted_value(v)
            if cleaned and len(cleaned) >= 8:
                return cleaned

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

    # 1. Explicit PIN code
    pin = structured_parts.get("pin_code", "").strip()
    if not pin:
        pin_match = re.search(r"\b([1-9]\d{5})\b", full_address)
        if pin_match:
            pin = pin_match.group(1)
    result["pin_code"] = pin

    # 2. Explicit State (never confuse 'INDIA' or merge trailing 'District ...')
    state = structured_parts.get("state", "").strip()
    if state:
        # Remove accidental trailing "District ..." / "Pin ..." if text extraction ran columns together
        state = re.split(r"\bDistrict\b|\bPin\b", state, maxsplit=1, flags=re.IGNORECASE)[0]
        state = _clean_extracted_value(state)
    elif full_address:
        state = extract_explicit_state_from_text(full_address) or ""
    if state and state.lower() != "india":
        result["state"] = state

    # 3. Explicit City / District
    city = structured_parts.get("city_district", "").strip()
    if city:
        city = _clean_extracted_value(re.sub(r",?\s*\bPin\b.*$", "", city, flags=re.IGNORECASE))
    elif full_address:
        addr_no_pin = full_address
        if pin:
            addr_no_pin = re.sub(r"[\-–—,\s]*\b" + re.escape(pin) + r"\b", "", addr_no_pin).strip(" ,-")
        if result["state"]:
            state_re = re.compile(r",\s*" + re.escape(result["state"]) + r"\s*$", flags=re.IGNORECASE)
            m_state = state_re.search(addr_no_pin)
            if m_state:
                before_state = addr_no_pin[: m_state.start()].strip(" ,-")
                if "," in before_state:
                    parts = [p.strip() for p in before_state.split(",") if p.strip()]
                    if parts and len(parts[-1]) <= 40:
                        city = parts[-1]
    result["city_district"] = city

    # 4. Street / Premises / Locality / Village / Block
    street_parts: list[str] = []
    seen_street: set[str] = set()
    for key in ("flat_block", "premises", "village_town", "block_name", "road_street"):
        val_part = structured_parts.get(key, "").strip()
        if val_part and val_part.lower() not in ("nil", "na", "n/a"):
            # Dedupe whole components (e.g. Flat=ARA, Block=ARA, Road=ARA -> once)
            if val_part.lower() not in seen_street:
                seen_street.add(val_part.lower())
                street_parts.append(val_part)

    if street_parts:
        result["address_line"] = ", ".join(street_parts)
    elif full_address:
        rem = full_address
        if pin:
            rem = re.sub(r"[\-–—,\s]*\b" + re.escape(pin) + r"\b", "", rem).strip(" ,-")
        if result["state"]:
            rem = re.sub(r",?\s*" + re.escape(result["state"]) + r"\s*$", "", rem, flags=re.IGNORECASE).strip(" ,-")
        if city and rem.lower().endswith(city.lower()):
            rem = rem[: len(rem) - len(city)].strip(" ,-")
        if rem and rem.lower() not in {city.lower(), result["state"].lower()}:
            result["address_line"] = rem

    # 5. Full Official Business Address
    if full_address:
        result["business_address"] = full_address
    else:
        # Build faithful address string strictly from printed address parts
        assembled_parts = [
            p
            for p in [result["address_line"], result["city_district"], result["state"]]
            if p
        ]
        full_str = ", ".join(assembled_parts)
        if full_str and result["pin_code"]:
            full_str = f"{full_str} - {result['pin_code']}"
        result["business_address"] = full_str

    _ = udyam_number
    return result


def _extract_address(
    lines: list[str],
    table_kv: dict[str, str],
    tables: list[list[list[str]]],
    udyam_number: str,
) -> tuple[dict[str, str], str]:
    """Extract official address, subfields, and optional table-extracted email."""
    structured_parts: dict[str, str] = {
        "flat_block": _extract_labeled_value(
            lines,
            [r"flat\s*/?\s*door\s*/?\s*block\s*no\.?", r"flat\s*/?\s*block\s*no\.?", r"house\s*no\.?", r"door\s*no\.?"],
            table_kv,
        ),
        "premises": _extract_labeled_value(
            lines,
            [r"name\s+of\s+premises(?:\s*/?\s*building)?", r"premises\s*/?\s*building", r"building\s*name"],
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
        "block_name": _extract_labeled_value(
            lines,
            [r"\bblock\b"],
            table_kv,
        ),
        "city_district": _extract_labeled_value(
            lines,
            [r"city\s*/\s*district", r"city(?:\s+name)?", r"district(?!\s+industries)(?:\s+name)?"],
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

    # Also inspect 4-column address tables explicitly (official 2025/2026 Udyam portal layout!)
    table_email = ""
    for tbl in tables:
        for row in tbl:
            cells = [_clean_cell(c) for c in row]
            for idx in range(0, len(cells) - 1, 2):
                k = _strip_devanagari(cells[idx]).strip(" :*").lower()
                v = _clean_cell(cells[idx + 1]).strip(" :-")
                if not k or not v:
                    continue
                if re.match(r"^flat\s*/?\s*door\s*/?\s*block|^flat\s*/?\s*block", k) and not structured_parts["flat_block"]:
                    structured_parts["flat_block"] = v
                elif re.match(r"^name\s+of\s+premises|^premises\s*/?\s*building", k) and not structured_parts["premises"]:
                    structured_parts["premises"] = v
                elif re.match(r"^village\s*/?\s*town", k) and not structured_parts["village_town"]:
                    structured_parts["village_town"] = v
                elif k == "block" and not structured_parts["block_name"]:
                    structured_parts["block_name"] = v
                elif re.match(r"^road\s*/?\s*street", k) and not structured_parts["road_street"]:
                    structured_parts["road_street"] = v
                elif k == "city" and not structured_parts["city_district"]:
                    structured_parts["city_district"] = v
                elif k == "state" and not structured_parts["state"]:
                    structured_parts["state"] = v
                elif k == "district":
                    pm = re.search(r"\b([1-9]\d{5})\b", v)
                    if pm and not structured_parts["pin_code"]:
                        structured_parts["pin_code"] = pm.group(1)
                    if not structured_parts["city_district"]:
                        dist_clean = re.sub(r",?\s*\bPin\b.*$", "", v, flags=re.IGNORECASE).strip(" ,-")
                        if dist_clean:
                            structured_parts["city_district"] = dist_clean
                elif k.startswith("email") and not table_email:
                    em = re.search(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", v)
                    if em:
                        table_email = em.group(0)

    # Clean numeric PIN code if extracted with extra words
    if structured_parts["pin_code"]:
        pm = re.search(r"\b([1-9]\d{5})\b", structured_parts["pin_code"])
        structured_parts["pin_code"] = pm.group(1) if pm else ""
    if not structured_parts["pin_code"]:
        for ln in lines:
            pm = re.search(r"\bPin\s*[:\-]?\s*([1-9]\d{5})\b", _strip_devanagari(ln), flags=re.IGNORECASE)
            if pm:
                structured_parts["pin_code"] = pm.group(1)
                break
    if not structured_parts["city_district"]:
        for ln in lines:
            md = re.search(
                r"\bDistrict(?!\s+industries)\s*[:\-]?\s+([A-Za-z][A-Za-z\s]{1,35}?)(?=\s*,?\s*Pin\b|$)",
                _strip_devanagari(ln),
                flags=re.IGNORECASE,
            )
            if md:
                cand = _clean_extracted_value(md.group(1))
                if cand:
                    structured_parts["city_district"] = cand
                    break

    # Clean state if District leaked onto the same line during raw text extraction
    if structured_parts["state"]:
        structured_parts["state"] = re.split(
            r"\bDistrict\b|\bPin\b", structured_parts["state"], maxsplit=1, flags=re.IGNORECASE
        )[0].strip(" ,-")

    # If City and District both exist separately in table_kv and differ, prefer City
    explicit_district = _extract_labeled_value(lines, [r"district(?!\s+industries)(?:\s+name)?"], table_kv)
    explicit_city = _extract_labeled_value(lines, [r"city(?:\s+name)?"], table_kv)
    if not explicit_city:
        for ln in lines:
            mc = re.search(r"\bCity\s*[:\-]?\s+([A-Za-z][A-Za-z\s]{1,35}?)(?=\s+(?:District|State|Pin|Mobile|Block)\b|$)", _strip_devanagari(ln))
            if mc:
                cand = _clean_extracted_value(mc.group(1))
                if cand and cand.lower() not in ("of", "and"):
                    explicit_city = cand
                    break
    if explicit_city:
        structured_parts["city_district"] = explicit_city
    elif explicit_district and not structured_parts["city_district"]:
        dist_clean = re.sub(r",?\s*\bPin\b.*$", "", explicit_district, flags=re.IGNORECASE).strip(" ,-")
        structured_parts["city_district"] = dist_clean

    # Check if we have structured street/table address parts; if so, build clean full address from them FIRST
    # (Do NOT treat standalone STATE/PIN CODE lines alone as a structured address!)
    has_structured_address = any(
        structured_parts[k]
        for k in ("flat_block", "premises", "road_street", "village_town", "city_district")
    )

    full_address = ""
    if not has_structured_address:
        full_address = _extract_labeled_value(
            lines,
            [
                r"off?icial\s+address\s+of\s+(?:the\s+)?enterprise",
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

    parsed_addr = _parse_address_components(full_address, structured_parts, udyam_number)
    return parsed_addr, table_email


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

    m = re.search(r"(?:\+?91[\-\s]?)?([6-9]\d{9})\b", re.sub(r"[\(\)\s\-]+", "", raw_mobile))
    if m:
        return m.group(1)

    m_spaced = re.search(r"(?:\+?91[\-\s]+)?([6-9]\d{4}[\-\s]?\d{5})\b", raw_mobile)
    if m_spaced:
        return re.sub(r"[\-\s]+", "", m_spaced.group(1))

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
            if "udyamregistration.gov.in" not in url.lower() and "msme.gov.in" not in url.lower():
                return url

    for m in re.finditer(r"https?://[^\s,;)]+", raw_text, flags=re.IGNORECASE):
        url = m.group(0).rstrip(".,;)")
        low = url.lower()
        if any(gov in low for gov in ("udyamregistration.gov.in", "msme.gov.in", "dic.gov.in", "india.gov.in")):
            continue
        return url

    return ""


def _extract_email(lines: list[str], table_kv: dict[str, str], table_email: str) -> str:
    if table_email:
        return table_email
    raw_email = _extract_labeled_value(
        lines,
        [r"official\s+e-?mail(?:\s*(?:id|address))?", r"e-?mail(?:\s*(?:id|address))?"],
        table_kv,
    )
    if raw_email:
        m = re.search(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", raw_email)
        if m:
            return m.group(0)
    # Fallback scan on line containing "Email"
    for ln in lines:
        if re.search(r"\bemail\b", ln, flags=re.IGNORECASE):
            m = re.search(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", ln)
            if m:
                return m.group(0)
    return ""


def _extract_enterprise_type(
    lines: list[str],
    table_kv: dict[str, str],
    tables: list[list[list[str]]],
) -> str:
    # 1. Check official Udyam classification table: ['SNo.', 'Classification Year', 'Enterprise Type', 'Classification Date']
    for tbl in tables:
        if not tbl:
            continue
        header = [c.lower() for c in tbl[0]]
        ent_col = None
        for idx, col in enumerate(header):
            if "enterprise type" in col:
                ent_col = idx
                break
        if ent_col is not None and len(tbl) >= 2:
            for row in tbl[1:]:
                if len(row) > ent_col:
                    m = re.search(r"\b(Micro|Small|Medium)\b", row[ent_col], flags=re.IGNORECASE)
                    if m:
                        return m.group(1).capitalize()

    # 2. Check labeled field / inline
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
            return m.group(1)
    return ""


def _extract_constitution(lines: list[str], table_kv: dict[str, str]) -> str:
    return _extract_labeled_value(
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


def _extract_date(raw_text: str, lines: list[str], table_kv: dict[str, str], patterns: list[str], joined_patterns: list[str] | None = None) -> str:
    val = _extract_labeled_value(lines, patterns, table_kv)
    if val:
        m = re.search(r"\b(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\b", val)
        # Never return non-date junk (e.g. "/" or "OF" from a split label).
        return m.group(1) if m else ""

    if joined_patterns:
        flat = re.sub(r"\s*\|\s*", " ", raw_text)
        flat = re.sub(r"\s+", " ", flat)
        for jp in joined_patterns:
            m_direct = re.search(jp, flat, flags=re.IGNORECASE)
            if m_direct and m_direct.lastindex and m_direct.lastindex >= 1:
                return m_direct.group(1)
            m = re.search(jp + r"\s*[:\-–—]?\s*(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})", flat, flags=re.IGNORECASE)
            if m:
                return m.group(1)
    return ""


def _extract_activity_fields(
    lines: list[str],
    table_kv: dict[str, str],
    tables: list[list[list[str]]],
) -> tuple[str, str, str, str]:
    """Return (business_activity, major_activity, nic_2_digit, nic_5_digit)."""
    major_activity = ""
    explicit_act = _extract_labeled_value(
        lines,
        [r"business\s+activity", r"nature\s+of\s+business(?:\s*/\s*activity)?"],
        table_kv,
    )
    raw_major = _extract_labeled_value(
        lines,
        [r"major\s+activity(?:\s+in\s+udyam)?"],
        table_kv,
    )
    if raw_major:
        cleaned_major = re.sub(r"\[For\s+availing.*$", "", raw_major, flags=re.IGNORECASE).strip(" :-|")
        # Handle vertical-centering layout where right value sits immediately before label ("TRADING MAJOR ACTIVITY" or "TRADING\nMAJOR ACTIVITY")
        m_rev = re.match(r"^([A-Za-z]{3,20})\s*(?:\|\s*)+major\s+activity\b", cleaned_major, flags=re.IGNORECASE)
        if m_rev:
            cleaned_major = m_rev.group(1).strip()
        cleaned_major = _clean_extracted_value(re.sub(r"\bmajor\s+activity\b.*$", "", cleaned_major, flags=re.IGNORECASE))
        if (
            cleaned_major
            and not _looks_like_field_header(cleaned_major)
            and not cleaned_major.upper().startswith("SOCIAL CATEGORY")
        ):
            major_activity = cleaned_major
    if not major_activity:
        for ln in lines:
            m_rev_ln = re.match(r"^([A-Za-z]{3,20})\s+\|?\s*major\s+activity\b", _strip_devanagari(ln), flags=re.IGNORECASE)
            if m_rev_ln and m_rev_ln.group(1).upper() not in ("SOCIAL", "MAJOR"):
                major_activity = m_rev_ln.group(1).strip()
                break
    # Validate: MAJOR ACTIVITY only ever prints Trading / Manufacturing / Services.
    # Vertical layouts can glue following boilerplate (e.g. "ONLY]") into the raw
    # value — discard anything else, then look for "<Activity> MAJOR ACTIVITY".
    if major_activity and not re.fullmatch(r"(Trading|Manufacturing|Services)", major_activity, flags=re.IGNORECASE):
        m_act = re.search(r"\b(Trading|Manufacturing|Services)\b", major_activity, flags=re.IGNORECASE)
        major_activity = m_act.group(1) if m_act else ""
    if not major_activity:
        flat_lines = " ".join(_strip_devanagari(ln) for ln in lines)
        m_pre = re.search(r"\b(Trading|Manufacturing|Services)\b\s*[^A-Za-z0-9]{0,3}\s*MAJOR\s+ACTIVITY\b", flat_lines, flags=re.IGNORECASE)
        if m_pre:
            major_activity = m_pre.group(1)

    nic_2 = ""
    nic_5 = ""
    nic_activity_label = ""

    # 1. Check NIC classification table (official Udyam PDF)
    for tbl in tables:
        if not tbl:
            continue
        header = [c.lower() for c in tbl[0]]
        if any("nic 2" in c for c in header) and any("nic 5" in c for c in header):
            c2 = next((i for i, c in enumerate(header) if "nic 2" in c), None)
            c5 = next((i for i, c in enumerate(header) if "nic 5" in c), None)
            c_act = next((i for i, c in enumerate(header) if "activity" in c), None)
            if len(tbl) >= 2:
                row = tbl[1]
                if c2 is not None and len(row) > c2:
                    nic_2 = _clean_cell(row[c2])
                if c5 is not None and len(row) > c5:
                    nic_5 = _clean_cell(row[c5])
                if c_act is not None and len(row) > c_act:
                    nic_activity_label = _clean_cell(row[c_act])

    if not nic_2:
        nic_2 = _extract_labeled_value(lines, [r"nic\s*2\s*digit(?:\s+activity)?"], table_kv)
    if not nic_5:
        nic_5 = _extract_labeled_value(lines, [r"nic\s*5\s*digit(?:\s+activity)?"], table_kv)
    # Borderless text fallback for official NIC code lines (e.g. "47990 - Other retail sale ...")
    if not nic_2:
        m_n2 = re.search(r"\b(\d{2}\s*-\s*[A-Za-z][^|\n]+)", raw_major or "\n".join(lines))
        if m_n2:
            nic_2 = _clean_extracted_value(m_n2.group(1))
    if not nic_5:
        for idx_ln, ln in enumerate(lines):
            m_n5 = re.search(r"\b(\d{5}\s*-\s*[A-Za-z][^|\n]+?)(?:\s+(Trading|Manufacturing|Services))?$", _strip_devanagari(ln), flags=re.IGNORECASE)
            if m_n5:
                part = m_n5.group(1).strip()
                nxt = _strip_devanagari(lines[idx_ln + 1]) if idx_ln + 1 < len(lines) else ""
                if nxt and re.match(r"^[a-z][a-z\s,&/-]{1,35}$", nxt) and not _looks_like_field_header(nxt):
                    part = f"{part} {nxt}"
                nic_5 = _clean_extracted_value(part)
                m_act_tail = re.search(r"\b(Trading|Manufacturing|Services)\s*$", _strip_devanagari(ln), flags=re.IGNORECASE)
                if m_act_tail and not nic_activity_label:
                    nic_activity_label = m_act_tail.group(1)
                break
    if not major_activity and nic_activity_label:
        major_activity = nic_activity_label

    activity_parts: list[str] = []
    if explicit_act:
        activity_parts.append(explicit_act)
    else:
        if nic_activity_label:
            activity_parts.append(nic_activity_label)
        elif major_activity:
            activity_parts.append(major_activity)
        if nic_5:
            activity_parts.append(nic_5)
        elif nic_2:
            activity_parts.append(nic_2)

    business_activity = " — ".join(activity_parts)
    return business_activity, major_activity, nic_2, nic_5


def extract_udyam_from_text(
    raw_text: str,
    tables: list[list[list[str]]] | None = None,
) -> tuple[dict[str, str], list[str]]:
    """Parse Udyam/MSME fields from already-extracted text and optional tables.

    Returns (extracted_fields, extraction_notes). Never fabricates missing data.
    """
    lines = [_clean_line(ln) for ln in raw_text.splitlines() if _clean_line(ln)]
    table_list = tables or []
    table_kv = _build_kv_from_tables(table_list)
    notes: list[str] = []

    udyam_number = _extract_udyam_number(raw_text, lines, table_kv)
    business_name = _extract_enterprise_name(lines, table_kv)
    proprietor_name = _extract_proprietor_name(lines, table_kv)
    address_data, table_email = _extract_address(lines, table_kv, table_list, udyam_number)
    mobile_number = _extract_mobile_number(lines, table_kv)
    website = _extract_website(raw_text, lines, table_kv)
    official_email = _extract_email(lines, table_kv, table_email)
    business_activity, major_activity, nic_2, nic_5 = _extract_activity_fields(lines, table_kv, table_list)
    enterprise_type = _extract_enterprise_type(lines, table_kv, table_list)
    constitution = _extract_constitution(lines, table_kv)

    date_of_incorporation = _extract_date(
        raw_text,
        lines,
        table_kv,
        [r"date\s+of\s+incorporation(?:\s*/\s*registration(?:\s+of\s+enterprise)?)?"],
        [r"DATE\s+OF\s+INCORPORATION\s*/\s*REGISTRATION\s+OF\s+ENTERPRISE"],
    )
    date_of_commencement = _extract_date(
        raw_text,
        lines,
        table_kv,
        [
            r"date\s+of\s+commencement\s+of\s+production\s*/?\s*business",
            r"date\s+of\s+commencement(?:\s+of\s+business)?",
        ],
        [r"DATE\s+OF\s+COMMENCEMENT\s+OF\s+PRODUCTION\s*/\s*BUSINESS"],
    )
    date_of_udyam_registration = _extract_date(
        raw_text,
        lines,
        table_kv,
        [
            r"date\s+of\s+udyam\s+registration",
            r"udyam\s+registration\s+date",
            r"date\s+of\s+registration(?!\s+of\s+enterprise)",
        ],
        [
            r"DATE\s+OF\s+UDYAM\s+(?:REGISTRATION\s+)?(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})\s*(?:REGISTRATION)?",
            r"DATE\s+OF\s+UDYAM\s+REGISTRATION",
            r"DATE\s+OF\s+UDYAM\s+REGISTRATION",
        ],
    )

    dic_name = _extract_labeled_value(
        lines,
        [r"(?:\d+\.\s*)?district\s+industries\s+centre(?:\s*\(dic\))?", r"(?:\d+\.\s*)?dic(?:\s+name)?"],
        table_kv,
    )
    if not dic_name:
        flat_raw = re.sub(r"\s*\|\s*", " ", raw_text)
        flat_raw = re.sub(r"\s+", " ", flat_raw)
        m_dic = re.search(
            r"(?:\d+\.\s*)?District\s+Industries\s+(?:Centre\s*:?\s*(?:\d+\.\s*)?)?([A-Z][A-Za-z\s]+\([^)]+\))(?:\s*Centre:?)?",
            flat_raw,
            flags=re.IGNORECASE,
        )
        if m_dic:
            dic_name = _clean_extracted_value(m_dic.group(1))
    msme_di = _extract_labeled_value(
        lines,
        [r"(?:\d+\.\s*)?msme-?\s*di(?:\s*/\s*investing\s+agency)?", r"(?:\d+\.\s*)?msme-?\s*dfo", r"investing\s+agency"],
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

    if not udyam_number:
        notes.append("Udyam Registration Number was not detected automatically; please inspect raw text or enter manually.")
    if not business_name:
        notes.append("Business name was not detected automatically; please enter exact certificate name manually.")
    if not proprietor_name:
        notes.append("Proprietor/Owner name is not printed on this Udyam certificate; enter manually if needed for your records (Meta verifies the enterprise name printed on the certificate).")
    if not mobile_number:
        notes.append("Mobile number was not printed or detected on this PDF; please add your genuine business phone number manually.")
    if official_email and re.search(r"@gmal\.com\b", official_email, flags=re.IGNORECASE):
        notes.append(f"Email printed on certificate is '{official_email}' — verify whether '@gmal.com' is the exact domain on your certificate or a typo before entering in Meta.")
    if not website:
        notes.append("Business website is not on the Udyam certificate; please add your genuine HTTPS business website manually (never use a fake website).")
    if not address_data["state"] and udyam_number:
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
    visual_rows_text = ""
    try:
        pymupdf_text, pymupdf_pages = _extract_text_pymupdf(data)
        visual_rows_text = _extract_visual_rows_pymupdf(data)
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

    if pymupdf_text.strip() and plumber_text.strip():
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

    if page_count == 0 and errors:
        raise ValueError(f"Could not read PDF '{filename}': {'; '.join(errors)}")

    is_scanned = len(raw_text.strip()) < 20
    if is_scanned:
        notes = [
            "This PDF appears to be scanned or image-only (no selectable text layer was detected). "
            "No information was fabricated. Please manually enter or edit your genuine certificate details, "
            "and verify readability yourself before uploading to Meta."
        ]
        extracted = {
            k: ""
            for k in (
                "business_name", "udyam_registration_number", "proprietor_name", "business_activity",
                "business_address", "address_line", "city_district", "state", "pin_code",
                "mobile_number", "website", "official_email", "enterprise_type", "constitution",
                "date_of_incorporation", "date_of_commencement", "date_of_udyam_registration",
                "major_activity", "nic_2_digit", "nic_5_digit", "dic_name", "msme_di",
            )
        }
    else:
        extracted, notes = extract_udyam_from_text(raw_text, tables=plumber_tables)
        if visual_rows_text.strip():
            vis_extracted, _ = extract_udyam_from_text(visual_rows_text, tables=plumber_tables)
            for k, v in vis_extracted.items():
                if v and (
                    not extracted.get(k)
                    or (k == "major_activity" and _looks_like_field_header(extracted.get(k, "")))
                ):
                    extracted[k] = v
        if plumber_text.strip() and raw_text != plumber_text:
            alt_extracted, _ = extract_udyam_from_text(plumber_text, tables=plumber_tables)
            for k, v in alt_extracted.items():
                if v and not extracted.get(k):
                    extracted[k] = v
        if pypdf_text.strip() and raw_text != pypdf_text:
            alt_extracted, _ = extract_udyam_from_text(pypdf_text, tables=plumber_tables)
            for k, v in alt_extracted.items():
                if v and not extracted.get(k):
                    extracted[k] = v
        # Recompute notes cleanly after all extraction passes
        notes = []
        if not extracted["udyam_registration_number"]:
            notes.append("Udyam Registration Number was not detected automatically; please inspect raw text or enter manually.")
        if not extracted["business_name"]:
            notes.append("Business name was not detected automatically; please enter exact certificate name manually.")
        if not extracted["proprietor_name"]:
            notes.append("Proprietor/Owner name is not printed on this Udyam certificate; enter manually if needed for your records (Meta verifies the enterprise name printed on the certificate).")
        if not extracted["mobile_number"]:
            notes.append("Mobile number was not printed or detected on this PDF; please add your genuine business phone number manually.")
        if extracted["official_email"] and re.search(r"@gmal\.com\b", extracted["official_email"], flags=re.IGNORECASE):
            notes.append(f"Email printed on certificate is '{extracted['official_email']}' — verify whether '@gmal.com' is the exact domain on your certificate or a typo before entering in Meta.")
        if not extracted["website"]:
            notes.append("Business website is not on the Udyam certificate; please add your genuine HTTPS business website manually (never use a fake website).")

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
