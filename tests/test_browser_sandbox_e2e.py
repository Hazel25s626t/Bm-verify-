"""Runs the v3.1.0 jsdom browser-sandbox E2E (real ES modules + real Udyam PDF) under pytest.

Skips automatically when Node or the jsdom package is unavailable.
"""
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
JSDOM_CANDIDATES = [
    os.environ.get("JSDOM_NODE_PATH", ""),
    "/tmp/sandbox-test/node_modules",
    str(ROOT / "node_modules"),
]


def _jsdom_path():
    for cand in JSDOM_CANDIDATES:
        if cand and (Path(cand) / "jsdom").exists():
            return cand
    return ""


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_browser_sandbox_e2e_passes():
    node_path = _jsdom_path()
    if not node_path:
        pytest.skip("jsdom not installed (set JSDOM_NODE_PATH)")
    env = dict(os.environ, NODE_PATH=node_path)
    res = subprocess.run(
        ["node", str(ROOT / "tests" / "test_browser_sandbox_e2e.mjs")],
        capture_output=True, text=True, env=env, timeout=180,
    )
    assert res.returncode == 0, res.stdout + res.stderr
    assert "0 failed" in res.stdout
