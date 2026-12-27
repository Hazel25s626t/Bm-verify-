"""Data models, field definitions, and provenance structures for Bm-verify-."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


# Field definition tuple: (key, label, section, required_for_meta, default_value, description)
FIELD_DEFINITIONS: list[dict[str, Any]] = [
    # Core Business Identity (extracted from Udyam certificate)
    {
        "key": "business_name",
        "label": "Business Name (Exact Udyam Certificate Name)",
        "section": "core",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Exact business/enterprise name printed on the original Udyam/MSME certificate. Do not alter.",
    },
    {
        "key": "udyam_registration_number",
        "label": "Udyam Registration Number",
        "section": "core",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Exact Udyam Registration Number (e.g., UDYAM-XX-00-0000000) from the certificate.",
    },
    {
        "key": "proprietor_name",
        "label": "Proprietor / Owner Name",
        "section": "core",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Name of proprietor/owner as printed on the certificate.",
    },
    {
        "key": "business_activity",
        "label": "Business Activity",
        "section": "core",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Business activity / nature of business / NIC activity listed on the certificate.",
    },
    # Address (extracted from Udyam certificate)
    {
        "key": "business_address",
        "label": "Full Official Business Address",
        "section": "address",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Complete official address exactly as shown on the Udyam certificate.",
    },
    {
        "key": "address_line",
        "label": "Street / Premises / Locality",
        "section": "address",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Building, shop/flat number, street, road, or locality portion of the address.",
    },
    {
        "key": "city_district",
        "label": "City / District",
        "section": "address",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "City or District exactly matching the Udyam certificate.",
    },
    {
        "key": "state",
        "label": "State",
        "section": "address",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Indian State / Union Territory exactly matching the certificate.",
    },
    {
        "key": "pin_code",
        "label": "PIN Code",
        "section": "address",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "6-digit Indian postal PIN code from the certificate.",
    },
    # Contact & Website (genuine business contact details)
    {
        "key": "mobile_number",
        "label": "Business Phone / Mobile Number",
        "section": "contact",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Genuine Indian business phone number (from certificate if printed, otherwise added manually).",
    },
    {
        "key": "website",
        "label": "Business Website (HTTPS)",
        "section": "contact",
        "required_for_meta": True,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Actual live business website starting with https://. Never create or enter a fake website.",
    },
    {
        "key": "official_email",
        "label": "Official / Business Email",
        "section": "contact",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Genuine business email address (from certificate if available, or added manually).",
    },
    # Fixed Workflow Selections
    {
        "key": "country",
        "label": "Country",
        "section": "fixed_selections",
        "required_for_meta": True,
        "extracted_from_pdf": False,
        "default_value": "India",
        "description": "Fixed selection for this Meta verification workflow: India.",
    },
    {
        "key": "business_type",
        "label": "Business Type",
        "section": "fixed_selections",
        "required_for_meta": True,
        "extracted_from_pdf": False,
        "default_value": "Sole Proprietorship",
        "description": "Fixed selection for this Meta verification workflow: Sole Proprietorship.",
    },
    # WhatsApp Business Account (Step 3)
    {
        "key": "whatsapp_account_name",
        "label": "WhatsApp Business Account Name",
        "section": "whatsapp",
        "required_for_meta": False,
        "extracted_from_pdf": False,
        "default_value": "",
        "description": "Exact business name from the Udyam certificate.",
    },
    {
        "key": "whatsapp_display_name",
        "label": "WhatsApp Display Name",
        "section": "whatsapp",
        "required_for_meta": False,
        "extracted_from_pdf": False,
        "default_value": "",
        "description": "Business name consistent with the actual business.",
    },
    {
        "key": "whatsapp_category",
        "label": "WhatsApp Business Category",
        "section": "whatsapp",
        "required_for_meta": False,
        "extracted_from_pdf": False,
        "default_value": "Professional Services",
        "description": "Category for WhatsApp Business Account creation (default: Professional Services).",
    },
    # Meta Security Centre - Business Verification Specifics (Steps 4-5)
    {
        "key": "meta_registration_status",
        "label": "Meta Registration Status Selection",
        "section": "meta_verification",
        "required_for_meta": True,
        "extracted_from_pdf": False,
        "default_value": "Registered",
        "description": "Dashboard Step 2 choice (default 'Registered' so the form matches the uploaded Udyam/MSME certificate — helps Meta verification approval and the WhatsApp 2,000 limit). Change anytime in dashboard Step 2 config; 'Not yet registered' restores the previous path.",
    },
    {
        "key": "meta_document_type",
        "label": "Meta Document Category Selected",
        "section": "meta_verification",
        "required_for_meta": False,
        "extracted_from_pdf": False,
        "default_value": "",
        "description": "Document type category in Meta that accurately describes your original Udyam/MSME certificate.",
    },
    {
        "key": "business_portfolio_name",
        "label": "Meta Business Portfolio Name (Optional)",
        "section": "meta_verification",
        "required_for_meta": False,
        "extracted_from_pdf": False,
        "default_value": "",
        "description": "Name of the Meta Business Portfolio you are managing (for your own tracking).",
    },
    # Other Registration Details (extracted from Udyam certificate if present)
    {
        "key": "enterprise_type",
        "label": "Enterprise Classification (Micro / Small / Medium)",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "MSME enterprise classification printed on the Udyam certificate.",
    },
    {
        "key": "constitution",
        "label": "Constitution / Ownership Type on Certificate",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Constitution printed on the Udyam certificate (e.g., Proprietary / Sole Proprietorship).",
    },
    {
        "key": "date_of_incorporation",
        "label": "Date of Incorporation",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Date of Incorporation printed on the certificate.",
    },
    {
        "key": "date_of_commencement",
        "label": "Date of Commencement of Business",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Date of commencement of production/business printed on the certificate.",
    },
    {
        "key": "date_of_udyam_registration",
        "label": "Date of Udyam Registration",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Date of Udyam Registration printed on the certificate.",
    },
    {
        "key": "major_activity",
        "label": "Major Activity (Manufacturing / Services / Trade)",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "Major activity classification printed on the certificate.",
    },
    {
        "key": "nic_2_digit",
        "label": "NIC 2-Digit Code",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "National Industry Classification 2-digit code and description.",
    },
    {
        "key": "nic_5_digit",
        "label": "NIC 5-Digit Code",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "National Industry Classification 5-digit code and description.",
    },
    {
        "key": "dic_name",
        "label": "DIC (District Industries Centre)",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "DIC name printed on the certificate, if present.",
    },
    {
        "key": "msme_di",
        "label": "MSME-DI / Investing Agency",
        "section": "registration_details",
        "required_for_meta": False,
        "extracted_from_pdf": True,
        "default_value": "",
        "description": "MSME Development Institute / Investing Agency printed on the certificate, if present.",
    },
]

FIELD_DEF_BY_KEY: dict[str, dict[str, Any]] = {f["key"]: f for f in FIELD_DEFINITIONS}

SECTION_METADATA: list[dict[str, str]] = [
    {
        "key": "core",
        "title": "Business Identity (Udyam Certificate)",
        "subtitle": "Exact legal details extracted from your original MSME/Udyam certificate.",
    },
    {
        "key": "address",
        "title": "Official Business Address",
        "subtitle": "Must match your Udyam certificate across Business Portfolio and Business Verification.",
    },
    {
        "key": "contact",
        "title": "Business Contact & Website",
        "subtitle": "Genuine business phone number and HTTPS business website required by Meta.",
    },
    {
        "key": "fixed_selections",
        "title": "Fixed Workflow Selections",
        "subtitle": "Configured for India and Sole Proprietorship as specified in your workflow.",
    },
    {
        "key": "whatsapp",
        "title": "WhatsApp Business Account (Step 3)",
        "subtitle": "Details for creating your WhatsApp Business Account after review.",
    },
    {
        "key": "meta_verification",
        "title": "Meta Verification Selections (Steps 4–5)",
        "subtitle": "Record exact choices made manually in Meta Security Centre.",
    },
    {
        "key": "registration_details",
        "title": "Other Registration Details from Certificate",
        "subtitle": "Additional details extracted from the Udyam/MSME certificate (editable if needed).",
    },
]

VALID_SOURCES = {"pdf", "edited", "manual_added", "fixed_rule", "derived", "missing"}


@dataclass
class ExtractedDocument:
    """Result of reading an original MSME/Udyam certificate PDF (strictly read-only)."""

    filename: str
    sha256: str
    size_bytes: int
    page_count: int
    text_length: int
    is_scanned_or_image_only: bool
    readable: bool
    extracted_fields: dict[str, str]
    extraction_notes: list[str]
    raw_text: str
    engine_used: str

    def to_metadata_dict(self) -> dict[str, Any]:
        return {
            "filename": self.filename,
            "sha256": self.sha256,
            "size_bytes": self.size_bytes,
            "page_count": self.page_count,
            "text_length": self.text_length,
            "is_scanned_or_image_only": self.is_scanned_or_image_only,
            "readable": self.readable,
            "extraction_notes": list(self.extraction_notes),
            "engine_used": self.engine_used,
        }
