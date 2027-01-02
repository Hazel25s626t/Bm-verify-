"""Dashboard PDF-attach regression test (jsdom + real index.html/app.js/modules).

Reproduces the user report "can't attach pdf to extension": the dashboard is
loaded exactly like in Chrome (bootstrap modules -> classic app.js), then the
Udyam PDF is attached via the file-picker input AND via drag-and-drop. Asserts
extraction banner, filled Step-2 fields, and stored original-PDF base64.

Skips automatically when Node or jsdom is unavailable (same pattern as
test_browser_sandbox_e2e.py). Uses a generated fictional fixture PDF — never
a real user's certificate.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pymupdf
import pytest

ROOT = Path(__file__).resolve().parents[1]


def _make_fixture_pdf(path: Path) -> None:
    doc = pymupdf.open()
    p1 = doc.new_page()
    p1.insert_text((56, 120), "UDYAM REGISTRATION CERTIFICATE", fontsize=12)
    p1.insert_text((56, 150), "UDYAM REGISTRATION NUMBER   UDYAM-BR-08-0099999", fontsize=10)
    p1.insert_text((56, 180), "NAME OF ENTERPRISE   FIXTURE AGENCY", fontsize=10)
    p1.insert_text((56, 210), "TYPE OF ENTERPRISE   Micro", fontsize=10)
    p1.insert_text((56, 240), "OFFICAL ADDRESS OF ENTERPRISE", fontsize=10)
    p1.insert_text((56, 260), "Flat/Door/Block No.  TOWNONE", fontsize=10)
    p1.insert_text((56, 280), "Name of Premises/Building  OTHERTOWN", fontsize=10)
    p1.insert_text((56, 300), "Village/Town  OTHERTOWN   Block  TOWNONE", fontsize=10)
    p1.insert_text((56, 320), "Road/Street/Lane  MAINSTREET   City  TOWNONE", fontsize=10)
    p1.insert_text((56, 340), "State  BIHAR   District  DISTONE , Pin 802202", fontsize=10)
    p1.insert_text((56, 360), "Mobile  9000000001   Email: fixture@example.org", fontsize=10)
    p1.insert_text((56, 390), "DATE OF UDYAM REGISTRATION   23/08/2024", fontsize=10)
    doc.save(str(path))
    doc.close()


def _jsdom_path() -> str:
    for cand in [os.environ.get("JSDOM_NODE_PATH", ""), "/tmp/sandbox-test/node_modules", str(ROOT / "node_modules")]:
        if cand and (Path(cand) / "jsdom").exists():
            return cand
    return ""


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_dashboard_pdf_attach_picker_and_drop(tmp_path: Path) -> None:
    node_path = _jsdom_path()
    if not node_path:
        pytest.skip("jsdom not installed (set JSDOM_NODE_PATH)")

    fixture = tmp_path / "fixture_udyam.pdf"
    _make_fixture_pdf(fixture)

    env = dict(os.environ, NODE_PATH=node_path, UDYAM_PDF=str(fixture))
    res = subprocess.run(
        ["node", str(ROOT / "tests" / "test_dashboard_attach_jsdom.mjs")],
        capture_output=True,
        text=True,
        env=env,
        timeout=180,
        cwd=str(ROOT),
    )
    assert res.returncode == 0, res.stdout + res.stderr
    assert "18 passed, 0 failed" in res.stdout
