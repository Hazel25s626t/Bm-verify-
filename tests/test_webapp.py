"""End-to-end Flask API tests for Bm-verify-."""

from __future__ import annotations

import io
import json
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from bm_verify.webapp import create_app


def _pdf_bytes() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    lines = [
        "GOVERNMENT OF INDIA",
        "MINISTRY OF MICRO, SMALL AND MEDIUM ENTERPRISES",
        "UDYAM REGISTRATION CERTIFICATE",
        "1. UDYAM REGISTRATION NUMBER: UDYAM-BR-10-0054321",
        "2. NAME OF ENTERPRISE: KUMAR DIGITAL SERVICES",
        "3. NAME OF PROPRIETOR: SURESH KUMAR",
        "4. OFFICIAL ADDRESS OF ENTERPRISE:",
        "SHOP 4, FRASER ROAD, PATNA, BIHAR - 800001",
        "5. MAJOR ACTIVITY: SERVICES",
    ]
    y = 780
    for ln in lines:
        c.drawString(50, y, ln)
        y -= 20
    c.save()
    return buf.getvalue()


def test_webapp_full_upload_edit_custom_and_export_flow(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    client = app.test_client()

    # Health & initial profile
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.get_json()["status"] == "ok"

    r = client.get("/api/profile")
    assert r.status_code == 200
    assert r.get_json()["state"]["fields"]["country"]["value"] == "India"

    # Reject non-PDF upload
    bad = client.post(
        "/api/pdf/upload",
        data={"file": (io.BytesIO(b"not a pdf"), "bad.pdf")},
        content_type="multipart/form-data",
    )
    assert bad.status_code == 400

    # Upload genuine PDF
    pdf = _pdf_bytes()
    up = client.post(
        "/api/pdf/upload",
        data={"file": (io.BytesIO(pdf), "kumar_udyam.pdf")},
        content_type="multipart/form-data",
    )
    assert up.status_code == 200
    body = up.get_json()
    assert body["state"]["fields"]["business_name"]["value"] == "KUMAR DIGITAL SERVICES"
    assert body["state"]["fields"]["udyam_registration_number"]["value"] == "UDYAM-BR-10-0054321"
    assert body["state"]["fields"]["website"]["value"] == ""

    # Manually add missing website & phone
    r = client.post("/api/profile/field", json={"field_key": "website", "value": "https://kumardigital.in"})
    assert r.status_code == 200
    assert r.get_json()["state"]["fields"]["website"]["source"] == "manual_added"

    r = client.post("/api/profile/field", json={"field_key": "mobile_number", "value": "9334012345"})
    assert r.status_code == 200
    assert r.get_json()["state"]["fields"]["mobile_number"]["source"] == "manual_added"

    # Add custom field, edit, and delete
    r = client.post("/api/profile/custom-field", json={"label": "Trade Name", "value": "Kumar Digital"})
    assert r.status_code == 200
    cf_id = r.get_json()["custom_field"]["id"]

    r = client.put(f"/api/profile/custom-field/{cf_id}", json={"label": "Trade Name", "value": "Kumar Digital Services"})
    assert r.status_code == 200
    assert r.get_json()["custom_field"]["value"] == "Kumar Digital Services"

    # Sync WhatsApp from Business Name
    r = client.post("/api/profile/sync-whatsapp")
    assert r.status_code == 200
    assert r.get_json()["state"]["fields"]["whatsapp_account_name"]["value"] == "KUMAR DIGITAL SERVICES"

    # Re-verify original PDF
    r = client.post("/api/pdf/reverify")
    assert r.status_code == 200
    assert r.get_json()["reverify"]["verified"] is True

    # Export JSON & Markdown
    r_json = client.get("/api/export/json")
    assert r_json.status_code == 200
    parsed = json.loads(r_json.get_data(as_text=True))
    assert parsed["current_profile"]["business_name"] == "KUMAR DIGITAL SERVICES"

    r_md = client.get("/api/export/markdown")
    assert r_md.status_code == 200
    assert "KUMAR DIGITAL SERVICES" in r_md.get_data(as_text=True)
    assert "UDYAM-BR-10-0054321" in r_md.get_data(as_text=True)

    # Delete custom field
    r = client.delete(f"/api/profile/custom-field/{cf_id}")
    assert r.status_code == 200
    assert len(r.get_json()["data"]["state"]["custom_fields"]) == 0
