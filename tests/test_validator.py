"""Tests for Consistency & Pre-Submission Audit Engine."""

from __future__ import annotations

from pathlib import Path

from bm_verify.profile_store import ProfileStore
from bm_verify.validator import validate_profile


def test_validator_catches_missing_fields_and_placeholders(tmp_path: Path) -> None:
    store = ProfileStore(tmp_path / "data")
    state = store.start_blank()

    audit = validate_profile(state)
    assert audit["is_valid"] is False
    assert any(e["field"] == "original_pdf" for e in audit["errors"])
    assert any(e["field"] == "business_name" for e in audit["errors"])
    assert any(e["field"] == "website" for e in audit["errors"])
    assert any(e["field"] == "mobile_number" for e in audit["errors"])

    # Fake / placeholder website and phone MUST be rejected
    store.update_field("business_name", "MY REAL ENTERPRISE")
    store.update_field("udyam_registration_number", "UDYAM-BR-10-0012345")
    store.update_field("business_address", "Shop 5, Main Road, Patna, Bihar - 800001")
    store.update_field("city_district", "Patna")
    store.update_field("state", "Bihar")
    store.update_field("pin_code", "800001")
    store.update_field("mobile_number", "9876543210")
    store.update_field("website", "http://example.com")

    audit2 = validate_profile(store.get_state())
    assert any(e["code"] == "invalid_or_missing_phone" for e in audit2["errors"])
    assert any(e["code"] == "invalid_or_missing_website" for e in audit2["errors"])

    # Valid HTTPS genuine website and valid Indian mobile pass those checks
    store.update_field("mobile_number", "9123456789")
    store.update_field("website", "https://myrealenterprise.in")
    audit3 = validate_profile(store.get_state())
    assert not any(e["field"] == "mobile_number" for e in audit3["errors"])
    assert not any(e["field"] == "website" for e in audit3["errors"])
    assert any(p["code"] == "website_valid" for p in audit3["passed"])
    assert any(p["code"] == "phone_valid" for p in audit3["passed"])


def test_validator_flags_pdf_mismatch_when_edited(tmp_path: Path) -> None:
    store = ProfileStore(tmp_path / "data")
    state = store.load_demo_data()
    assert state["is_demo"] is True
    audit_demo = validate_profile(state)
    assert audit_demo["is_valid"] is False
    assert any(e["code"] == "demo_data_active" for e in audit_demo["errors"])

    # Simulate a real extracted state without demo flag
    real_like = store.get_state()
    real_like["is_demo"] = False
    real_like["original_pdf"] = {
        "filename": "cert.pdf",
        "sha256": "a" * 64,
        "readable": True,
        "hash_verified": True,
        "is_scanned_or_image_only": False,
    }
    real_like["fields"]["business_name"]["value"] = "DIFFERENT EDITED NAME"
    real_like["fields"]["business_name"]["extracted_value"] = "ORIGINAL UDYAM NAME"
    real_like["fields"]["business_name"]["source"] = "edited"
    real_like["fields"]["website"]["value"] = "https://realbusiness.co.in"
    real_like["fields"]["mobile_number"]["value"] = "9835012345"

    audit = validate_profile(real_like)
    assert any(w["code"] == "pdf_mismatch_business_name" for w in audit["warnings"])
    assert audit["pdf_mismatch_count"] >= 1
    assert audit["final_gate"]["ready_for_manual_submission"] is False
