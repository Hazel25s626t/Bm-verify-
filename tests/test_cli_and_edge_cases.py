"""Additional tests for CLI commands, tabular PDF extraction, and Step 6 gate."""

from __future__ import annotations

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle

from bm_verify.cli import main as cli_main
from bm_verify.pdf_extractor import extract_udyam_from_pdf_path
from bm_verify.profile_store import ProfileStore
from bm_verify.validator import validate_profile


def _create_tabular_udyam_pdf(path: Path) -> None:
    doc = SimpleDocTemplate(str(path), pagesize=A4)
    data = [
        ["Field", "Details"],
        ["Udyam Registration Number", "UDYAM-KA-03-0088776"],
        ["Name of Enterprise", "RAO TECHWORKS"],
        ["Name of Proprietor", "VIJAY RAO"],
        ["Flat/Block No.", "402, SAI RESIDENCY"],
        ["Road/Street/Lane", "MG ROAD"],
        ["City", "BENGALURU"],
        ["State", "KARNATAKA"],
        ["Pin Code", "560001"],
        ["Mobile No.", "+91 98450 11223"],
        ["Major Activity", "SERVICES"],
        ["Date of Udyam Registration", "05/01/2024"],
    ]
    tbl = Table(data, colWidths=[210, 280])
    tbl.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]))
    doc.build([tbl])


def test_extract_tabular_udyam_pdf(tmp_path: Path) -> None:
    pdf = tmp_path / "tabular_udyam.pdf"
    _create_tabular_udyam_pdf(pdf)

    extracted = extract_udyam_from_pdf_path(pdf)
    f = extracted.extracted_fields

    assert f["udyam_registration_number"] == "UDYAM-KA-03-0088776"
    assert f["business_name"] == "RAO TECHWORKS"
    assert f["proprietor_name"] == "VIJAY RAO"
    assert "SAI RESIDENCY" in f["business_address"]
    assert "MG ROAD" in f["business_address"]
    assert f["city_district"] == "BENGALURU"
    assert f["state"] == "KARNATAKA"
    assert f["pin_code"] == "560001"
    assert f["mobile_number"] == "9845011223"
    assert f["major_activity"] == "SERVICES"
    assert f["website"] == ""


def test_cli_extract_edit_add_custom_validate_export(tmp_path: Path) -> None:
    pdf = tmp_path / "tabular_udyam.pdf"
    _create_tabular_udyam_pdf(pdf)
    data_dir = tmp_path / "cli_data"
    json_out = tmp_path / "out.json"
    md_out = tmp_path / "out.md"

    assert cli_main(["--data-dir", str(data_dir), "extract", str(pdf)]) == 0
    assert cli_main(["--data-dir", str(data_dir), "edit", "website", "https://raotechworks.in"]) == 0
    assert cli_main(["--data-dir", str(data_dir), "add-field", "GSTIN", "29ABCDE1234F1Z5"]) == 0
    assert cli_main(["--data-dir", str(data_dir), "sync-whatsapp"]) == 0
    assert (
        cli_main(
            [
                "--data-dir",
                str(data_dir),
                "export",
                "--json-out",
                str(json_out),
                "--md-out",
                str(md_out),
            ]
        )
        == 0
    )
    assert cli_main(["--data-dir", str(data_dir), "validate"]) == 0
    assert json_out.exists()
    assert md_out.exists()
    assert "RAO TECHWORKS" in md_out.read_text(encoding="utf-8")
    assert "29ABCDE1234F1Z5" in md_out.read_text(encoding="utf-8")


def test_step6_manual_confirmation_gate(tmp_path: Path) -> None:
    pdf = tmp_path / "tabular_udyam.pdf"
    _create_tabular_udyam_pdf(pdf)

    store = ProfileStore(tmp_path / "gate_data")
    store.ingest_pdf_bytes(pdf.read_bytes(), "tabular_udyam.pdf")
    store.update_field("website", "https://raotechworks.in")
    store.update_field("meta_registration_status", "Registered Business (Udyam)")
    store.sync_whatsapp_from_business_name()

    # Before manual Step 6 confirmations -> NOT ready yet
    audit1 = validate_profile(store.get_state(), store.reverify_original_pdf())
    assert audit1["is_valid"] is True
    assert audit1["final_gate"]["ready_for_manual_submission"] is False
    assert audit1["final_gate"]["status"] == "awaiting_manual_confirmation"

    # User manually ticks every Step 6 confirmation + explicit approval
    store.update_checklist(
        {
            "step6_final_gate": {
                "country_india_confirmed": True,
                "business_type_sole_proprietorship_confirmed": True,
                "name_matches_udyam_certificate": True,
                "registration_number_accurate": True,
                "address_matches_certificate": True,
                "phone_number_genuine": True,
                "website_genuine_https": True,
                "original_udyam_uploaded": True,
                "phone_verification_completed": True,
                "ready_for_manual_meta_submit": True,
            }
        }
    )
    audit2 = validate_profile(store.get_state(), store.reverify_original_pdf())
    assert audit2["final_gate"]["ready_for_manual_submission"] is True
    assert audit2["final_gate"]["status"] == "ready_for_manual_submission"
