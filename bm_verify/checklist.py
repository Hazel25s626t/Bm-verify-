"""Generates Step 2-6 Meta Business Portfolio, WhatsApp, and Business Verification
mapping guides, checklists, and downloadable Markdown / JSON exports.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def build_meta_mapping_guide(state: dict[str, Any]) -> dict[str, Any]:
    """Build exact copy-ready mappings for Steps 2, 3, 4, 5, and 6."""
    fields = state.get("fields", {})

    def val(k: str) -> str:
        return str(fields.get(k, {}).get("value", "") or "").strip()

    is_demo = bool(state.get("is_demo"))
    orig_extracted = state.get("original_extracted", {}) or {}

    def source_tag(k: str) -> str:
        return str(fields.get(k, {}).get("source", "missing"))

    step2_fields = [
        {"label": "Business name", "value": val("business_name"), "field_key": "business_name", "source": source_tag("business_name"), "expected": "Exact Udyam certificate"},
        {"label": "Country", "value": val("country"), "field_key": "country", "source": source_tag("country"), "expected": "India (fixed)"},
        {"label": "Business type", "value": val("business_type"), "field_key": "business_type", "source": source_tag("business_type"), "expected": "Sole Proprietorship (fixed)"},
        {"label": "Address", "value": val("business_address"), "field_key": "business_address", "source": source_tag("business_address"), "expected": "Udyam certificate"},
        {"label": "City", "value": val("city_district"), "field_key": "city_district", "source": source_tag("city_district"), "expected": "Certificate"},
        {"label": "State", "value": val("state"), "field_key": "state", "source": source_tag("state"), "expected": "Certificate"},
        {"label": "PIN code", "value": val("pin_code"), "field_key": "pin_code", "source": source_tag("pin_code"), "expected": "Certificate"},
        {"label": "Phone", "value": val("mobile_number"), "field_key": "mobile_number", "source": source_tag("mobile_number"), "expected": "Genuine business number"},
        {"label": "Website", "value": val("website"), "field_key": "website", "source": source_tag("website"), "expected": "Actual HTTPS business website"},
    ]

    step3_fields = [
        {"label": "Account name", "value": val("whatsapp_account_name"), "field_key": "whatsapp_account_name", "source": source_tag("whatsapp_account_name"), "expected": "Exact business name from Udyam certificate"},
        {"label": "Display name", "value": val("whatsapp_display_name"), "field_key": "whatsapp_display_name", "source": source_tag("whatsapp_display_name"), "expected": "Consistent with actual business"},
        {"label": "Category", "value": val("whatsapp_category"), "field_key": "whatsapp_category", "source": source_tag("whatsapp_category"), "expected": "Professional Services"},
    ]

    step4_fields = [
        {"label": "Country", "value": val("country"), "field_key": "country", "source": source_tag("country"), "expected": "India (fixed)"},
        {"label": "Business type", "value": val("business_type"), "field_key": "business_type", "source": source_tag("business_type"), "expected": "Sole Proprietorship (fixed)"},
        {"label": "Registration status (Meta UI)", "value": val("meta_registration_status"), "field_key": "meta_registration_status", "source": source_tag("meta_registration_status"), "expected": "'Registered' (dashboard Step 2 default; changeable in config)"},
        {"label": "Business name", "value": val("business_name"), "field_key": "business_name", "source": source_tag("business_name"), "expected": "Exact Udyam certificate name"},
        {"label": "Registration number (Udyam)", "value": val("udyam_registration_number"), "field_key": "udyam_registration_number", "source": source_tag("udyam_registration_number"), "expected": "Udyam Registration Number (if accepted by Meta)"},
        {"label": "Business address", "value": val("business_address"), "field_key": "business_address", "source": source_tag("business_address"), "expected": "Same address as Business Portfolio & certificate"},
        {"label": "City / District", "value": val("city_district"), "field_key": "city_district", "source": source_tag("city_district"), "expected": "Consistent with certificate"},
        {"label": "State", "value": val("state"), "field_key": "state", "source": source_tag("state"), "expected": "Consistent with certificate"},
        {"label": "PIN code", "value": val("pin_code"), "field_key": "pin_code", "source": source_tag("pin_code"), "expected": "Consistent with certificate"},
        {"label": "Business phone number", "value": val("mobile_number"), "field_key": "mobile_number", "source": source_tag("mobile_number"), "expected": "Genuine number from certificate / business"},
        {"label": "Website", "value": val("website"), "field_key": "website", "source": source_tag("website"), "expected": "Actual HTTPS business website"},
    ]

    orig_pdf = state.get("original_pdf")
    step5_doc = {
        "filename": orig_pdf.get("filename") if orig_pdf else "",
        "sha256": orig_pdf.get("sha256") if orig_pdf else "",
        "readable": bool(orig_pdf.get("readable")) if orig_pdf else False,
        "hash_verified": bool(orig_pdf.get("hash_verified")) if orig_pdf else False,
        "entered_document_type": val("meta_document_type"),
        "original_extracted_name": orig_extracted.get("business_name", ""),
        "original_extracted_reg_no": orig_extracted.get("udyam_registration_number", ""),
        "current_name_matches_pdf": (
            bool(orig_extracted.get("business_name"))
            and val("business_name") == orig_extracted.get("business_name", "").strip()
        ),
        "current_reg_no_matches_pdf": (
            bool(orig_extracted.get("udyam_registration_number"))
            and val("udyam_registration_number").upper() == orig_extracted.get("udyam_registration_number", "").strip().upper()
        ),
    }

    return {
        "is_demo": is_demo,
        "safety_notice": (
            "This companion tool operates 100% locally with NO browser automation and NO anti-detection evasion. "
            "Complete all steps manually in your regular browser to stay safe from Meta automation detection."
        ),
        "step2_business_portfolio": {
            "title": "Step 2: Business Portfolio Information",
            "url": "https://business.facebook.com/latest/settings/business_info",
            "fields": step2_fields,
            "instructions": [
                "If Meta asks which Business Portfolio to manage, select the correct portfolio yourself.",
                "Ensure you have full control of the Business Portfolio.",
                "Enter exact values from the table above and save, then verify changes succeeded.",
                "Meta notes that editing business details after verification requires verifying again.",
            ],
        },
        "step3_whatsapp_account": {
            "title": "Step 3: Create WhatsApp Business Account",
            "url": "https://business.facebook.com/latest/settings/whatsapp_accounts",
            "fields": step3_fields,
            "instructions": [
                "Check existing WhatsApp Accounts first to avoid creating a duplicate account.",
                "Use exact business name from the Udyam certificate and category 'Professional Services'.",
                "If a CAPTCHA appears, stop and complete it manually. Never bypass CAPTCHA.",
                "Review all fields carefully before clicking Create in Meta.",
            ],
        },
        "step4_security_centre": {
            "title": "Step 4: Meta Security Centre – Business Verification",
            "url": "https://business.facebook.com/latest/settings/security_center",
            "fields": step4_fields,
            "instructions": [
                "Navigate to Security Centre -> Business Verification (if shown 'Ineligible for verification', do not force submission unless prompted by another Meta product).",
                "Fixed selections: Country = India, Business type = Sole Proprietorship (permanent).",
                "Registration status follows dashboard Step 2 config (default 'Registered', matching the Udyam certificate); upload the genuine Udyam/MSME certificate in Meta's document step.",
                "If a business-selection popup appears and your business is not listed, select 'My business isn't listed' / 'None of these match' — never pick an unrelated business.",
                "For phone verification, select Text Message (SMS) if available, request the code, and enter the OTP manually. Never bypass OTP or CAPTCHA.",
            ],
        },
        "step5_document_upload": {
            "title": "Step 5: Document Upload",
            "document": step5_doc,
            "instructions": [
                "Select the registration / business licence document category in Meta that accurately describes your original Udyam/MSME certificate.",
                "Upload your original, unmodified Udyam/MSME certificate PDF.",
                "Confirm the PDF is clear/readable and business name + registration number match entered fields.",
                "If Meta requires additional documentation, stop and review before uploading.",
            ],
        },
        "step6_final_verification": {
            "title": "Step 6: Final Verification & Mandatory Human Gate",
            "instructions": [
                "Verify every item against your original Udyam certificate and live Meta form.",
                "STOP before clicking Meta's final Submit button. Review complete information and give explicit manual approval.",
                "Remember: Submission and successful verification are two different outcomes. Only treat verification as succeeded once Meta confirms it.",
            ],
        },
    }


def export_markdown_checklist(state: dict[str, Any], audit: dict[str, Any]) -> str:
    """Generate a clean, comprehensive Markdown report & manual checklist."""
    guide = build_meta_mapping_guide(state)
    fields = state.get("fields", {})
    custom_fields = state.get("custom_fields", [])
    checklist = state.get("checklist", {})
    orig_pdf = state.get("original_pdf")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    lines: list[str] = [
        "# Meta Business Portfolio, WhatsApp Account & Business Verification Checklist",
        "",
        f"Generated locally: {now}",
        "",
        "> **Safety Notice:** This file was generated locally without browser automation, anti-detection tools, or credential capture. Complete all Meta actions manually in your own regular browser.",
        "",
    ]

    if state.get("is_demo"):
        lines.extend([
            "> **WARNING — DEMO DATA ONLY:** This profile contains fictional sample data. Do NOT submit this data to Meta.",
            "",
        ])

    # Step 1: Extracted & Current Profile
    lines.extend([
        "## Step 1: Business Profile Summary (Source of Truth)",
        "",
    ])
    if orig_pdf:
        lines.append(f"- **Original PDF:** `{orig_pdf.get('filename')}`")
        lines.append(f"- **SHA-256 (Unmodified Fingerprint):** `{orig_pdf.get('sha256')}`")
        lines.append(f"- **Readable:** {'Yes' if orig_pdf.get('readable') else 'No'} | **Hash Verified:** {'Yes' if orig_pdf.get('hash_verified') else 'No'} | **Pages:** {orig_pdf.get('page_count')}")
    else:
        lines.append("- **Original PDF:** Not uploaded yet.")

    lines.extend([
        "",
        "| Field | Current Value | Original PDF Value | Source |",
        "|---|---|---|---|",
    ])
    for key, f in fields.items():
        cur = str(f.get("value", "") or "").replace("\n", " ")
        ext = str(f.get("extracted_value", "") or "").replace("\n", " ")
        src = f.get("source", "missing")
        lines.append(f"| {f.get('label', key)} | {cur or '_(missing)_'} | {ext or '_—_'} | `{src}` |")

    if custom_fields:
        lines.extend(["", "### Additional Custom Fields (Manually Added)", "", "| Field | Value |", "|---|---|"])
        for cf in custom_fields:
            lines.append(f"| {cf.get('label', '')} | {cf.get('value', '')} |")

    # Automated Audit Summary
    lines.extend([
        "",
        "## Consistency & Validation Audit",
        "",
        f"- **Status:** {'READY FOR MANUAL REVIEW' if audit.get('is_valid') else 'ACTION REQUIRED'} ({audit.get('error_count', 0)} errors, {audit.get('warning_count', 0)} warnings, {audit.get('passed_count', 0)} passed)",
    ])
    if audit.get("errors"):
        lines.append("\n### Errors / Missing Required Items\n")
        for err in audit["errors"]:
            lines.append(f"- [ ] **{err['field']}**: {err['message']}")
    if audit.get("warnings"):
        lines.append("\n### Warnings / Verify Carefully\n")
        for w in audit["warnings"]:
            lines.append(f"- [ ] **{w['field']}**: {w['message']}")

    # Steps 2-6
    for step_key in ("step2_business_portfolio", "step3_whatsapp_account", "step4_security_centre"):
        sec = guide[step_key]
        lines.extend([
            "",
            f"## {sec['title']}",
            "",
            f"- **Open URL:** `{sec['url']}`",
            "",
            "| Meta Field | Exact Value to Enter | Rule / Expected |",
            "|---|---|---|",
        ])
        for item in sec["fields"]:
            val_disp = item["value"] or "_MISSING — DO NOT FABRICATE_"
            lines.append(f"| {item['label']} | `{val_disp}` | {item['expected']} |")
        lines.append("")
        for instr in sec["instructions"]:
            lines.append(f"- {instr}")

    # Step 5
    doc = guide["step5_document_upload"]["document"]
    lines.extend([
        "",
        "## Step 5: Document Upload",
        "",
        f"- **Original Certificate File:** `{doc['filename'] or 'Not uploaded'}`",
        f"- **SHA-256 Verified Unchanged:** {'Yes' if doc['hash_verified'] else 'No'}",
        f"- **Entered Meta Document Category:** {doc['entered_document_type'] or '_Inspect Meta options and choose accurately_'}",
        f"- **Business Name Matches Original PDF:** {'Yes' if doc['current_name_matches_pdf'] else 'Check manually'}",
        f"- **Registration Number Matches Original PDF:** {'Yes' if doc['current_reg_no_matches_pdf'] else 'Check manually'}",
        "",
    ])
    for instr in guide["step5_document_upload"]["instructions"]:
        lines.append(f"- {instr}")

    # Step 6 Final Checklist
    s6 = checklist.get("step6_final_gate", {})
    checks = [
        ("country_india_confirmed", "Country: India"),
        ("business_type_sole_proprietorship_confirmed", "Business type: Sole Proprietorship"),
        ("name_matches_udyam_certificate", "Business name matches Udyam certificate exactly"),
        ("registration_number_accurate", "Registration number is accurate"),
        ("address_matches_certificate", "Business address, city, state, and PIN match certificate"),
        ("phone_number_genuine", "Phone number is genuine"),
        ("website_genuine_https", "Website is genuine HTTPS (if required)"),
        ("original_udyam_uploaded", "Original unmodified Udyam certificate is uploaded"),
        ("phone_verification_completed", "Phone verification (OTP) is completed manually"),
        ("ready_for_manual_meta_submit", "Explicitly approved ready for manual submission in Meta"),
    ]
    lines.extend(["", "## Step 6: Final Verification Checklist (Mandatory Human Gate)", ""])
    for key, label in checks:
        mark = "x" if s6.get(key) else " "
        lines.append(f"- [{mark}] {label}")

    lines.extend([
        "",
        f"- **Post-submission Meta Status Observed:** {s6.get('post_submission_meta_status') or '_Not submitted yet_'}",
        f"- **Notes:** {s6.get('post_submission_notes') or '_None_'}",
        "",
        "> **Important:** Submission and successful verification are two different outcomes. Do not consider verification succeeded until Meta explicitly confirms it.",
        "",
    ])
    return "\n".join(lines)


def export_json_payload(state: dict[str, Any], audit: dict[str, Any]) -> dict[str, Any]:
    """Build clean JSON export containing extracted original snapshot, working profile,
    custom fields, audit, and checklist.
    """
    return {
        "exported_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "is_demo": bool(state.get("is_demo")),
        "safety_notice": (
            "Local-only profile companion. No browser automation, no anti-detection evasion, no automatic submission."
        ),
        "original_pdf": state.get("original_pdf"),
        "original_extracted": state.get("original_extracted"),
        "current_profile": {k: v.get("value", "") for k, v in state.get("fields", {}).items()},
        "field_provenance": {
            k: {"value": v.get("value", ""), "extracted_value": v.get("extracted_value", ""), "source": v.get("source", "missing")}
            for k, v in state.get("fields", {}).items()
        },
        "custom_fields": state.get("custom_fields", []),
        "audit_summary": {
            "is_valid": audit.get("is_valid"),
            "error_count": audit.get("error_count"),
            "warning_count": audit.get("warning_count"),
            "errors": audit.get("errors"),
            "warnings": audit.get("warnings"),
            "final_gate": audit.get("final_gate"),
        },
        "checklist": state.get("checklist"),
    }
