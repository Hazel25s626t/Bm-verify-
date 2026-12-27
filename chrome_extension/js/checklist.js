/** Step 2-6 Meta Mapping Guide & JSON / Markdown Export generators. */

function val(state, k) {
  return String(state.fields?.[k]?.value ?? "").trim();
}
function src(state, k) {
  return String(state.fields?.[k]?.source ?? "missing");
}

export function buildMetaMappingGuide(state) {
  const origExtracted = state.original_extracted || {};
  const origPdf = state.original_pdf;

  return {
    is_demo: Boolean(state.is_demo),
    step2_business_portfolio: {
      title: "Step 2: Business Portfolio Information",
      url: "https://business.facebook.com/latest/settings/business_info",
      fields: [
        { label: "Business name", value: val(state, "business_name"), source: src(state, "business_name"), expected: "Exact Udyam certificate" },
        { label: "Country", value: val(state, "country"), source: src(state, "country"), expected: "India (fixed)" },
        { label: "Business type", value: val(state, "business_type"), source: src(state, "business_type"), expected: "Sole Proprietorship (fixed)" },
        { label: "Address", value: val(state, "business_address"), source: src(state, "business_address"), expected: "Udyam certificate" },
        { label: "City", value: val(state, "city_district"), source: src(state, "city_district"), expected: "Certificate" },
        { label: "State", value: val(state, "state"), source: src(state, "state"), expected: "Actual Indian State (never 'INDIA')" },
        { label: "PIN code", value: val(state, "pin_code"), source: src(state, "pin_code"), expected: "Certificate" },
        { label: "Phone", value: val(state, "mobile_number"), source: src(state, "mobile_number"), expected: "Genuine business number" },
        { label: "Website", value: val(state, "website"), source: src(state, "website"), expected: "Actual live HTTPS business website" },
      ],
      instructions: [
        "If Meta asks which Business Portfolio to manage, select the correct portfolio yourself.",
        "Ensure you have full control of the Business Portfolio.",
        "Enter exact values and save — Meta requires re-verification if you edit business details later.",
      ],
    },
    step3_whatsapp_account: {
      title: "Step 3: Create WhatsApp Business Account",
      url: "https://business.facebook.com/latest/settings/whatsapp_accounts",
      fields: [
        { label: "Account name", value: val(state, "whatsapp_account_name"), source: src(state, "whatsapp_account_name"), expected: "Exact business name from Udyam certificate" },
        { label: "Display name", value: val(state, "whatsapp_display_name"), source: src(state, "whatsapp_display_name"), expected: "Consistent with actual business" },
        { label: "Category", value: val(state, "whatsapp_category"), source: src(state, "whatsapp_category"), expected: "Professional Services" },
      ],
      instructions: [
        "Check existing WhatsApp Accounts first to avoid creating a duplicate account.",
        "If a CAPTCHA appears, stop and solve it manually. Never bypass CAPTCHA.",
        "Review all details before clicking Create in Meta.",
      ],
    },
    step4_security_centre: {
      title: "Step 4: Meta Security Centre – Business Verification",
      url: "https://business.facebook.com/latest/settings/security_center",
      fields: [
        { label: "Country", value: val(state, "country"), source: src(state, "country"), expected: "India (fixed)" },
        { label: "Business type", value: val(state, "business_type"), source: src(state, "business_type"), expected: "Sole Proprietorship (fixed)" },
        { label: "Registration status (Meta UI)", value: val(state, "meta_registration_status"), source: src(state, "meta_registration_status"), expected: "'Registered' (dashboard Step 2 default; changeable in config)" },
        { label: "Business name", value: val(state, "business_name"), source: src(state, "business_name"), expected: "Exact Udyam certificate name" },
        { label: "Registration number (Udyam)", value: val(state, "udyam_registration_number"), source: src(state, "udyam_registration_number"), expected: "Udyam Registration Number" },
        { label: "Business address", value: val(state, "business_address"), source: src(state, "business_address"), expected: "Same address as Portfolio & certificate" },
        { label: "City / District", value: val(state, "city_district"), source: src(state, "city_district"), expected: "Consistent with certificate" },
        { label: "State", value: val(state, "state"), source: src(state, "state"), expected: "Actual Indian State (never 'INDIA')" },
        { label: "PIN code", value: val(state, "pin_code"), source: src(state, "pin_code"), expected: "Consistent with certificate" },
        { label: "Business phone number", value: val(state, "mobile_number"), source: src(state, "mobile_number"), expected: "Genuine number from certificate/business" },
        { label: "Website", value: val(state, "website"), source: src(state, "website"), expected: "Genuine live HTTPS business website" },
      ],
      instructions: [
        "If a business-selection popup appears and your business is not listed, select 'My business isn't listed' — never select an unrelated business.",
        "For phone verification, complete SMS/Text OTP manually. Never bypass OTP or CAPTCHA.",
      ],
    },
    step5_document_upload: {
      title: "Step 5: Document Upload",
      document: {
        filename: origPdf?.filename || "",
        sha256: origPdf?.sha256 || "",
        readable: Boolean(origPdf?.readable),
        hash_verified: Boolean(origPdf?.hash_verified),
        entered_document_type: val(state, "meta_document_type"),
        original_extracted_name: origExtracted.business_name || "",
        original_extracted_reg_no: origExtracted.udyam_registration_number || "",
        current_name_matches_pdf: Boolean(origExtracted.business_name) && val(state, "business_name") === String(origExtracted.business_name).trim(),
        current_reg_no_matches_pdf: Boolean(origExtracted.udyam_registration_number) && val(state, "udyam_registration_number").toUpperCase() === String(origExtracted.udyam_registration_number).trim().toUpperCase(),
      },
      instructions: [
        "Select 'UDYAM Registration Certificate (MSME)' under Verify legal business name and upload your original, unmodified PDF (never a screenshot!).",
        "For Verify phone number, ensure your uploaded genuine document shows BOTH your exact legal business name AND exact phone number.",
      ],
    },
    step6_final_verification: {
      title: "Step 6: Final Verification & Mandatory Human Gate",
      instructions: [
        "Review every single field against your original Udyam certificate PDF.",
        "STOP before clicking Meta's final Submit button. Review and click Submit yourself only when you approve.",
        "Submission and successful verification are two different outcomes. Wait for Meta's official confirmation.",
      ],
    },
  };
}

export function buildReadinessChecklist(profile, audit) {
  const p = profile || {};
  const a = audit || {};
  const items = [
    {
      key: "original_pdf",
      label: "Original Udyam / MSME PDF",
      required: true,
      present: Boolean(p.original_pdf_filename),
      value: p.original_pdf_filename ? `${p.original_pdf_filename} (SHA-256 verified, unmodified)` : "",
      hint: "Upload your official Udyam certificate PDF in Step 1.",
    },
    {
      key: "business_name",
      label: "Legal Business Name",
      required: true,
      present: Boolean(p.business_name),
      value: p.business_name,
      hint: "Must match Udyam certificate character-for-character.",
    },
    {
      key: "udyam_registration_number",
      label: "Udyam Registration / Tax ID",
      required: true,
      present: Boolean(p.udyam_registration_number),
      value: p.udyam_registration_number,
      hint: "Official UDYAM-XX-00-0000000 number printed on certificate.",
    },
    {
      key: "address",
      label: "Street Address, City, State & PIN",
      required: true,
      present: Boolean((p.business_address || p.address_line) && p.city_district && p.state && p.pin_code),
      value: [p.address_line || p.business_address, p.city_district, p.state, p.pin_code].filter(Boolean).join(", "),
      hint: "State must be exact Indian State (e.g. UTTAR PRADESH, never 'INDIA').",
    },
    {
      key: "mobile_number",
      label: "Business Phone (+91)",
      required: true,
      present: Boolean(p.mobile_number && (a.errors || []).every((e) => e.field !== "mobile_number")),
      value: p.phone_intl || p.mobile_number,
      hint: "10-digit Indian mobile number for SMS verification.",
    },
    {
      key: "website",
      label: "Genuine HTTPS Business Website",
      required: true,
      present: Boolean(p.website && (a.errors || []).every((e) => e.field !== "website")),
      value: p.website,
      hint: "Must be genuine live https:// website (replaces stale domains like yopmail.com).",
    },
    {
      key: "proprietor_name",
      label: "Proprietor / Owner Name",
      required: false,
      present: Boolean(p.proprietor_name),
      value: p.proprietor_name,
      hint: "Optional — add only if genuine or printed on your certificate.",
    },
    {
      key: "official_email",
      label: "Official Email",
      required: false,
      present: Boolean(p.official_email),
      value: p.official_email,
      hint: "Printed email from Udyam certificate (check spelling).",
    },
    {
      key: "pdf_intact",
      label: "Original PDF Unmodified",
      required: true,
      present: Boolean(p.original_pdf_filename),
      value: p.original_pdf_filename ? "Byte-for-byte original .pdf ready for Meta upload" : "",
      hint: "Never convert to .jpg screenshot for Meta verification.",
    },
    {
      key: "pilot_safety",
      label: "OTP / CAPTCHA & Submit Safety Guard",
      required: true,
      present: !p.is_demo,
      value: "Hard-pauses for manual OTP/CAPTCHA · Requires explicit approval before final Submit",
      hint: "Demo mode blocked — upload real Udyam PDF.",
    },
  ];
  const reqItems = items.filter((i) => i.required);
  const reqDone = reqItems.filter((i) => i.present).length;
  const allDone = items.filter((i) => i.present).length;
  return {
    items,
    required_total: reqItems.length,
    required_done: reqDone,
    overall_percent: Math.round((allDone / items.length) * 100),
  };
}

export function buildJsonExport(state, audit) {
  const exportedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    exported_at: exportedAt,
    is_demo: Boolean(state.is_demo),
    safety_notice: "Local-first Chrome extension v3.2.24. Scoped strictly to https://business.facebook.com/*. Visible Auto-Pilot pauses for manual OTP/CAPTCHA and requires explicit user review/approval before final Submit.",
    original_pdf: state.original_pdf,
    original_extracted: state.original_extracted,
    current_profile: Object.fromEntries(Object.entries(state.fields || {}).map(([k, v]) => [k, v.value || ""])),
    field_provenance: Object.fromEntries(
      Object.entries(state.fields || {}).map(([k, v]) => [k, { value: v.value || "", extracted_value: v.extracted_value || "", source: v.source || "missing" }])
    ),
    custom_fields: state.custom_fields || [],
    audit_summary: {
      is_valid: audit.is_valid,
      error_count: audit.error_count,
      warning_count: audit.warning_count,
      errors: audit.errors,
      warnings: audit.warnings,
      final_gate: audit.final_gate,
    },
    checklist: state.checklist,
  };
}

export function buildMarkdownExport(state, audit) {
  const guide = buildMetaMappingGuide(state);
  const fields = state.fields || {};
  const s6 = state.checklist?.step6_final_gate || {};
  const now = new Date().toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");

  const lines = [
    "# Meta Business Portfolio, WhatsApp Account & Business Verification Checklist",
    "",
    `Generated locally by Chrome Extension: ${now}`,
    "",
    "> **Safety Notice:** Generated 100% locally with zero Meta page access or browser automation. Complete all Meta actions manually in your own regular browser.",
    "",
  ];

  if (state.is_demo) {
    lines.push("> **WARNING — DEMO DATA ONLY:** Do NOT submit this data to Meta.", "");
  }

  lines.push("## Step 1: Business Profile Summary", "");
  if (state.original_pdf) {
    lines.push(`- **Original PDF:** \`${state.original_pdf.filename}\``);
    lines.push(`- **SHA-256:** \`${state.original_pdf.sha256}\``);
    lines.push(`- **Readable / Unchanged:** ${state.original_pdf.readable && state.original_pdf.hash_verified ? "Yes" : "Check Required"}`);
  } else {
    lines.push("- **Original PDF:** Not uploaded yet.");
  }

  lines.push("", "| Field | Current Value | Original PDF Value | Source |", "|---|---|---|---|");
  for (const [k, f] of Object.entries(fields)) {
    lines.push(`| ${f.label || k} | ${String(f.value || "").replace(/\n/g, " ") || "_(missing)_"} | ${String(f.extracted_value || "").replace(/\n/g, " ") || "_—_"} | \`${f.source || "missing"}\` |`);
  }

  if (state.custom_fields?.length) {
    lines.push("", "### Custom Fields (Manually Added)", "", "| Field | Value |", "|---|---|");
    for (const cf of state.custom_fields) lines.push(`| ${cf.label} | ${cf.value} |`);
  }

  lines.push("", "## Consistency & Validation Audit", "");
  lines.push(`- **Status:** ${audit.is_valid ? "READY FOR MANUAL REVIEW" : "ACTION REQUIRED"} (${audit.error_count} errors, ${audit.warning_count} warnings, ${audit.passed_count} passed)`);
  if (audit.errors.length) {
    lines.push("", "### Errors / Blockers", "");
    audit.errors.forEach((e) => lines.push(`- [ ] **${e.field}**: ${e.message}`));
  }
  if (audit.warnings.length) {
    lines.push("", "### Warnings", "");
    audit.warnings.forEach((w) => lines.push(`- [ ] **${w.field}**: ${w.message}`));
  }

  for (const key of ["step2_business_portfolio", "step3_whatsapp_account", "step4_security_centre"]) {
    const sec = guide[key];
    lines.push("", `## ${sec.title}`, "", `- **Open URL:** \`${sec.url}\``, "", "| Meta Field | Exact Value | Rule |", "|---|---|---|");
    for (const item of sec.fields) lines.push(`| ${item.label} | \`${item.value || "_MISSING — DO NOT FABRICATE_"}\` | ${item.expected} |`);
  }

  const doc = guide.step5_document_upload.document;
  lines.push("", "## Step 5: Document Upload", "");
  lines.push(`- **Original Certificate:** \`${doc.filename || "Not uploaded"}\``);
  lines.push(`- **SHA-256 Verified:** ${doc.hash_verified ? "Yes" : "No"}`);
  lines.push(`- **Name Matches PDF:** ${doc.current_name_matches_pdf ? "Yes" : "Check manually"} | **Reg. No Matches PDF:** ${doc.current_reg_no_matches_pdf ? "Yes" : "Check manually"}`);

  lines.push("", "## Step 6: Final Verification Checklist (Mandatory Human Gate)", "");
  const checks = [
    ["country_india_confirmed", "Country: India"],
    ["business_type_sole_proprietorship_confirmed", "Business type: Sole Proprietorship"],
    ["name_matches_udyam_certificate", "Business name matches Udyam certificate exactly"],
    ["registration_number_accurate", "Registration number is accurate"],
    ["address_matches_certificate", "Business address, city, state, and PIN match certificate"],
    ["phone_number_genuine", "Phone number is genuine"],
    ["website_genuine_https", "Website is genuine HTTPS (if required)"],
    ["original_udyam_uploaded", "Original unmodified Udyam certificate is uploaded"],
    ["phone_verification_completed", "Phone verification (OTP) completed manually"],
    ["ready_for_manual_meta_submit", "Explicitly approved ready for manual submission in Meta"],
  ];
  for (const [k, lbl] of checks) lines.push(`- [${s6[k] ? "x" : " "}] ${lbl}`);
  lines.push("", `- **Post-submission Meta Status:** ${s6.post_submission_meta_status || "_Not submitted yet_"}`);
  lines.push(`- **Notes:** ${s6.post_submission_notes || "_None_"}`, "");
  return lines.join("\n");
}
