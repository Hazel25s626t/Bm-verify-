"""Tests for Udyam/MSME certificate PDF extraction across realistic layouts."""

from __future__ import annotations

from pathlib import Path

import pymupdf
import pytest
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from bm_verify.pdf_extractor import compute_sha256, extract_udyam_from_pdf_path


def _make_official_udyam_pdf(path: Path) -> None:
    """Create a realistic official-style Indian Udyam Registration Certificate PDF
    (fictional data used solely inside pytest tmp_path).
    """
    c = canvas.Canvas(str(path), pagesize=A4)
    lines = [
        "GOVERNMENT OF INDIA",
        "MINISTRY OF MICRO, SMALL AND MEDIUM ENTERPRISES",
        "UDYAM REGISTRATION CERTIFICATE",
        "1. UDYAM REGISTRATION NUMBER: UDYAM-BR-10-0012345",
        "2. NAME OF ENTERPRISE: SHARMA ENTERPRISES",
        "3. NAME OF PROPRIETOR / PROMOTER: RAMESH KUMAR SHARMA",
        "4. TYPE OF ENTERPRISE: MICRO",
        "5. CONSTITUTION: PROPRIETARY",
        "6. OFFICIAL ADDRESS OF ENTERPRISE:",
        "SHOP NO 12, WARD 4, BORING ROAD",
        "PATNA, BIHAR - 800001",
        "7. MOBILE NO.: +91 94310 12345",
        "8. DATE OF INCORPORATION: 10/05/2022",
        "9. DATE OF COMMENCEMENT OF PRODUCTION/BUSINESS: 15/05/2022",
        "10. DATE OF UDYAM REGISTRATION: 18/05/2022",
        "11. MAJOR ACTIVITY: SERVICES",
        "12. NIC 2 DIGIT: 62 - Computer programming, consultancy and related activities",
        "13. NIC 5 DIGIT: 62099 - Other computer related activities n.e.c.",
        "14. DIC: PATNA",
    ]
    y = 790
    for line in lines:
        c.drawString(50, y, line)
        y -= 18
    c.save()


def _make_minimal_no_phone_pdf(path: Path) -> None:
    """Create a tabular MSME/Udyam PDF with bilingual Devanagari+English labels,
    missing mobile number and missing website.
    """
    c = canvas.Canvas(str(path), pagesize=A4)
    lines = [
        "GOVERNMENT OF INDIA / GOVERNMENT OF INDIA",
        "UDYAM REGISTRATION CERTIFICATE",
        "UDYAM REGISTRATION NUMBER: UDYAM-DL-05-0098765",
        "NAME OF ENTERPRISE: VERMA CONSULTANCY SERVICES",
        "NAME OF PROPRIETOR: ANIL VERMA",
        "Official Address: G-14, LAJPAT NAGAR II, NEW DELHI, DELHI - 110024",
        "STATE: DELHI",
        "PIN CODE: 110024",
        "MAJOR ACTIVITY: SERVICES",
        "ENTERPRISE CLASSIFICATION: MICRO",
        "DATE OF INCORPORATION: 01/08/2023",
        "DATE OF UDYAM REGISTRATION: 04/08/2023",
        "Website: https://udyamregistration.gov.in",
    ]
    y = 790
    for line in lines:
        c.drawString(50, y, line)
        y -= 20
    c.save()


def _make_bilingual_pdf(path: Path) -> None:
    """Create a PDF with bilingual Devanagari + English labels."""
    doc = pymupdf.open()
    page = doc.new_page()
    # Use Unicode font or standard Latin+Devanagari text via fitz
    lines = [
        "भारत सरकार / GOVERNMENT OF INDIA",
        "सूक्ष्म, लघु और मध्यम उद्यम मंत्रालय / MINISTRY OF MICRO, SMALL AND MEDIUM ENTERPRISES",
        "UDYAM REGISTRATION CERTIFICATE",
        "1. UDYAM REGISTRATION NUMBER: UDYAM-MH-12-0045678",
        "2. NAME OF ENTERPRISE: DESAI TECH SOLUTIONS",
        "3. NAME OF PROPRIETARY CONCERN: SANJAY DESAI",
        "4. OFFICIAL ADDRESS OF ENTERPRISE:",
        "PLOT 7, MIDC ROAD, ANDHERI EAST",
        "MUMBAI, MAHARASHTRA - 400093",
        "5. MAJOR ACTIVITY: SERVICES",
        "6. DATE OF UDYAM REGISTRATION: 22/11/2023",
    ]
    y = 50
    for line in lines:
        page.insert_text((50, y), line, fontsize=11)
        y += 20
    doc.save(str(path))
    doc.close()


def _make_image_only_scanned_pdf(path: Path) -> None:
    """Create a PDF containing only a blank image (no selectable text layer)."""
    doc = pymupdf.open()
    page = doc.new_page()
    # Draw a blank rectangle so PDF has an image/drawable but zero text
    shape = page.new_shape()
    shape.draw_rect(pymupdf.Rect(50, 50, 300, 200))
    shape.finish(color=(0.2, 0.2, 0.2), fill=(0.95, 0.95, 0.95))
    shape.commit()
    doc.save(str(path))
    doc.close()


def test_extract_official_udyam_pdf(tmp_path: Path) -> None:
    pdf = tmp_path / "udyam_sharma.pdf"
    _make_official_udyam_pdf(pdf)
    before_sha = compute_sha256(pdf.read_bytes())

    doc = extract_udyam_from_pdf_path(pdf)
    after_sha = compute_sha256(pdf.read_bytes())

    assert before_sha == after_sha, "Original PDF must never be modified"
    assert doc.readable is True
    assert doc.is_scanned_or_image_only is False
    assert doc.sha256 == before_sha

    f = doc.extracted_fields
    assert f["udyam_registration_number"] == "UDYAM-BR-10-0012345"
    assert f["business_name"] == "SHARMA ENTERPRISES"
    assert f["proprietor_name"] == "RAMESH KUMAR SHARMA"
    assert "BORING ROAD" in f["address_line"]
    assert f["city_district"] == "PATNA"
    assert f["state"] == "BIHAR"
    assert f["pin_code"] == "800001"
    assert "SHOP NO 12" in f["business_address"]
    assert "800001" in f["business_address"]
    assert f["mobile_number"] == "9431012345"
    assert f["enterprise_type"] == "MICRO"
    assert f["constitution"] == "PROPRIETARY"
    assert f["major_activity"] == "SERVICES"
    assert "62099" in f["nic_5_digit"]
    assert f["dic_name"] == "PATNA"
    # Website is NOT printed on the certificate — must NEVER be fabricated!
    assert f["website"] == ""


def test_extract_minimal_pdf_never_fabricates_missing_fields(tmp_path: Path) -> None:
    pdf = tmp_path / "udyam_minimal.pdf"
    _make_minimal_no_phone_pdf(pdf)

    doc = extract_udyam_from_pdf_path(pdf)
    f = doc.extracted_fields

    assert f["udyam_registration_number"] == "UDYAM-DL-05-0098765"
    assert f["business_name"] == "VERMA CONSULTANCY SERVICES"
    assert f["proprietor_name"] == "ANIL VERMA"
    assert f["city_district"] == "NEW DELHI"
    assert f["state"] == "DELHI"
    assert f["pin_code"] == "110024"
    # Mobile number is absent -> must remain empty
    assert f["mobile_number"] == ""
    # Government portal URL must NOT be extracted as business website!
    assert f["website"] == ""
    assert any("Mobile number" in note for note in doc.extraction_notes)
    assert any("website" in note.lower() for note in doc.extraction_notes)


def test_extract_bilingual_pdf(tmp_path: Path) -> None:
    pdf = tmp_path / "udyam_bilingual.pdf"
    _make_bilingual_pdf(pdf)

    doc = extract_udyam_from_pdf_path(pdf)
    f = doc.extracted_fields

    assert f["udyam_registration_number"] == "UDYAM-MH-12-0045678"
    assert f["business_name"] == "DESAI TECH SOLUTIONS"
    assert f["proprietor_name"] == "SANJAY DESAI"
    assert f["city_district"] == "MUMBAI"
    assert f["state"] == "MAHARASHTRA"
    assert f["pin_code"] == "400093"


def test_scanned_image_only_pdf_detected_without_fabrication(tmp_path: Path) -> None:
    pdf = tmp_path / "scanned.pdf"
    _make_image_only_scanned_pdf(pdf)

    doc = extract_udyam_from_pdf_path(pdf)
    assert doc.readable is True
    assert doc.is_scanned_or_image_only is True
    assert doc.extracted_fields["business_name"] == ""
    assert doc.extracted_fields["udyam_registration_number"] == ""
    assert any("scanned" in n.lower() for n in doc.extraction_notes)


def test_invalid_non_pdf_rejected(tmp_path: Path) -> None:
    fake = tmp_path / "not_a_pdf.pdf"
    fake.write_text("hello world plain text", encoding="utf-8")
    with pytest.raises(ValueError, match="valid PDF"):
        extract_udyam_from_pdf_path(fake)
