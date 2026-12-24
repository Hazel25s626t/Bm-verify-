"""Profile state management: original PDF snapshot, manual add/edit/reset,
custom fields, checklist state, and local persistence.
"""

from __future__ import annotations

import copy
import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .models import FIELD_DEF_BY_KEY, FIELD_DEFINITIONS, ExtractedDocument
from .pdf_extractor import compute_sha256, extract_udyam_from_pdf_bytes

DEMO_PROFILE_MARKER = "DEMO SAMPLE DATA (FICTIONAL - DO NOT SUBMIT TO META)"


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sanitize_filename(name: str) -> str:
    base = Path(name).name
    cleaned = re.sub(r"[^A-Za-z0-9._\-]+", "_", base).strip("._")
    return cleaned or "certificate.pdf"


def default_checklist_state() -> dict[str, Any]:
    """Return default manual checklist state across Steps 2-6."""
    return {
        "step2_portfolio": {
            "portfolio_selected": False,
            "info_saved_in_meta": False,
            "screenshot_taken": False,
            "notes": "",
        },
        "step3_whatsapp": {
            "checked_no_duplicate_account": False,
            "reviewed_details_before_submit": False,
            "account_created_in_meta": False,
            "screenshot_taken": False,
            "notes": "",
        },
        "step4_verification_info": {
            "inspected_registration_status_options": False,
            "business_details_entered": False,
            "address_entered_and_verified": False,
            "selected_my_business_isnt_listed_if_needed": False,
            "phone_verification_completed_manually": False,
            "notes": "",
        },
        "step5_document_upload": {
            "original_pdf_readable_checked": False,
            "name_and_regno_match_checked": False,
            "original_unmodified_pdf_selected_in_meta": False,
            "notes": "",
        },
        "step6_final_gate": {
            "country_india_confirmed": False,
            "business_type_sole_proprietorship_confirmed": False,
            "name_matches_udyam_certificate": False,
            "registration_number_accurate": False,
            "address_matches_certificate": False,
            "phone_number_genuine": False,
            "website_genuine_https": False,
            "original_udyam_uploaded": False,
            "phone_verification_completed": False,
            "ready_for_manual_meta_submit": False,
            "post_submission_meta_status": "",
            "post_submission_notes": "",
        },
    }


class ProfileStore:
    """Manages local profile persistence, PDF extraction snapshots, and manual edits."""

    def __init__(self, data_dir: str | Path) -> None:
        self.data_dir = Path(data_dir)
        self.uploads_dir = self.data_dir / "uploads"
        self.state_file = self.data_dir / "profile_state.json"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.state: dict[str, Any] = self._load_or_init()

    def _build_blank_fields(self) -> dict[str, dict[str, Any]]:
        fields: dict[str, dict[str, Any]] = {}
        for defn in FIELD_DEFINITIONS:
            key = defn["key"]
            default_val = defn["default_value"]
            source = "fixed_rule" if default_val else "missing"
            fields[key] = {
                "key": key,
                "label": defn["label"],
                "section": defn["section"],
                "required_for_meta": defn["required_for_meta"],
                "extracted_from_pdf": defn["extracted_from_pdf"],
                "description": defn["description"],
                "value": default_val,
                "extracted_value": "",
                "source": source,
                "updated_at": None,
            }
        return fields

    def _build_initial_state(self) -> dict[str, Any]:
        return {
            "schema_version": 1,
            "mode": "blank",  # blank | pdf | manual | demo
            "is_demo": False,
            "created_at": _utc_now(),
            "updated_at": _utc_now(),
            "original_pdf": None,
            "original_extracted": {},
            "extraction_notes": [],
            "raw_text_preview": "",
            "fields": self._build_blank_fields(),
            "custom_fields": [],
            "checklist": default_checklist_state(),
        }

    def _load_or_init(self) -> dict[str, Any]:
        if self.state_file.exists():
            try:
                loaded = json.loads(self.state_file.read_text(encoding="utf-8"))
                if isinstance(loaded, dict) and loaded.get("schema_version") == 1:
                    # Ensure any newly added fields exist
                    base_fields = self._build_blank_fields()
                    saved_fields = loaded.get("fields", {})
                    for k, bf in base_fields.items():
                        if k in saved_fields and isinstance(saved_fields[k], dict):
                            merged = {**bf, **saved_fields[k]}
                            base_fields[k] = merged
                    loaded["fields"] = base_fields
                    loaded.setdefault("custom_fields", [])
                    loaded.setdefault("checklist", default_checklist_state())
                    return loaded
            except Exception:  # noqa: BLE001
                pass
        state = self._build_initial_state()
        self.state = state
        self._save()
        return state

    def _save(self) -> None:
        self.state["updated_at"] = _utc_now()
        tmp = self.state_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.state_file)

    def get_state(self) -> dict[str, Any]:
        return copy.deepcopy(self.state)

    def get_field_values(self) -> dict[str, str]:
        return {k: str(v.get("value", "")) for k, v in self.state["fields"].items()}

    def get_original_extracted(self) -> dict[str, str]:
        return dict(self.state.get("original_extracted", {}))

    def _apply_extracted_document(
        self,
        doc: ExtractedDocument,
        stored_path: Path,
        *,
        preserve_manual_contact: bool = True,
    ) -> dict[str, Any]:
        now = _utc_now()
        prev_fields = self.state.get("fields", {})
        prev_website = prev_fields.get("website", {}).get("value", "") if preserve_manual_contact else ""
        prev_website_src = prev_fields.get("website", {}).get("source", "missing")
        prev_reg_status = prev_fields.get("meta_registration_status", {}).get("value", "")
        prev_doc_type = prev_fields.get("meta_document_type", {}).get("value", "")
        prev_portfolio_name = prev_fields.get("business_portfolio_name", {}).get("value", "")
        prev_custom_fields = copy.deepcopy(self.state.get("custom_fields", [])) if preserve_manual_contact else []
        prev_checklist = copy.deepcopy(self.state.get("checklist", default_checklist_state())) if preserve_manual_contact else default_checklist_state()

        new_fields = self._build_blank_fields()
        extracted_clean = {k: (v.strip() if isinstance(v, str) else "") for k, v in doc.extracted_fields.items()}

        for defn in FIELD_DEFINITIONS:
            key = defn["key"]
            if defn["extracted_from_pdf"]:
                ext_val = extracted_clean.get(key, "")
                new_fields[key]["extracted_value"] = ext_val
                if ext_val:
                    new_fields[key]["value"] = ext_val
                    new_fields[key]["source"] = "pdf"
                    new_fields[key]["updated_at"] = now
                else:
                    new_fields[key]["value"] = ""
                    new_fields[key]["source"] = "missing"
            elif key in ("country", "business_type", "whatsapp_category"):
                # Keep workflow fixed selections intact
                new_fields[key]["value"] = defn["default_value"]
                new_fields[key]["source"] = "fixed_rule"
            elif key in ("whatsapp_account_name", "whatsapp_display_name"):
                # Never silently fabricate; leave blank or sync only on explicit user action?
                # Wait: prompt says "Account name: Exact business name from the Udyam certificate.
                # Display name: Business name consistent with the actual business."
                # If business_name was extracted from PDF, we keep whatsapp_account_name & display_name
                # populated from exact extracted business_name ONLY if present, with source='derived'
                # so user can immediately review or edit it!
                ext_biz = extracted_clean.get("business_name", "")
                if ext_biz:
                    new_fields[key]["value"] = ext_biz
                    new_fields[key]["source"] = "derived"
                    new_fields[key]["updated_at"] = now
                else:
                    new_fields[key]["value"] = ""
                    new_fields[key]["source"] = "missing"

        # Preserve user's manually added website & Meta selections if they already entered them
        if prev_website and not extracted_clean.get("website"):
            new_fields["website"]["value"] = prev_website
            new_fields["website"]["source"] = prev_website_src if prev_website_src != "missing" else "manual_added"
        for k, val in (
            ("meta_registration_status", prev_reg_status),
            ("meta_document_type", prev_doc_type),
            ("business_portfolio_name", prev_portfolio_name),
        ):
            if val:
                new_fields[k]["value"] = val
                new_fields[k]["source"] = "manual_added"

        pdf_meta = doc.to_metadata_dict()
        pdf_meta["stored_path"] = str(stored_path)
        pdf_meta["uploaded_at"] = now
        pdf_meta["last_verified_at"] = now
        pdf_meta["hash_verified"] = True

        self.state["mode"] = "pdf"
        self.state["is_demo"] = False
        self.state["original_pdf"] = pdf_meta
        self.state["original_extracted"] = extracted_clean
        self.state["extraction_notes"] = list(doc.extraction_notes)
        self.state["raw_text_preview"] = doc.raw_text[:20000]
        self.state["fields"] = new_fields
        self.state["custom_fields"] = prev_custom_fields
        self.state["checklist"] = prev_checklist
        self._save()
        return self.get_state()

    def ingest_pdf_bytes(
        self,
        pdf_bytes: bytes,
        filename: str,
        *,
        preserve_manual_contact: bool = True,
    ) -> dict[str, Any]:
        """Validate, store untouched PDF locally, and extract certificate details."""
        doc = extract_udyam_from_pdf_bytes(pdf_bytes, filename=_sanitize_filename(filename))
        safe_name = _sanitize_filename(filename)
        # Store untouched original bytes named with short hash prefix so originals never overwrite each other
        stored_path = self.uploads_dir / f"{doc.sha256[:12]}_{safe_name}"
        if not stored_path.exists():
            stored_path.write_bytes(pdf_bytes)
        # Verify saved file SHA-256 matches exact original bytes
        saved_hash = compute_sha256(stored_path.read_bytes())
        if saved_hash != doc.sha256:
            raise IOError("Stored original PDF failed integrity check.")
        return self._apply_extracted_document(
            doc,
            stored_path,
            preserve_manual_contact=preserve_manual_contact,
        )

    def ingest_pdf_path(
        self,
        pdf_path: str | Path,
        *,
        preserve_manual_contact: bool = True,
    ) -> dict[str, Any]:
        """Read original PDF from a local path (strictly read-only) and extract details."""
        path = Path(pdf_path).expanduser().resolve()
        if not path.exists() or not path.is_file():
            raise FileNotFoundError(f"PDF file not found: {path}")
        if path.suffix.lower() != ".pdf":
            raise ValueError("Only .pdf certificate files are supported.")
        pdf_bytes = path.read_bytes()
        doc = extract_udyam_from_pdf_bytes(pdf_bytes, filename=path.name)
        # Do not copy/modify source file on disk — record original path directly and verify read-only!
        return self._apply_extracted_document(
            doc,
            path,
            preserve_manual_contact=preserve_manual_contact,
        )

    def reverify_original_pdf(self) -> dict[str, Any]:
        """Re-verify original PDF integrity (SHA-256), readability, and exact match with profile."""
        pdf_meta = self.state.get("original_pdf")
        if not pdf_meta or not pdf_meta.get("stored_path"):
            return {
                "verified": False,
                "reason": "No original Udyam certificate PDF has been uploaded yet.",
                "hash_matches": False,
                "readable": False,
                "details_match": {},
            }

        stored_path = Path(pdf_meta["stored_path"])
        if not stored_path.exists():
            pdf_meta["hash_verified"] = False
            pdf_meta["readable"] = False
            pdf_meta["last_verified_at"] = _utc_now()
            self._save()
            return {
                "verified": False,
                "reason": f"Original PDF file is missing from disk ({stored_path}).",
                "hash_matches": False,
                "readable": False,
                "details_match": {},
            }

        raw_bytes = stored_path.read_bytes()
        current_sha = compute_sha256(raw_bytes)
        hash_matches = current_sha == pdf_meta.get("sha256")

        details_match: dict[str, bool] = {}
        readable = False
        reason = ""
        try:
            fresh_doc = extract_udyam_from_pdf_bytes(raw_bytes, filename=stored_path.name)
            readable = fresh_doc.readable
            fields = self.get_field_values()
            # Check business name & registration number match against original PDF
            orig_biz = fresh_doc.extracted_fields.get("business_name", "").strip()
            orig_reg = fresh_doc.extracted_fields.get("udyam_registration_number", "").strip()
            if orig_biz:
                details_match["business_name"] = fields.get("business_name", "").strip() == orig_biz
            if orig_reg:
                details_match["udyam_registration_number"] = (
                    fields.get("udyam_registration_number", "").strip().upper() == orig_reg.upper()
                )
            verified = hash_matches and readable and all(details_match.values())
            if not hash_matches:
                reason = "Original PDF SHA-256 hash changed since upload. Do not modify the certificate."
            elif not readable:
                reason = "Original PDF could not be parsed as readable."
            elif not all(details_match.values()):
                reason = "One or more entered fields (Business Name / Registration Number) do not match the original PDF."
            else:
                reason = "Original PDF is readable, unmodified (SHA-256 verified), and matches entered key fields."
        except Exception as exc:  # noqa: BLE001
            verified = False
            reason = f"Error re-reading original PDF: {exc}"

        now = _utc_now()
        pdf_meta["hash_verified"] = hash_matches
        pdf_meta["readable"] = readable
        pdf_meta["last_verified_at"] = now
        self._save()

        return {
            "verified": verified,
            "reason": reason,
            "hash_matches": hash_matches,
            "readable": readable,
            "details_match": details_match,
            "sha256": current_sha,
            "verified_at": now,
        }

    def update_field(self, field_key: str, value: str) -> dict[str, Any]:
        """Manually add or edit any standard profile field."""
        if field_key not in self.state["fields"]:
            raise KeyError(f"Unknown field: {field_key}")

        cleaned_value = value.strip() if isinstance(value, str) else ""
        field = self.state["fields"][field_key]
        prev_extracted = (field.get("extracted_value") or "").strip()
        defn = FIELD_DEF_BY_KEY[field_key]
        default_val = defn["default_value"].strip()

        field["value"] = cleaned_value
        field["updated_at"] = _utc_now()

        if cleaned_value == "":
            if default_val and prev_extracted == "":
                field["source"] = "missing"
            else:
                field["source"] = "missing"
        elif prev_extracted:
            # Originally extracted from PDF
            field["source"] = "pdf" if cleaned_value == prev_extracted else "edited"
        elif defn["extracted_from_pdf"]:
            # Was missing in PDF (or blank/manual mode), manually added by user
            field["source"] = "manual_added"
        elif default_val and cleaned_value == default_val:
            field["source"] = "fixed_rule"
        elif field_key in ("whatsapp_account_name", "whatsapp_display_name") and cleaned_value == self.get_field_values().get("business_name", "").strip() and bool(cleaned_value):
            field["source"] = "derived"
        else:
            field["source"] = "manual_added" if cleaned_value else "missing"

        if self.state["mode"] == "blank" and cleaned_value:
            self.state["mode"] = "manual"

        self._save()
        return copy.deepcopy(field)

    def update_fields_bulk(self, updates: dict[str, Any]) -> dict[str, Any]:
        """Manually add or edit multiple standard fields at once."""
        updated: list[str] = []
        errors: dict[str, str] = {}
        for key, val in updates.items():
            if key not in self.state["fields"]:
                errors[key] = f"Unknown field '{key}'"
                continue
            if not isinstance(val, str):
                val = str(val) if val is not None else ""
            self.update_field(key, val)
            updated.append(key)
        return {"updated": updated, "errors": errors, "state": self.get_state()}

    def reset_field_to_pdf(self, field_key: str) -> dict[str, Any]:
        """Reset a single field back to its original PDF-extracted value (or fixed default)."""
        if field_key not in self.state["fields"]:
            raise KeyError(f"Unknown field: {field_key}")
        defn = FIELD_DEF_BY_KEY[field_key]
        field = self.state["fields"][field_key]
        prev_extracted = (field.get("extracted_value") or "").strip()

        if defn["extracted_from_pdf"]:
            field["value"] = prev_extracted
            field["source"] = "pdf" if prev_extracted else "missing"
        else:
            default_val = defn["default_value"]
            field["value"] = default_val
            field["source"] = "fixed_rule" if default_val else "missing"
        field["updated_at"] = _utc_now()
        self._save()
        return copy.deepcopy(field)

    def reset_all_to_pdf(self) -> dict[str, Any]:
        """Reset all standard fields back to original PDF-extracted values and fixed defaults."""
        for defn in FIELD_DEFINITIONS:
            self.reset_field_to_pdf(defn["key"])
        return self.get_state()

    def sync_whatsapp_from_business_name(self) -> dict[str, Any]:
        """Explicitly sync WhatsApp account & display name from exact Business Name."""
        biz_name = self.get_field_values().get("business_name", "").strip()
        if not biz_name:
            raise ValueError("Business name is empty. Extract from PDF or enter Business Name first.")
        now = _utc_now()
        for key in ("whatsapp_account_name", "whatsapp_display_name"):
            self.state["fields"][key]["value"] = biz_name
            self.state["fields"][key]["source"] = "derived"
            self.state["fields"][key]["updated_at"] = now
        self._save()
        return self.get_state()

    def add_custom_field(self, label: str, value: str) -> dict[str, Any]:
        """Manually add a custom registration/business detail field."""
        clean_label = label.strip()
        clean_value = value.strip()
        if not clean_label:
            raise ValueError("Custom field label cannot be empty.")
        if not clean_value:
            raise ValueError("Custom field value cannot be empty.")
        now = _utc_now()
        item = {
            "id": f"cf_{uuid.uuid4().hex[:8]}",
            "label": clean_label,
            "value": clean_value,
            "source": "manual_added",
            "created_at": now,
            "updated_at": now,
        }
        self.state["custom_fields"].append(item)
        if self.state["mode"] == "blank":
            self.state["mode"] = "manual"
        self._save()
        return copy.deepcopy(item)

    def update_custom_field(self, field_id: str, label: str | None = None, value: str | None = None) -> dict[str, Any]:
        """Manually edit an existing custom field."""
        for item in self.state["custom_fields"]:
            if item["id"] == field_id:
                if label is not None:
                    clean_label = label.strip()
                    if not clean_label:
                        raise ValueError("Custom field label cannot be empty.")
                    item["label"] = clean_label
                if value is not None:
                    clean_value = value.strip()
                    if not clean_value:
                        raise ValueError("Custom field value cannot be empty.")
                    item["value"] = clean_value
                item["updated_at"] = _utc_now()
                self._save()
                return copy.deepcopy(item)
        raise KeyError(f"Custom field not found: {field_id}")

    def delete_custom_field(self, field_id: str) -> bool:
        """Remove a custom field."""
        before = len(self.state["custom_fields"])
        self.state["custom_fields"] = [c for c in self.state["custom_fields"] if c["id"] != field_id]
        if len(self.state["custom_fields"]) == before:
            raise KeyError(f"Custom field not found: {field_id}")
        self._save()
        return True

    def update_checklist(self, partial: dict[str, Any]) -> dict[str, Any]:
        """Update manual workflow checklist checkboxes and notes for Steps 2-6."""
        checklist = self.state["checklist"]
        for section_key in ("step2_portfolio", "step3_whatsapp", "step4_verification_info", "step5_document_upload", "step6_final_gate"):
            incoming = partial.get(section_key)
            if isinstance(incoming, dict):
                for k, v in incoming.items():
                    if k in checklist[section_key]:
                        if isinstance(checklist[section_key][k], bool):
                            checklist[section_key][k] = bool(v)
                        else:
                            checklist[section_key][k] = str(v) if v is not None else ""
        self._save()
        return copy.deepcopy(checklist)

    def start_blank(self) -> dict[str, Any]:
        """Start a clean blank profile for manual entry."""
        prev_custom = []
        self.state = self._build_initial_state()
        self.state["mode"] = "manual"
        self.state["custom_fields"] = prev_custom
        self._save()
        return self.get_state()

    def load_demo_data(self) -> dict[str, Any]:
        """Load clearly-marked FICTIONAL sample data so user can test the UI.

        Never uses real credentials/real Udyam numbers; sets is_demo=True so
        validation and export clearly flag this as non-submittable demo data.
        """
        blank = self._build_initial_state()
        blank["mode"] = "demo"
        blank["is_demo"] = True

        demo_values = {
            "business_name": "SAMPLE ENTERPRISES (DEMO ONLY)",
            "udyam_registration_number": "UDYAM-XX-00-0000000",
            "proprietor_name": "SAMPLE PROPRIETOR (DEMO)",
            "business_activity": "Services (Demo Example)",
            "business_address": "Sample Address Line (DEMO), Sample City, Bihar - 800001",
            "address_line": "Sample Address Line (DEMO)",
            "city_district": "Sample City",
            "state": "Bihar",
            "pin_code": "800001",
            "mobile_number": "",
            "website": "",
            "country": "India",
            "business_type": "Sole Proprietorship",
            "whatsapp_account_name": "SAMPLE ENTERPRISES (DEMO ONLY)",
            "whatsapp_display_name": "SAMPLE ENTERPRISES (DEMO ONLY)",
            "whatsapp_category": "Professional Services",
            "enterprise_type": "MICRO",
            "constitution": "Proprietary (Demo)",
            "major_activity": "SERVICES",
        }

        now = _utc_now()
        for k, val in demo_values.items():
            if k in blank["fields"]:
                blank["fields"][k]["value"] = val
                blank["fields"][k]["extracted_value"] = val if FIELD_DEF_BY_KEY[k]["extracted_from_pdf"] else ""
                blank["fields"][k]["source"] = (
                    "fixed_rule" if k in ("country", "business_type", "whatsapp_category")
                    else ("derived" if k in ("whatsapp_account_name", "whatsapp_display_name") else ("pdf" if val else "missing"))
                )
                blank["fields"][k]["updated_at"] = now

        blank["extraction_notes"] = [
            DEMO_PROFILE_MARKER,
            "This is fictional preview data to demonstrate extraction and manual editing. "
            "Upload your real original Udyam/MSME certificate PDF before using this for Meta verification.",
        ]
        blank["raw_text_preview"] = (
            "GOVERNMENT OF INDIA (FICTIONAL DEMO PREVIEW)\n"
            "MINISTRY OF MICRO, SMALL AND MEDIUM ENTERPRISES\n"
            "UDYAM REGISTRATION CERTIFICATE - DEMO SAMPLE ONLY\n"
            "UDYAM REGISTRATION NUMBER: UDYAM-XX-00-0000000\n"
            "NAME OF ENTERPRISE: SAMPLE ENTERPRISES (DEMO ONLY)\n"
            "NAME OF PROPRIETOR: SAMPLE PROPRIETOR (DEMO)\n"
            "OFFICIAL ADDRESS OF ENTERPRISE: Sample Address Line (DEMO), Sample City, Bihar - 800001\n"
            "MAJOR ACTIVITY: SERVICES\n"
            "TYPE OF ENTERPRISE: MICRO\n"
        )
        blank["original_extracted"] = {
            k: v["extracted_value"] for k, v in blank["fields"].items() if v["extracted_value"]
        }
        self.state = blank
        self._save()
        return self.get_state()
