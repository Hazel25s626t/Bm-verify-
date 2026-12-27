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


def test_extract_2026_official_udyam_certificate_layout(tmp_path: Path) -> None:
    """Regression test for the official 2025/2026 udyamregistration.gov.in PDF layout
    (fictional synthetic business data, exact official portal structure including
    'OFFICAL ADDRESS OF ENTERPRISE' spelling, classification table, 4-column address
    table, Page 2 registration date, and MSME-DFO).
    """
    pdf = tmp_path / "udyam_2026_official.pdf"
    doc = pymupdf.open()
    p1 = doc.new_page()
    # Reproduce exact vertical-centering & table structure of official 2025/2026 Udyam PDF
    p1.insert_text((56, 162), "UDYAM REGISTRATION", fontsize=10)
    p1.insert_text((220, 168), "NUMBER   UDYAM-UP-50-0250812", fontsize=10)
    p1.insert_text((58, 198), "NAME OF ENTERPRISE", fontsize=10)
    p1.insert_text((220, 198), "A J TRADERS", fontsize=10)
    p1.insert_text((56, 246), "TYPE OF ENTERPRISE *", fontsize=10)
    p1.insert_text((214, 232), "SNo.  Classification Year  Enterprise Type  Classification Date", fontsize=9)
    p1.insert_text((223, 248), "1  2026-27  Micro  13/04/2026", fontsize=9)
    p1.insert_text((223, 265), "2  2025-26  Micro  12/01/2026", fontsize=9)
    p1.insert_text((300, 300), "TRADING", fontsize=10)
    p1.insert_text((73, 314), "MAJOR ACTIVITY", fontsize=10)
    p1.insert_text((210, 326), "[For availing benefits of Priority Sector Lending(PSL) ONLY]", fontsize=9)
    p1.insert_text((59, 345), "SOCIAL CATEGORY OF", fontsize=10)
    p1.insert_text((210, 352), "ENTREPRENEUR  OBC", fontsize=10)
    p1.insert_text((71, 395), "NAME OF UNIT(S)  1  A J TRADERS", fontsize=10)
    p1.insert_text((59, 460), "OFFICAL ADDRESS OF ENTERPRISE", fontsize=10)
    p1.insert_text((209, 442), "Flat/Door/Block No.  MISHRPUR CHAURAHA  Name of Premises/Building  RAJU GUPTA MARKET", fontsize=9)
    p1.insert_text((209, 472), "Village/Town  MISHRPUR  Block  BAKSHI KA TALAB", fontsize=9)
    p1.insert_text((209, 496), "Road/Street/Lane  KURSI ROAD  City  LUCKNOW", fontsize=9)
    p1.insert_text((209, 518), "State  UTTAR PRADESH  District  LUCKNOW , Pin 226026", fontsize=9)
    p1.insert_text((209, 540), "Mobile  9305314868  Email:  sample.traders@gmal.com", fontsize=9)
    p1.insert_text((48, 580), "DATE OF INCORPORATION / REGISTRATION OF ENTERPRISE  02/03/2021", fontsize=10)
    p1.insert_text((46, 632), "DATE OF COMMENCEMENT OF PRODUCTION/BUSINESS  02/03/2021", fontsize=10)
    p1.insert_text((49, 700), "NATIONAL INDUSTRY CLASSIFICATION CODE(S)", fontsize=10)
    p1.insert_text((209, 676), "SNo.  NIC 2 Digit  NIC 4 Digit  NIC 5 Digit  Activity", fontsize=9)
    p1.insert_text((209, 692), "1  47 - Retail trade, except of motor vehicles and motorcycles", fontsize=8)
    p1.insert_text((209, 706), "4799 - Other retail sale not in stores, stalls or markets", fontsize=8)
    p1.insert_text((209, 720), "47990 - Other retail sale not in stores, stalls or markets  Trading", fontsize=8)

    p2 = doc.new_page()
    p2.insert_text((74, 42), "DATE OF UDYAM", fontsize=10)
    p2.insert_text((230, 46), "12/01/2026", fontsize=10)
    p2.insert_text((78, 56), "REGISTRATION", fontsize=10)
    p2.insert_text((46, 96), "Disclaimer: This is computer generated statement, no signature required. Printed from https://udyamregistration.gov.in &", fontsize=9)
    p2.insert_text((46, 135), "For any assistance, you may contact:", fontsize=10)
    p2.insert_text((46, 165), "1. District Industries", fontsize=10)
    p2.insert_text((211, 169), "LUCKNOW ( UTTAR PRADESH )", fontsize=10)
    p2.insert_text((46, 178), "Centre:", fontsize=10)
    p2.insert_text((46, 205), "2. MSME-DFO:  KANPUR ( UTTAR PRADESH )", fontsize=10)

    doc.save(str(pdf))
    doc.close()

    res = extract_udyam_from_pdf_path(pdf)
    f = res.extracted_fields
    assert f["business_name"] == "A J TRADERS"
    assert f["udyam_registration_number"] == "UDYAM-UP-50-0250812"
    assert f["proprietor_name"] == ""
    assert f["enterprise_type"] == "Micro"
    assert f["major_activity"].upper() == "TRADING"
    assert "47990" in f["business_activity"]
    assert "MISHRPUR CHAURAHA" in f["address_line"]
    assert "KURSI ROAD" in f["address_line"]
    assert f["city_district"] == "LUCKNOW"
    assert f["state"] == "UTTAR PRADESH"
    assert f["pin_code"] == "226026"
    assert f["mobile_number"] == "9305314868"
    assert f["official_email"] == "sample.traders@gmal.com"
    assert f["website"] == ""
    assert f["date_of_incorporation"] == "02/03/2021"
    assert f["date_of_commencement"] == "02/03/2021"
    assert f["date_of_udyam_registration"] == "12/01/2026"
    assert "47 - Retail trade" in f["nic_2_digit"]
    assert "47990 - Other retail" in f["nic_5_digit"]
    assert "LUCKNOW" in f["dic_name"]
    assert "KANPUR" in f["msme_di"]


def test_repeated_address_components_are_deduped_and_major_activity_validated(tmp_path: Path) -> None:
    """Regression (real 2026 Udyam layout): Flat/Village/Block/Road often repeat the
    same town token (e.g. Flat=ARA, Premises=PIRO, Village=PIRO, Block=ARA, Road=ARA).
    The Meta street line must contain each printed component once, in order — never
    'ARA, PIRO, PIRO, ARA, ARA'. MAJOR ACTIVITY must be Trading/Manufacturing/Services,
    never glued boilerplate like 'ONLY]'. (Fictional synthetic data only.)
    """
    from bm_verify.pdf_extractor import _parse_address_components

    parsed = _parse_address_components(
        "",
        {
            "flat_block": "TOWNONE",
            "premises": "OTHERTOWN",
            "village_town": "OTHERTOWN",
            "block_name": "TOWNONE",
            "road_street": "TOWNONE",
            "city_district": "TOWNONE",
            "state": "BIHAR",
            "pin_code": "802202",
        },
        "UDYAM-BR-08-0099999",
    )
    assert parsed["address_line"] == "TOWNONE, OTHERTOWN"
    assert parsed["city_district"] == "TOWNONE"
    assert parsed["state"] == "BIHAR"
    assert parsed["pin_code"] == "802202"

    pdf = tmp_path / "udyam_repeated_town.pdf"
    doc = pymupdf.open()
    p1 = doc.new_page()
    p1.insert_text((56, 162), "UDYAM REGISTRATION", fontsize=10)
    p1.insert_text((220, 168), "NUMBER   UDYAM-BR-08-0099999", fontsize=10)
    p1.insert_text((58, 198), "NAME OF ENTERPRISE", fontsize=10)
    p1.insert_text((220, 198), "TEST AGENCY", fontsize=10)
    p1.insert_text((300, 300), "TRADING", fontsize=10)
    p1.insert_text((73, 314), "MAJOR ACTIVITY", fontsize=10)
    p1.insert_text(
        (210, 326),
        "[For availing benefits of Priority Sector Lending(PSL) ONLY]",
        fontsize=9,
    )
    p1.insert_text((59, 460), "OFFICAL ADDRESS OF ENTERPRISE", fontsize=10)
    p1.insert_text((209, 518), "State  BIHAR  District  DISTONE , Pin 802202", fontsize=9)
    p1.insert_text((209, 540), "Mobile  9000000001  Email:  test@example.org", fontsize=9)
    p1.insert_text(
        (48, 580),
        "DATE OF INCORPORATION / REGISTRATION OF ENTERPRISE  09/02/2024",
        fontsize=10,
    )
    doc.save(str(pdf))
    doc.close()

    f = extract_udyam_from_pdf_path(pdf).extracted_fields
    assert f["business_name"] == "TEST AGENCY"
    assert f["udyam_registration_number"] == "UDYAM-BR-08-0099999"
    assert f["state"] == "BIHAR"  # never "INDIA"
    assert f["pin_code"] == "802202"
    assert f["mobile_number"] == "9000000001"
    assert f["major_activity"].upper() == "TRADING"
    assert f["date_of_incorporation"] == "09/02/2024"  # never junk like "/" or "OF"
