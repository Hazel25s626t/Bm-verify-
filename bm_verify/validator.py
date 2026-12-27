"""Consistency & Pre-Submission Audit Engine for Meta Business Verification.

Verifies:
- Required genuine fields (never fabricated)
- Exact consistency between current profile and original Udyam certificate PDF
- Fixed workflow selections (Country: India, Business type: Sole Proprietorship)
- Indian format validation (Udyam number, PIN code, mobile number, State)
- Genuine HTTPS website check (blocks fake/placeholder domains)
- Original PDF integrity & readability
- WhatsApp & Business Portfolio cross-field consistency
- Mandatory Step 6 human review gate (never auto-submits)
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

from .india_geo import normalize_state_lookup
from .models import FIELD_DEF_BY_KEY

UDYAM_STRICT_RE = re.compile(r"^UDYAM-([A-Z]{2})-(\d{2})-(\d{7})$", flags=re.IGNORECASE)
PIN_CODE_RE = re.compile(r"^[1-9]\d{5}$")
INDIAN_MOBILE_RE = re.compile(r"^(?:\+?91)?([6-9]\d{9})$")

PLACEHOLDER_DOMAINS = {
    "example.com",
    "example.org",
    "example.net",
    "test.com",
    "yourwebsite.com",
    "yourdomain.com",
    "yourbusiness.com",
    "mysite.com",
    "website.com",
    "domain.com",
    "placeholder.com",
    "localhost",
    "127.0.0.1",
}

PLACEHOLDER_STRINGS = {
    "todo",
    "tbd",
    "n/a",
    "na",
    "none",
    "dummy",
    "fake",
    "placeholder",
    "your business",
    "your business name",
    "your name",
    "abc company",
    "test business",
    "sample",
    "demo",
    "lorem ipsum",
}

PLACEHOLDER_PHONES = {
    "1234567890",
    "9876543210",
    "0123456789",
    "0000000000",
    "9999999999",
    "8888888888",
    "7777777777",
    "6666666666",
}

PLACEHOLDER_PINS = {
    "000000",
    "111111",
    "123456",
    "999999",
    "654321",
}


def _is_placeholder_text(val: str) -> bool:
    low = val.strip().lower()
    if not low:
        return False
    if low in PLACEHOLDER_STRINGS:
        return True
    if any(tok in low for tok in ("demo only", "fictional", "sample enterprises", "sample proprietor", "do not submit")):
        return True
    return False


def _is_valid_https_website(url: str) -> tuple[bool, str]:
    cleaned = url.strip()
    if not cleaned:
        return False, "Business website is missing. Please provide your genuine live https:// business website (never use a fake website)."
    if any(ch.isspace() for ch in cleaned):
        return False, "Website URL should not contain spaces."
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https":
        if parsed.scheme.lower() == "http":
            return False, "Meta requires a secure HTTPS website (https://). Please verify and use your genuine https:// URL."
        return False, "Website URL must start with https:// (e.g., https://yourrealbusiness.in)."
    host = (parsed.hostname or "").lower().strip(".")
    if not host or "." not in host or host in PLACEHOLDER_DOMAINS:
        return False, f"'{cleaned}' is not a valid public business website (placeholder/local domains are not allowed)."
    if any(host.endswith("." + d) for d in ("example.com", "example.org", "example.net", "localhost", "local")):
        return False, "Placeholder or local domains are not accepted as a genuine business website."
    return True, ""


def _validate_indian_mobile(phone: str) -> tuple[bool, str]:
    cleaned = phone.strip()
    if not cleaned:
        return False, "Business phone / mobile number is missing. Please enter your genuine Indian business number."
    compact = re.sub(r"[\s\-\(\)]+", "", cleaned)
    m = INDIAN_MOBILE_RE.match(compact)
    if not m:
        # Also allow genuine Indian STD landline format like 0612-2345678 (10-11 digits starting with 0)
        if re.match(r"^0[1-9]\d{9}$", compact) and compact not in PLACEHOLDER_PHONES:
            return True, "Valid Indian STD phone format."
        return False, "Phone number does not appear to be a valid 10-digit Indian mobile number (starting 6–9, optional +91) or STD landline number."
    digits = m.group(1)
    if digits in PLACEHOLDER_PHONES or len(set(digits)) == 1:
        return False, "Phone number appears to be a placeholder/dummy number. Enter your genuine business phone number."
    return True, ""


def validate_profile(state: dict[str, Any], pdf_reverify: dict[str, Any] | None = None) -> dict[str, Any]:
    """Run complete consistency, completeness, and authenticity audit on profile state."""
    fields = state.get("fields", {})
    is_demo = bool(state.get("is_demo"))
    orig_extracted = state.get("original_extracted", {}) or {}
    original_pdf = state.get("original_pdf")

    errors: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    passed: list[dict[str, str]] = []

    def add_err(code: str, field: str, message: str) -> None:
        errors.append({"code": code, "field": field, "message": message})

    def add_warn(code: str, field: str, message: str) -> None:
        warnings.append({"code": code, "field": field, "message": message})

    def add_ok(code: str, field: str, message: str) -> None:
        passed.append({"code": code, "field": field, "message": message})

    if is_demo:
        add_err(
            "demo_data_active",
            "profile",
            "Currently showing FICTIONAL DEMO DATA. Do not submit demo data to Meta. Upload your genuine original Udyam/MSME certificate PDF or clear demo mode.",
        )

    def val(k: str) -> str:
        return str(fields.get(k, {}).get("value", "") or "").strip()

    def src(k: str) -> str:
        return str(fields.get(k, {}).get("source", "missing") or "missing")

    # 1. Original Udyam PDF presence & integrity
    if not original_pdf:
        add_err(
            "missing_original_pdf",
            "original_pdf",
            "Original MSME/Udyam certificate PDF has not been uploaded. Upload your unmodified PDF for extraction and Step 5 verification.",
        )
    else:
        if original_pdf.get("is_scanned_or_image_only"):
            add_warn(
                "scanned_pdf",
                "original_pdf",
                "Uploaded PDF appears scanned/image-only (no selectable text layer). Manually confirm every field matches the visible certificate text.",
            )
        if not original_pdf.get("readable", False):
            add_err("unreadable_pdf", "original_pdf", "Uploaded certificate PDF could not be verified as readable.")
        elif pdf_reverify is not None:
            if not pdf_reverify.get("hash_matches"):
                add_err("pdf_modified", "original_pdf", "Original PDF SHA-256 hash no longer matches the uploaded original.")
            elif not pdf_reverify.get("verified"):
                add_warn("pdf_reverify_warning", "original_pdf", pdf_reverify.get("reason", "Original PDF check requires attention."))
            else:
                add_ok("original_pdf_verified", "original_pdf", "Original Udyam PDF is readable, unmodified (SHA-256 verified), and consistent.")
        else:
            if original_pdf.get("hash_verified"):
                add_ok("original_pdf_present", "original_pdf", f"Original PDF uploaded ({original_pdf.get('filename')}) and SHA-256 recorded.")
            else:
                add_err("pdf_hash_unverified", "original_pdf", "Original PDF integrity hash has not been verified.")

    # 2. Fixed selections (Country: India, Business Type: Sole Proprietorship)
    country = val("country")
    if country.lower() != "india":
        add_err("country_not_india", "country", f"Country is '{country or 'empty'}'. Fixed workflow selection requires 'India'.")
    else:
        add_ok("country_india", "country", "Country is set to India.")

    business_type = val("business_type")
    if business_type.lower() not in ("sole proprietorship", "sole proprietor", "sole proprietary", "proprietorship", "proprietary"):
        add_err(
            "business_type_invalid",
            "business_type",
            f"Business type is '{business_type or 'empty'}'. Fixed workflow selection requires 'Sole Proprietorship'.",
        )
    else:
        add_ok("business_type_sole_proprietorship", "business_type", "Business type is set to Sole Proprietorship.")

    # Cross-check constitution printed on certificate if available
    constitution = val("constitution")
    if constitution:
        low_const = constitution.lower()
        if any(tok in low_const for tok in ("private limited", "pvt", "llp", "limited liability", "partnership firm")):
            if "proprietor" not in low_const and "proprietary" not in low_const:
                add_warn(
                    "constitution_mismatch",
                    "constitution",
                    f"Certificate constitution reads '{constitution}', which may differ from 'Sole Proprietorship'. Verify the accurate option before submitting to Meta.",
                )

    # 3. Business Name
    biz_name = val("business_name")
    if not biz_name:
        add_err("missing_business_name", "business_name", "Business Name is missing. Enter the exact name printed on your Udyam certificate.")
    elif _is_placeholder_text(biz_name):
        add_err("placeholder_business_name", "business_name", "Business Name contains placeholder/demo text. Enter your exact genuine certificate name.")
    else:
        add_ok("business_name_present", "business_name", f"Business Name present: {biz_name}")

    # 4. Udyam Registration Number
    udyam_no = val("udyam_registration_number")
    if not udyam_no:
        add_err("missing_udyam_number", "udyam_registration_number", "Udyam Registration Number is missing. Enter exact number from your certificate.")
    elif udyam_no.upper() == "UDYAM-XX-00-0000000":
        add_err("placeholder_udyam_number", "udyam_registration_number", "UDYAM-XX-00-0000000 is a sample placeholder, not a genuine Udyam number.")
    elif not UDYAM_STRICT_RE.match(udyam_no):
        add_warn(
            "udyam_format_nonstandard",
            "udyam_registration_number",
            f"Udyam Registration Number '{udyam_no}' does not follow standard UDYAM-XX-00-0000000 format. Verify carefully against your certificate.",
        )
    else:
        add_ok("udyam_number_valid", "udyam_registration_number", f"Udyam Registration Number format valid: {udyam_no}")

    # 5. Address components
    biz_addr = val("business_address")
    city = val("city_district")
    state_val = val("state")
    pin = val("pin_code")

    if not biz_addr:
        add_err("missing_address", "business_address", "Full official business address is missing.")
    elif _is_placeholder_text(biz_addr):
        add_err("placeholder_address", "business_address", "Business address contains placeholder/demo text.")
    else:
        add_ok("business_address_present", "business_address", "Official business address is present.")

    if not city:
        add_err("missing_city", "city_district", "City / District is missing.")
    elif _is_placeholder_text(city):
        add_err("placeholder_city", "city_district", "City / District appears to be a placeholder value.")
    else:
        add_ok("city_present", "city_district", f"City / District present: {city}")

    if not state_val:
        add_err("missing_state", "state", "State is missing.")
    else:
        canonical_state = normalize_state_lookup(state_val)
        if canonical_state:
            add_ok("state_valid", "state", f"State recognized: {state_val} (official: {canonical_state}).")
        else:
            add_warn(
                "state_unrecognized",
                "state",
                f"State '{state_val}' does not match a standard Indian State/UT name. Verify exact spelling against your certificate.",
            )

    if not pin:
        add_err("missing_pin", "pin_code", "6-digit Indian PIN code is missing.")
    elif not PIN_CODE_RE.match(pin):
        add_err("invalid_pin", "pin_code", f"PIN code '{pin}' must be a valid 6-digit Indian PIN code (first digit 1–9).")
    elif pin in PLACEHOLDER_PINS:
        add_err("placeholder_pin", "pin_code", f"PIN code '{pin}' appears to be a placeholder. Enter the genuine PIN code from your certificate.")
    else:
        add_ok("pin_valid", "pin_code", f"PIN code valid: {pin}")
        if biz_addr and pin not in biz_addr:
            add_warn(
                "pin_not_in_full_address",
                "business_address",
                f"PIN code '{pin}' does not appear inside the Full Official Business Address string. Ensure both match your Udyam certificate.",
            )

    # 6. Mobile / Business Phone Number
    mobile = val("mobile_number")
    ok_phone, phone_msg = _validate_indian_mobile(mobile)
    if not ok_phone:
        add_err("invalid_or_missing_phone", "mobile_number", phone_msg)
    else:
        add_ok("phone_valid", "mobile_number", f"Business phone number valid: {mobile}")

    # 7. Genuine HTTPS Website
    website = val("website")
    ok_web, web_msg = _is_valid_https_website(website)
    if not ok_web:
        add_err("invalid_or_missing_website", "website", web_msg)
    else:
        add_ok("website_valid", "website", f"Genuine HTTPS website format valid: {website}")

    # 8. Exact Consistency vs Original PDF Extraction
    pdf_sensitive_keys = [
        "business_name",
        "udyam_registration_number",
        "proprietor_name",
        "business_address",
        "address_line",
        "city_district",
        "state",
        "pin_code",
    ]
    pdf_mismatch_count = 0
    for key in pdf_sensitive_keys:
        orig_val = str(orig_extracted.get(key, "") or "").strip()
        curr_val = val(key)
        label = FIELD_DEF_BY_KEY[key]["label"]
        if orig_val and curr_val and curr_val != orig_val:
            pdf_mismatch_count += 1
            add_warn(
                f"pdf_mismatch_{key}",
                key,
                f"{label} was manually edited and differs from original PDF value (PDF: '{orig_val}' vs Current: '{curr_val}'). Meta requires exact match with uploaded certificate.",
            )
        elif orig_val and not curr_val:
            pdf_mismatch_count += 1
            add_warn(
                f"pdf_cleared_{key}",
                key,
                f"{label} was extracted from PDF as '{orig_val}' but is currently empty.",
            )
        elif not orig_val and curr_val and original_pdf:
            add_warn(
                f"manual_entry_verify_{key}",
                key,
                f"{label} ('{curr_val}') was added manually (not auto-extracted from PDF). Double-check character-for-character against your original certificate.",
            )

    if original_pdf and orig_extracted and pdf_mismatch_count == 0:
        add_ok("pdf_consistency_ok", "profile", "All extracted certificate fields match the original Udyam PDF exactly.")

    # 9. WhatsApp Business Account Consistency (Step 3)
    wa_acct = val("whatsapp_account_name")
    wa_disp = val("whatsapp_display_name")
    if biz_name and wa_acct:
        if wa_acct == biz_name:
            add_ok("whatsapp_account_matches", "whatsapp_account_name", "WhatsApp Account Name matches exact Udyam certificate Business Name.")
        else:
            add_warn(
                "whatsapp_account_differs",
                "whatsapp_account_name",
                f"WhatsApp Account Name ('{wa_acct}') differs from exact Udyam Business Name ('{biz_name}'). Prompt rule specifies exact business name from the certificate.",
            )
    elif not wa_acct:
        add_warn("whatsapp_account_empty", "whatsapp_account_name", "WhatsApp Account Name is empty (needed for Step 3).")

    if biz_name and wa_disp:
        if wa_disp.lower() == biz_name.lower():
            add_ok("whatsapp_display_consistent", "whatsapp_display_name", "WhatsApp Display Name is consistent with Business Name.")
        else:
            add_warn(
                "whatsapp_display_check",
                "whatsapp_display_name",
                f"WhatsApp Display Name ('{wa_disp}') differs from Business Name ('{biz_name}'). Verify it is consistent with your actual business.",
            )

    wa_cat = val("whatsapp_category")
    if wa_cat.lower() != "professional services":
        add_warn(
            "whatsapp_category_changed",
            "whatsapp_category",
            f"WhatsApp Category is '{wa_cat}' (prompt default is 'Professional Services').",
        )

    # 10. Meta Registration Status reminder (Step 4)
    reg_status = val("meta_registration_status")
    if not reg_status:
        add_warn(
            "meta_reg_status_unset",
            "meta_registration_status",
            "Meta Registration Status has not been recorded yet. Dashboard default is 'Registered' in Meta Security Centre (matches the uploaded Udyam certificate); change anytime in dashboard Step 2 config.",
        )
    else:
        add_ok("meta_reg_status_recorded", "meta_registration_status", f"Recorded Meta registration status selection: {reg_status}")

    # 11. Count manual add/edited/missing field summary
    field_counts = {"pdf": 0, "edited": 0, "manual_added": 0, "fixed_rule": 0, "derived": 0, "missing": 0}
    for f in fields.values():
        s = f.get("source", "missing")
        field_counts[s] = field_counts.get(s, 0) + 1

    # 12. Step 6 Mandatory Final Gate check
    step6 = state.get("checklist", {}).get("step6_final_gate", {})
    required_confirmations = [
        "country_india_confirmed",
        "business_type_sole_proprietorship_confirmed",
        "name_matches_udyam_certificate",
        "registration_number_accurate",
        "address_matches_certificate",
        "phone_number_genuine",
        "website_genuine_https",
        "original_udyam_uploaded",
        "phone_verification_completed",
    ]
    missing_confirmations = [c for c in required_confirmations if not step6.get(c)]
    human_ready_flag = bool(step6.get("ready_for_manual_meta_submit"))

    if not missing_confirmations and human_ready_flag and not errors and not is_demo:
        ready_for_manual_submit = True
        gate_status = "ready_for_manual_submission"
        gate_message = (
            "All automated checks and manual verification confirmations are complete. "
            "This tool does NOT submit to Meta — review the complete screen in Meta Security Centre and click Submit yourself only when you approve."
        )
    else:
        ready_for_manual_submit = False
        if is_demo:
            gate_status = "demo_blocked"
            gate_message = "Demo mode is active. Upload your genuine original Udyam/MSME certificate PDF first."
        elif errors:
            gate_status = "action_required"
            gate_message = f"{len(errors)} required item(s) need attention before final review."
        else:
            gate_status = "awaiting_manual_confirmation"
            remaining = len(missing_confirmations) + (0 if human_ready_flag else 1)
            gate_message = f"Automated checks passed. Complete the {remaining} remaining Step 6 manual confirmation checkbox(es) before manually submitting in Meta."

    return {
        "is_demo": is_demo,
        "is_valid": len(errors) == 0 and not is_demo,
        "error_count": len(errors),
        "warning_count": len(warnings),
        "passed_count": len(passed),
        "errors": errors,
        "warnings": warnings,
        "passed": passed,
        "field_counts": field_counts,
        "missing_essential_fields": [
            f["label"]
            for f in fields.values()
            if f.get("required_for_meta") and not str(f.get("value", "")).strip()
        ],
        "pdf_mismatch_count": pdf_mismatch_count,
        "final_gate": {
            "status": gate_status,
            "ready_for_manual_submission": ready_for_manual_submit,
            "missing_confirmations": missing_confirmations,
            "human_approval_checked": human_ready_flag,
            "message": gate_message,
        },
    }
