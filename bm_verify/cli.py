"""Command-line interface for Bm-verify- Udyam/MSME PDF Extractor & Profile Editor."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .checklist import build_meta_mapping_guide, export_json_payload, export_markdown_checklist
from .models import FIELD_DEF_BY_KEY
from .profile_store import ProfileStore
from .validator import validate_profile


def _default_data_dir() -> Path:
    return Path("instance")


def _print_profile_table(state: dict) -> None:
    print("\n=== Business Profile (Working Copy vs Original PDF) ===")
    if state.get("is_demo"):
        print("[WARNING: FICTIONAL DEMO DATA ACTIVE - DO NOT SUBMIT TO META]")
    pdf_meta = state.get("original_pdf")
    if pdf_meta:
        print(
            f"Original PDF : {pdf_meta.get('filename')} "
            f"(pages={pdf_meta.get('page_count')}, sha256={str(pdf_meta.get('sha256'))[:16]}...)"
        )
    else:
        print("Original PDF : (none uploaded)")

    print(f"\n{'FIELD KEY':<32} {'SOURCE':<13} {'CURRENT VALUE':<36} {'ORIGINAL PDF'}")
    print("-" * 105)
    for key, f in state.get("fields", {}).items():
        cur = str(f.get("value", "") or "")
        ext = str(f.get("extracted_value", "") or "")
        src = str(f.get("source", "missing"))
        print(f"{key:<32} {src:<13} {cur[:35]:<36} {ext[:35]}")

    custom_fields = state.get("custom_fields", [])
    if custom_fields:
        print("\n--- Custom Fields (Manually Added) ---")
        for cf in custom_fields:
            print(f"  [{cf['id']}] {cf['label']}: {cf['value']}")


def _print_audit(audit: dict) -> None:
    print("\n=== Consistency & Pre-Submission Audit ===")
    print(
        f"Valid: {audit['is_valid']} | Errors: {audit['error_count']} | "
        f"Warnings: {audit['warning_count']} | Passed: {audit['passed_count']}"
    )
    if audit["errors"]:
        print("\nErrors (must fix):")
        for e in audit["errors"]:
            print(f"  [ERROR] ({e['field']}) {e['message']}")
    if audit["warnings"]:
        print("\nWarnings (review carefully):")
        for w in audit["warnings"]:
            print(f"  [WARN]  ({w['field']}) {w['message']}")
    if audit["missing_essential_fields"]:
        print("\nMissing essential fields:")
        for lbl in audit["missing_essential_fields"]:
            print(f"  - {lbl}")
    print(f"\nFinal Gate Status: {audit['final_gate']['status']}")
    print(f"Message: {audit['final_gate']['message']}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="bm_verify",
        description="Local Udyam/MSME PDF Extractor, Manual Business Profile Editor, and Meta Verification Companion.",
    )
    parser.add_argument(
        "--data-dir",
        default=str(_default_data_dir()),
        help="Local directory for storing profile state and untouched uploaded PDFs (default: ./instance)",
    )

    sub = parser.add_subparsers(dest="command", required=True)

    p_extract = sub.add_parser("extract", help="Extract business details from an original MSME/Udyam PDF (read-only)")
    p_extract.add_argument("pdf_path", help="Path to original MSME/Udyam certificate PDF")

    sub.add_parser("show", help="Show current profile fields and provenance")

    p_edit = sub.add_parser("edit", help="Manually add or edit a standard profile field")
    p_edit.add_argument("field_key", help=f"Field key to edit (e.g. website, mobile_number, business_name)")
    p_edit.add_argument("value", help="Genuine value to set (use quotes if it contains spaces)")

    p_add = sub.add_parser("add-field", help="Manually add a custom business/registration field")
    p_add.add_argument("label", help="Custom field label (e.g. GSTIN)")
    p_add.add_argument("value", help="Genuine value")

    p_cf_edit = sub.add_parser("edit-custom", help="Edit an existing custom field by ID")
    p_cf_edit.add_argument("field_id", help="Custom field ID (e.g. cf_1234abcd)")
    p_cf_edit.add_argument("label", help="Updated label")
    p_cf_edit.add_argument("value", help="Updated value")

    p_cf_del = sub.add_parser("remove-custom", help="Remove a custom field by ID")
    p_cf_del.add_argument("field_id", help="Custom field ID")

    p_reset = sub.add_parser("reset-field", help="Reset one field (or 'all') back to original PDF extraction")
    p_reset.add_argument("field_key", help="Field key or 'all'")

    sub.add_parser("sync-whatsapp", help="Set WhatsApp account & display name from exact Business Name")

    sub.add_parser("validate", help="Run consistency & pre-submission audit (including PDF integrity check)")

    p_export = sub.add_parser("export", help="Export profile to JSON and/or Meta Verification Markdown checklist")
    p_export.add_argument("--json-out", help="Path to write JSON profile")
    p_export.add_argument("--md-out", help="Path to write Markdown checklist")
    p_export.add_argument("--print-guide", action="store_true", help="Print Step 2-6 Meta mapping guide to stdout")

    p_serve = sub.add_parser("serve", help="Start the local Web UI (no browser automation)")
    p_serve.add_argument("--host", default="0.0.0.0", help="Host interface to bind (default: 0.0.0.0)")
    p_serve.add_argument("--port", type=int, default=5000, help="Port to listen on (default: 5000)")
    p_serve.add_argument("--debug", action="store_true", help="Enable Flask debug mode")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    store = ProfileStore(args.data_dir)

    try:
        if args.command == "extract":
            state = store.ingest_pdf_path(args.pdf_path)
            print("PDF extracted successfully (original file untouched).")
            for note in state.get("extraction_notes", []):
                print(f"  Note: {note}")
            _print_profile_table(state)
            audit = validate_profile(state, store.reverify_original_pdf())
            _print_audit(audit)
            return 0

        if args.command == "show":
            _print_profile_table(store.get_state())
            return 0

        if args.command == "edit":
            if args.field_key not in FIELD_DEF_BY_KEY:
                print(f"Unknown field '{args.field_key}'. Valid keys: {', '.join(FIELD_DEF_BY_KEY.keys())}", file=sys.stderr)
                return 2
            updated = store.update_field(args.field_key, args.value)
            print(f"Updated {args.field_key} = '{updated['value']}' (source: {updated['source']})")
            audit = validate_profile(store.get_state(), store.reverify_original_pdf())
            _print_audit(audit)
            return 0

        if args.command == "add-field":
            item = store.add_custom_field(args.label, args.value)
            print(f"Added custom field [{item['id']}]: {item['label']} = {item['value']}")
            return 0

        if args.command == "edit-custom":
            item = store.update_custom_field(args.field_id, args.label, args.value)
            print(f"Updated custom field [{item['id']}]: {item['label']} = {item['value']}")
            return 0

        if args.command == "remove-custom":
            store.delete_custom_field(args.field_id)
            print(f"Removed custom field {args.field_id}")
            return 0

        if args.command == "reset-field":
            if args.field_key == "all":
                store.reset_all_to_pdf()
                print("Reset all fields back to original PDF extraction and fixed defaults.")
            else:
                f = store.reset_field_to_pdf(args.field_key)
                print(f"Reset {args.field_key} -> '{f['value']}' (source: {f['source']})")
            return 0

        if args.command == "sync-whatsapp":
            store.sync_whatsapp_from_business_name()
            print("Synced WhatsApp Account Name and Display Name from exact Business Name.")
            return 0

        if args.command == "validate":
            state = store.get_state()
            reverify = store.reverify_original_pdf() if state.get("original_pdf") else None
            audit = validate_profile(state, reverify)
            _print_audit(audit)
            return 0 if audit["is_valid"] else 1

        if args.command == "export":
            state = store.get_state()
            reverify = store.reverify_original_pdf() if state.get("original_pdf") else None
            audit = validate_profile(state, reverify)
            if args.json_out:
                payload = export_json_payload(state, audit)
                Path(args.json_out).write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
                print(f"Wrote JSON profile to {args.json_out}")
            if args.md_out:
                md = export_markdown_checklist(state, audit)
                Path(args.md_out).write_text(md, encoding="utf-8")
                print(f"Wrote Markdown checklist to {args.md_out}")
            if args.print_guide:
                guide = build_meta_mapping_guide(state)
                print(json.dumps(guide, indent=2, ensure_ascii=False))
            if not args.json_out and not args.md_out and not args.print_guide:
                print(export_markdown_checklist(state, audit))
            return 0

        if args.command == "serve":
            from .webapp import create_app

            app = create_app(data_dir=args.data_dir)
            print(f"Starting Bm-verify- local UI on http://{args.host}:{args.port}")
            app.run(host=args.host, port=args.port, debug=args.debug)
            return 0

    except Exception as exc:  # noqa: BLE001
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    return 0
