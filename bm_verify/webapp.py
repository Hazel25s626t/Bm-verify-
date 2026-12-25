"""Local-only Flask web application & REST API for Bm-verify-.

Privacy & Safety guarantees:
- 100% local processing; no external network calls or third-party CDNs.
- Strictly read-only PDF handling; original uploaded PDF bytes are never altered.
- No browser automation, no Meta login/credential storage, no CAPTCHA/OTP bypass,
  and no automatic submission to Meta.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from flask import Flask, jsonify, request, send_file, send_from_directory

from . import __version__
from .checklist import build_meta_mapping_guide, export_json_payload, export_markdown_checklist
from .india_geo import INDIAN_STATES_AND_UTS, get_udyam_state_hint
from .models import FIELD_DEFINITIONS, SECTION_METADATA
from .profile_store import ProfileStore
from .validator import validate_profile

STATIC_DIR = Path(__file__).resolve().parent / "static"
REPO_ROOT = Path(__file__).resolve().parent.parent
EXTENSION_DIR = REPO_ROOT / "chrome_extension"
DOWNLOADS_DIR = REPO_ROOT / "downloads"
MAX_PDF_BYTES = 15 * 1024 * 1024  # 15 MB


def _build_full_response(store: ProfileStore, *, pdf_reverify: dict[str, Any] | None = None) -> dict[str, Any]:
    state = store.get_state()
    if pdf_reverify is None and state.get("original_pdf"):
        pdf_reverify = store.reverify_original_pdf()
        state = store.get_state()

    audit = validate_profile(state, pdf_reverify)
    mapping = build_meta_mapping_guide(state)
    udyam_val = str(state.get("fields", {}).get("udyam_registration_number", {}).get("value", ""))
    state_hint = get_udyam_state_hint(udyam_val) if udyam_val else None

    return {
        "version": __version__,
        "state": state,
        "audit": audit,
        "mapping": mapping,
        "pdf_reverify": pdf_reverify,
        "state_hint": state_hint,
        "sections": SECTION_METADATA,
        "field_definitions": FIELD_DEFINITIONS,
        "indian_states": INDIAN_STATES_AND_UTS,
    }


def create_app(data_dir: str | Path | None = None) -> Flask:
    if data_dir is None:
        data_dir = Path.cwd() / "instance"

    app = Flask(__name__, static_folder=str(STATIC_DIR), static_url_path="/static")
    app.config["MAX_CONTENT_LENGTH"] = MAX_PDF_BYTES
    store = ProfileStore(data_dir)
    app.config["PROFILE_STORE"] = store

    @app.errorhandler(413)
    def handle_too_large(_err: Any):
        return jsonify({"error": "PDF file exceeds the 15 MB upload limit."}), 413

    @app.errorhandler(400)
    def handle_bad_request(err: Any):
        return jsonify({"error": f"Invalid request: {err}"}), 400

    @app.route("/")
    def index():
        # Serve the Chrome Extension standalone UI directly when present so users
        # can test the exact Manifest V3 extension and download the .zip in 1 click.
        if (EXTENSION_DIR / "index.html").exists():
            return send_from_directory(str(EXTENSION_DIR), "index.html")
        return send_from_directory(str(STATIC_DIR), "index.html")

    @app.route("/server-mode")
    def server_mode():
        return send_from_directory(str(STATIC_DIR), "index.html")

    @app.route("/manifest.json")
    def serve_ext_manifest():
        return send_from_directory(str(EXTENSION_DIR), "manifest.json")

    @app.route("/popup.html")
    def serve_ext_popup():
        return send_from_directory(str(EXTENSION_DIR), "popup.html")

    @app.route("/extension/")
    @app.route("/extension/<path:filename>")
    def serve_extension_ui(filename: str = "index.html"):
        return send_from_directory(str(EXTENSION_DIR), filename)

    @app.route("/css/<path:filename>")
    def serve_ext_css(filename: str):
        return send_from_directory(str(EXTENSION_DIR / "css"), filename)

    @app.route("/js/<path:filename>")
    def serve_ext_js(filename: str):
        return send_from_directory(str(EXTENSION_DIR / "js"), filename)

    @app.route("/vendor/<path:filename>")
    def serve_ext_vendor(filename: str):
        return send_from_directory(str(EXTENSION_DIR / "vendor"), filename)

    @app.route("/icons/<path:filename>")
    def serve_ext_icons(filename: str):
        return send_from_directory(str(EXTENSION_DIR / "icons"), filename)

    @app.route("/downloads/<path:filename>")
    def serve_download(filename: str):
        dl_dir = DOWNLOADS_DIR.resolve()
        target = (dl_dir / filename).resolve()
        if not str(target).startswith(str(dl_dir)) or not target.exists() or not target.is_file():
            return jsonify({"error": "Download file not found."}), 404
        return send_file(target, as_attachment=True, download_name=target.name)

    @app.route("/api/health")
    def health():
        return jsonify({"status": "ok", "version": __version__})

    @app.route("/api/profile", methods=["GET"])
    def get_profile():
        return jsonify(_build_full_response(store))

    @app.route("/api/pdf/upload", methods=["POST"])
    def upload_pdf():
        if "file" not in request.files:
            return jsonify({"error": "No PDF file was uploaded. Attach a file in form field 'file'."}), 400
        uploaded = request.files["file"]
        if not uploaded.filename:
            return jsonify({"error": "Uploaded file has no filename."}), 400
        if not uploaded.filename.lower().endswith(".pdf"):
            return jsonify({"error": "Only original .pdf certificate files are accepted."}), 400

        raw_bytes = uploaded.read()
        preserve_flag = request.form.get("preserve_manual_contact", "true").lower() != "false"
        try:
            store.ingest_pdf_bytes(raw_bytes, uploaded.filename, preserve_manual_contact=preserve_flag)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        except Exception as exc:  # noqa: BLE001
            return jsonify({"error": f"Failed to process PDF: {exc}"}), 400
        return jsonify(_build_full_response(store))

    @app.route("/api/pdf/load-local", methods=["POST"])
    def load_local_pdf():
        payload = request.get_json(silent=True) or {}
        pdf_path = str(payload.get("path", "")).strip()
        if not pdf_path:
            return jsonify({"error": "Please provide a local PDF file path."}), 400
        preserve_flag = bool(payload.get("preserve_manual_contact", True))
        try:
            store.ingest_pdf_path(pdf_path, preserve_manual_contact=preserve_flag)
        except (FileNotFoundError, ValueError) as exc:
            return jsonify({"error": str(exc)}), 400
        except Exception as exc:  # noqa: BLE001
            return jsonify({"error": f"Failed to read local PDF: {exc}"}), 400
        return jsonify(_build_full_response(store))

    @app.route("/api/pdf/reverify", methods=["POST"])
    def reverify_pdf():
        result = store.reverify_original_pdf()
        return jsonify({"reverify": result, "data": _build_full_response(store, pdf_reverify=result)})

    @app.route("/api/pdf/original", methods=["GET"])
    def serve_original_pdf():
        pdf_meta = store.state.get("original_pdf")
        if not pdf_meta or not pdf_meta.get("stored_path"):
            return jsonify({"error": "No original PDF uploaded."}), 404
        stored_path = Path(pdf_meta["stored_path"])
        if not stored_path.exists():
            return jsonify({"error": "Original PDF file not found."}), 404
        return send_file(
            stored_path,
            mimetype="application/pdf",
            as_attachment=False,
            download_name=pdf_meta.get("filename", "original_udyam_certificate.pdf"),
        )

    @app.route("/api/profile/field", methods=["POST"])
    def update_single_field():
        payload = request.get_json(silent=True) or {}
        key = str(payload.get("field_key", "")).strip()
        if not key or "value" not in payload:
            return jsonify({"error": "Both 'field_key' and 'value' are required."}), 400
        val = payload.get("value")
        val_str = "" if val is None else str(val)
        try:
            store.update_field(key, val_str)
        except KeyError as exc:
            return jsonify({"error": str(exc)}), 404
        return jsonify(_build_full_response(store))

    @app.route("/api/profile/bulk", methods=["POST"])
    def update_bulk_fields():
        payload = request.get_json(silent=True) or {}
        updates = payload.get("updates")
        if not isinstance(updates, dict):
            return jsonify({"error": "Expected JSON object with 'updates' dictionary."}), 400
        result = store.update_fields_bulk(updates)
        return jsonify({"updated": result["updated"], "field_errors": result["errors"], "data": _build_full_response(store)})

    @app.route("/api/profile/reset-field/<field_key>", methods=["POST"])
    def reset_single_field(field_key: str):
        try:
            store.reset_field_to_pdf(field_key)
        except KeyError as exc:
            return jsonify({"error": str(exc)}), 404
        return jsonify(_build_full_response(store))

    @app.route("/api/profile/reset-all", methods=["POST"])
    def reset_all_fields():
        store.reset_all_to_pdf()
        return jsonify(_build_full_response(store))

    @app.route("/api/profile/sync-whatsapp", methods=["POST"])
    def sync_whatsapp():
        try:
            store.sync_whatsapp_from_business_name()
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        return jsonify(_build_full_response(store))

    @app.route("/api/profile/start-blank", methods=["POST"])
    def start_blank():
        store.start_blank()
        return jsonify(_build_full_response(store))

    @app.route("/api/profile/load-demo", methods=["POST"])
    def load_demo():
        store.load_demo_data()
        return jsonify(_build_full_response(store))

    @app.route("/api/profile/custom-field", methods=["POST"])
    def add_custom_field():
        payload = request.get_json(silent=True) or {}
        label = str(payload.get("label", "")).strip()
        value = str(payload.get("value", "")).strip()
        try:
            item = store.add_custom_field(label, value)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        return jsonify({"custom_field": item, "data": _build_full_response(store)})

    @app.route("/api/profile/custom-field/<field_id>", methods=["PUT"])
    def edit_custom_field(field_id: str):
        payload = request.get_json(silent=True) or {}
        label = payload.get("label")
        value = payload.get("value")
        try:
            item = store.update_custom_field(
                field_id,
                label=str(label) if label is not None else None,
                value=str(value) if value is not None else None,
            )
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        except KeyError as exc:
            return jsonify({"error": str(exc)}), 404
        return jsonify({"custom_field": item, "data": _build_full_response(store)})

    @app.route("/api/profile/custom-field/<field_id>", methods=["DELETE"])
    def delete_custom_field(field_id: str):
        try:
            store.delete_custom_field(field_id)
        except KeyError as exc:
            return jsonify({"error": str(exc)}), 404
        return jsonify({"deleted": field_id, "data": _build_full_response(store)})

    @app.route("/api/audit", methods=["GET"])
    def get_audit():
        state = store.get_state()
        reverify = store.reverify_original_pdf() if state.get("original_pdf") else None
        return jsonify(validate_profile(state, reverify))

    @app.route("/api/checklist", methods=["GET"])
    def get_checklist():
        state = store.get_state()
        return jsonify({"mapping": build_meta_mapping_guide(state), "checklist": state.get("checklist")})

    @app.route("/api/checklist", methods=["PUT"])
    def update_checklist():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict):
            return jsonify({"error": "Expected JSON object."}), 400
        store.update_checklist(payload)
        return jsonify(_build_full_response(store))

    @app.route("/api/export/json", methods=["GET"])
    def export_json():
        state = store.get_state()
        reverify = store.reverify_original_pdf() if state.get("original_pdf") else None
        audit = validate_profile(state, reverify)
        payload = export_json_payload(state, audit)
        return app.response_class(
            response=json.dumps(payload, indent=2, ensure_ascii=False),
            status=200,
            mimetype="application/json",
            headers={"Content-Disposition": "attachment; filename=business_profile.json"},
        )

    @app.route("/api/export/markdown", methods=["GET"])
    def export_markdown():
        state = store.get_state()
        reverify = store.reverify_original_pdf() if state.get("original_pdf") else None
        audit = validate_profile(state, reverify)
        md = export_markdown_checklist(state, audit)
        return app.response_class(
            response=md,
            status=200,
            mimetype="text/markdown; charset=utf-8",
            headers={"Content-Disposition": "attachment; filename=meta_verification_checklist.md"},
        )

    return app
