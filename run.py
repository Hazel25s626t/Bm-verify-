"""Launch the Bm-verify- local Web UI (bound to 0.0.0.0, no browser automation)."""

from __future__ import annotations

import os
from pathlib import Path

from bm_verify.webapp import create_app


def main() -> None:
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "5000"))
    data_dir = os.environ.get("BM_VERIFY_DATA_DIR", str(Path(__file__).resolve().parent / "instance"))
    app = create_app(data_dir=data_dir)
    print(f"Bm-verify- local companion running at http://{host}:{port}")
    print("Local-only mode: no browser automation, no credential storage, no automatic Meta submission.")
    app.run(host=host, port=port, debug=False)


if __name__ == "__main__":
    main()
