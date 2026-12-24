"""Tests for ProfileStore: PDF ingestion, manual add/edit, reset-to-PDF,
custom fields, and original PDF immutability.
"""

from __future__ import annotations

from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from bm_verify.pdf_extractor import compute_sha256
from bm_verify.profile_store import ProfileStore


def _create_sample_cert(path: Path) -> bytes:
    c = canvas.Canvas(str(path), pagesize=A4)
    lines = [
        "GOVERNMENT OF INDIA",
        "MINISTRY OF MICRO, SMALL AND MEDIUM ENTERPRISES",
        "UDYAM REGISTRATION CERTIFICATE",
        "1. UDYAM REGISTRATION NUMBER: UDYAM-BR-10-0012345",
        "2. NAME OF ENTERPRISE: SHARMA ENTERPRISES",
        "3. NAME OF PROPRIETOR: RAMESH KUMAR SHARMA",
        "4. OFFICIAL ADDRESS OF ENTERPRISE:",
        "SHOP NO 12, BORING ROAD, PATNA, BIHAR - 800001",
        "5. MAJOR ACTIVITY: SERVICES",
    ]
    y = 780
    for line in lines:
        c.drawString(50, y, line)
        y -= 20
    c.save()
    return path.read_bytes()


def test_manual_add_edit_reset_and_custom_fields(tmp_path: Path) -> None:
    pdf_path = tmp_path / "udyam.pdf"
    pdf_bytes = _create_sample_cert(pdf_path)
    orig_sha = compute_sha256(pdf_bytes)

    store = ProfileStore(tmp_path / "data")
    state = store.ingest_pdf_bytes(pdf_bytes, "udyam.pdf")

    # Verify PDF provenance & untouched bytes
    assert state["fields"]["business_name"]["value"] == "SHARMA ENTERPRISES"
    assert state["fields"]["business_name"]["source"] == "pdf"
    assert state["fields"]["udyam_registration_number"]["value"] == "UDYAM-BR-10-0012345"
    assert state["fields"]["mobile_number"]["value"] == ""
    assert state["fields"]["mobile_number"]["source"] == "missing"
    assert state["fields"]["website"]["value"] == ""
    assert state["fields"]["country"]["value"] == "India"
    assert state["fields"]["business_type"]["value"] == "Sole Proprietorship"

    # 1. Manually ADD missing fields (website, mobile_number, official_email)
    f_web = store.update_field("website", "https://sharmaenterprises.in")
    assert f_web["source"] == "manual_added"
    assert f_web["extracted_value"] == ""

    f_mob = store.update_field("mobile_number", "9431012345")
    assert f_mob["source"] == "manual_added"

    # 2. Manually EDIT an extracted field -> source becomes 'edited', original preserved!
    f_biz = store.update_field("business_name", "SHARMA ENTERPRISES (EDITED)")
    assert f_biz["source"] == "edited"
    assert f_biz["extracted_value"] == "SHARMA ENTERPRISES"
    assert store.get_original_extracted()["business_name"] == "SHARMA ENTERPRISES"

    # 3. Reset edited field back to exact PDF value
    f_biz_reset = store.reset_field_to_pdf("business_name")
    assert f_biz_reset["value"] == "SHARMA ENTERPRISES"
    assert f_biz_reset["source"] == "pdf"

    # 4. Reset manually added website -> returns to missing (never fabricates!)
    f_web_reset = store.reset_field_to_pdf("website")
    assert f_web_reset["value"] == ""
    assert f_web_reset["source"] == "missing"

    # 5. Add, edit, and delete custom fields
    cf = store.add_custom_field("GSTIN", "10ABCDE1234F1Z5")
    assert cf["label"] == "GSTIN"
    assert cf["value"] == "10ABCDE1234F1Z5"
    cf_edited = store.update_custom_field(cf["id"], label="GST Number", value="10ABCDE1234F1Z5")
    assert cf_edited["label"] == "GST Number"
    assert len(store.get_state()["custom_fields"]) == 1
    store.delete_custom_field(cf["id"])
    assert len(store.get_state()["custom_fields"]) == 0

    # 6. Verify stored original PDF is completely untouched & reverifies cleanly
    reverify = store.reverify_original_pdf()
    assert reverify["verified"] is True
    assert reverify["hash_matches"] is True
    assert compute_sha256(Path(state["original_pdf"]["stored_path"]).read_bytes()) == orig_sha
