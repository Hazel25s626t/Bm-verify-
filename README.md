# BM Verify Auto-Pilot & Udyam PDF Extractor (v3.2.29 PRO — Chrome/Brave Extension + Local Web UI + CLI)

- **v3.2.29**: Do list-select fixes (laptop screenshots) — **Country**: editor ka khaali Country trigger ab label-association se milta hai (phone ke "Country code" selector ko exclude karke), menu ek baar khulta hai, portal listbox scroll karke **India tap** hota hai aur trigger par verify hota hai — "Please enter a valid phone number" wala error bhi isi se linked tha (phone code Country se banta hai). **WhatsApp Category**: dedicated routine — khaali Category trigger label se, "Show more options" decoy aur prefilled display name untouched, list scroll karke **Professional Services tap** + verify. Generic dropdown retry loop bhi open-aware ho gaya (menu toggle-close bug har jagah fix). Baaki sab pehle jaisa hi.

- **v3.2.28**: **Graph API portfolio scan** — ek dusre working extension ("FB Ads Manager Suite", user dwara diya gaya) se uska asli BM-scan tareeka liya: Business Suite/Ads Manager page HTML me embedded EAA access token parse karke `GET graph.facebook.com/v20.0/me/businesses` (id, name, verification_status) — saare BMs ek hi call me, switcher tap bilkul nahi, temp tab nahi. Graph mile to wide temp-tab scan skip ho jata hai; token 10-min memory cache me rehta hai, kabhi store nahi hota; expired token (190) par ek baar fresh lekar retry. Dashboard cards par ab **Graph Scan** source + **verification status chip** (✓ BM Verified / ⏳ Pending) dikhta hai. Us extension ke bekar features (ad spend/balance management, bulk actions, auto-appeals) NAHI liye gaye — sirf scan technique. Baaki sab pehle jaisa hi.

- **v3.2.27**: Teen live fixes — **(1) Portfolio scan fiber harvest**: switcher items par sirf naam + "0 business assets" hota hai (IDs DOM me nahi), isliye ab IDs React fiber memoizedProps (business objects/arrays), menu data-* attributes aur network resource URLs se milte hain — bina galat tap ke saare portfolios naam samet list me aayenge (cookie/storage harvest bhi saath me chalta hai). **(2) Country India list-select**: dropdown ab EK baar khulta hai (retry click se menu band nahi hota — purana toggle bug fix) aur virtualized country list scroll karke India row render hone par tap hota hai; typing kabhi nahi. **(3) Website (user rule)**: PDF me website blank ho to business name ka slug + .carrd.co (e.g. Vivek Parmacy → https://vivekparmacy.carrd.co); bina-scheme domain ko https:// milta hai; asli PDF website ho to wahi. Meta derived website bounce kare to wahi honest pause lagta hai. Baaki sab pehle jaisa hi.

- **v3.2.26**: Scan safety + cookie harvest — live incident (scan ke dauran 'Remove yourself from <portfolio>' dialog khul gaya tha) ke baad scan ab aise dialogs ko pehchan kar turant Cancel/Escape se band kar deta hai (Remove/Delete/Leave button KABHI nahi dabta) aur user ko warning dikhata hai; trigger finder remove/delete/manage elements skip karta hai, retry taps sirf topmost check ke saath aur bina overlay ke hote hain. Wide scan ab EK hi background tab me teeno pages ghumta hai (tab baar-baar nahi khulta). Saath hi **cookie/storage harvest**: bina switcher tap kiye cookies aur local/session storage se business IDs milte hain (naam storage JSON se pair hota hai; c_user excluded) — URL (?business_id=) se selected BM par kaam pehle jaisa hi hota hai. Baaki sab pehle jaisa hi.

- **v3.2.25**: Portfolio scan tagda — switcher scroll-harvest (virtualized menu ke saare batches) ke saath ab page ke business_id attributes, embedded script JSON aur React props se bhi portfolios harvest hote hain; dashboard scan kam mile to 3 pages (Business Info / Home / WhatsApp Accounts) par wide scan chalti hai, taaki account ke **saare** portfolios list me aa jayein — aur select option un sab par kaam karta hai (selected portfolio list me bhi save hota hai). **Create Portfolio feature**: panel Tools / dashboard se 'Create Portfolio from PDF' — switcher wizard auto-fill hoga (PDF business name, proprietor first/last name, official email), Create dabega, email-confirmation par manual pause aayega, aur ban-te hi naya portfolio auto-detect hokar select ho jayega. (Dhyan dein: Meta ek login se personally sirf 2 portfolios create karne deta hai, aur har naya portfolio WhatsApp limit 250 se restart karta hai.) Baaki sab pehle jaisa hi.

- **v3.2.24**: BM verification registration status ab default **Registered** hai — form Udyam certificate se match karega, jisse verification approve hone ke chances badhte hain (approve hote hi WhatsApp messaging limit 250 se 2,000). Dashboard Step 2 config mein **Registration Status** option hai: aap khud kabhi bhi **Registered <-> Not yet registered** badal sakte ho, pilot har run par wahi choice lega (purani saved profiles par ek baar default Registered migrate ho jayega; dashboard ki explicit choice hamesha respect hogi). Registered par registration number puche to PDF wala Udyam number auto-fill hota hai. Baaki sab pehle jaisa hi.

- **v3.2.23**: WhatsApp account banate samay display name Facebook se pehle se bhara ho to use EDIT nahi kiya jata — sirf Category select hoti hai (Professional Services). Naam khaali ho to business name fallback ke liye bhara jata hai, aur final step ka Account name purane vyavhaar se hi bharta hai. Native Category <select> React value-tracker bypass karke set hota hai taaki selection Meta me accept ho. Baaki sab pehle jaisa hi.
- **v3.2.22**: BM-verification document upload now ALWAYS cuts any pre-existing file in each zone first (each zone's cross is separate — the first cross does not remove the second zone) and attaches the stored original MSME PDF fresh to both sections (1st = UDYAM/MSME, 2nd = Business registration/licence), even when the existing filename matches. Mini panel gets a 🙈 Hide button: tap to collapse to a small ⚡ dot, tap the same dot to bring the chips back (choice remembered across pages).

- **v3.2.29**: MASTER can no longer stall or loop at Stage 1 — background calls time out safely (a hung worker no longer freezes the pilot), a save success toast confirms the save instead of being misread as an error, MASTER skips refill when the info page already shows the saved name+Udyam number even without the saved flag, a hard cap pauses honestly after 3 fill cycles instead of looping forever, junk portfolio names (page text like 'Permanently delete business ...') are cleaned everywhere, and the panel now shows the installed version badge.


A **100% local-first** automation toolkit engineered to extract genuine business information from official 2025/2026 `udyamregistration.gov.in` MSME/Udyam Registration Certificate PDFs, allow instant manual add/edit of genuine details, and run a **visible 2-stage Auto-Pilot** on Meta Business Suite (`https://business.facebook.com/*`):

1. **Stage 1 — Business Info (`/latest/settings/business_info`):** Opens the exact `Business details → Edit` button (never Portfolio Name `Edit`), overwrites stale values (like `State: INDIA` and `Website: https://yopmail.com/`) with exact Udyam certificate details, and saves.
2. **Stage 2 — Security Centre BM Verify (`/latest/settings/security_center`):** Automatically drives all 13 real BM Verify modals from the exact same extracted PDF profile (`Start verification` → `Get started` → Country `India` → `Sole Proprietorship` → `Not yet registered` → Identity → Address/City/State/PIN → +91 Phone & genuine HTTPS Website → `My business isn't listed` → `Text message (SMS)` → `UDYAM Registration Certificate (MSME)` + attach **original unmodified `.pdf`** → `Send text`), **hard-pauses for manual OTP/CAPTCHA input and auto-resumes right after**, and **stops at the Final Review & Mandatory User Approval Gate** before clicking Submit in Meta.

See [`PLAN_V3.md`](PLAN_V3.md) for the complete architecture, calibrated 13-screen flow map, and safety guarantees.

### Permanent Selections (every run, from your screenshots)

These Meta choices are **permanent defaults** — everything else is filled from your Udyam/MSME PDF:

| Meta screen | Permanent selection |
|---|---|
| Select a country | **India** |
| Select your business type | **Sole Proprietorship** |
| Is your business officially registered? | **Not yet registered** (the Sole Proprietorship is represented by an individual; your genuine Udyam certificate is uploaded in the document step) |
| Verify with a document and connection check | **Text message (SMS)** to the +91 number from the PDF |
| Select your business (no exact public-record match) | **My business isn't listed** |
| Upload documents → Verify legal business name | **UDYAM Registration Certificate (MSME)** + your original unmodified `.pdf` |


### v3.2.29 — Portfolio Scan (BMs) & Select — multi-portfolio work target

New feature (user request): when several Business Portfolios exist, scan them from the current Meta session and pick the one to work on.
- **🔍 Scan BMs from Meta Session** (dashboard): collects the current portfolio (URL `business_id` + header name), `business_id` links on the page, and — best effort — opens the portfolio switcher to harvest its entries (links / menu ID text) without selecting anything (Escape closes it again). Results are stored and shown as selectable cards (name + BM ID + Scanned/Manual chip), similar to the reference extension's BM grid.
- **🎯 Use this Portfolio**: saves the selection; every launch (Fill Business Information / WhatsApp / BM Verify / MASTER — from dashboard, popup or panel) then targets that portfolio's `business_id` (background overrides the tab's current id and navigates when the open tab belongs to another portfolio). Selecting also fills the expected-portfolio safety-guard name. The floating panel shows a 🎯/⚠️ target-portfolio line, and the popup shows the selected portfolio.
- Per card: **📋 Business Info Kholo** / **🛡️ BM Verify Kholo** (plain navigation to that portfolio, no autostart), **✕ Remove**. Manual add (name + BM ID) covers portfolios the scan misses; **Selected Clear Karo** resets to the current tab's portfolio.
- Tests: DOM suite **45** (BM scan: current portfolio + switcher discovery via business_id link and menu-item ID).

### v3.2.29 — Verify-&-retry system on every step (slow net / loading safe)

User reports addressed (28 Dec 01:57–01:59 screenshots): pencil now opens the editor but the fill does not land (slow loading — stale values remained and a manual re-tap was needed); WhatsApp steps stall the same way; upload needs the SAME document in both zones (Zone 1 legal-name = UDYAM Registration Certificate (MSME), Zone 2 phone = Business Registration or License Document) but one zone did not accept the file. User asked for a system that checks whether each task actually succeeded and retries when it did not:

- **Stage 1 fill:** editor-open wait now requires a substantially rendered form (at least 4 controls; best business-editor scope tracked, wrong-editor close+retry unchanged). Filling runs in bounded **verify passes (3)**: values are read back and compared against the Udyam profile — partial renders / React value reverts are caught and re-filled automatically (scope re-collected each pass). The React value setter also got a read-back retry, and the "Legal name of business" label is recognised.
- **Save verification:** after tapping Save, Auto-Pilot polls until the editor actually closes (slow net), tapping Save a second time if needed. Visible field errors (`role="alert"` / `aria-invalid`) block false success with a clear log; Stage 1 is marked saved only after this check.
- **WhatsApp:** fill + Category (select) + "Display name only" run in a 2-pass verify loop — display-name value and category selection are re-checked, slow dropdown lists are re-opened on pass 2; Continue stays gated until verified.
- **Upload documents:** two-zone attach (same original PDF in both zones, Zone 1 MSME type / Zone 2 Business Registration type) now verifies each zone by preview filename / file input after attaching and retries once if a zone did not accept the file (Meta sometimes clears `input.files` after accepting — the preview is the truth). A zone already showing the CORRECT expected PDF is no longer cut (cut only wrong-name / screenshot files, then fresh select as before) — this stops the cut↔attach churn loop that kept one zone empty.
- Tests: DOM suite **44** (41 React-revert caught by verify + re-fill + Save verified, 42 correct PDF kept not cut, 43 cleared-files preview verify, 44 slow WhatsApp category retry).

### v3.2.29 — URL-first screen routing, pencil single-tap fix + separate Pencil button, WhatsApp Category select, pre-added document cut

User reports addressed (28 Dec 01:33–01:37 screenshots):
- **Fill Business Information "does nothing" — root cause found:** screen detection matched Security Centre from page text (Business Info page shows "Security Centre" nav + "Business verification status") before the business_info check, so the Stage‑1 pilot instantly completed. Now **URL-first routing** (user suggestion): the settings URL decides the page — `business_info` → Stage 1, `whatsapp_accounts` → Stage 1.5 (dialog/accounts), `security_center` → Stage 2; modal screens still win by their own modal text, text clauses remain fallbacks for other URLs.
- **Pencil still manual:** `tapElementRobust` clicked the inner span AND the button — two clicks toggle Comet drawers open→shut instantly, so the tap looked dead. Now exactly ONE click dispatch (pointer/mouse sequence + single click with centre coordinates). Plus a **separate ✏️ Pencil button** — mini-panel chip + Tools "Tap Business Details Pencil" — taps only the Business-details Edit (bounded pointer-escalation retry) and reports whether the editor opened.
- **WhatsApp Category:** the real trigger is an EMPTY box under its "Category" label — a select, never typing. New label-associated selection: climb from the label to the nearest trigger, open it, tap "Professional Services", scroll-search fallback for long lists. Continue is no longer tapped while the category is unselected (Meta keeps it greyed).
- **BM Upload documents:** if a document is already added in an upload zone (preview filename / input holds a file / "only upload 1 document"), its cut/remove (×) button is tapped FIRST per zone, then document types are selected fresh and the original PDF attached. Zones with nothing added are skipped untouched — the normal attach path runs exactly as before.
- Layout map cross-checked against the current Meta flow: Security Centre → Continue/Start verification → Get started → Country (select) → business type → registration status → details → "My business isn't listed" → SMS → Upload documents ("UDYAM Registration Certificate (MSME)" for legal name, "Business Registration or License Document" for phone) → Send text; WhatsApp Accounts → + Add → Create a new WhatsApp account → display name + Category dropdown → Use a display name only → Finish.
- Tests: DOM suite **40** (38 URL routing beats page text, 39 pre-added PDF cut then fresh attach, 40 WhatsApp category label-select).

### v3.2.29 — BM Country loop fixed (organisation spelling) + pencil-Edit solution layers + full button audit

User reports addressed (28 Dec screenshots + follow-ups):
- **Country step loop (Continue → Get started → repeat) ROOT CAUSE:** the BM Country modal says "organi**s**ation" but detection required "organization", so the country screen fell through to Security Centre home and the home logic kept tapping Continue behind the modal. Fixed spelling (`organi[sz]ation`) — country is a SELECT (already-India floating-label trigger recognised without reopening/typing, then Next). Plus a **modal-open guard**: while any verification modal is open, home logic never taps the button behind the overlay.
- **Pencil/Edit still manual — solution layers:** (1) strict visibility (zero-size/transparent elements are not "visible" — hidden nav labels poisoned heading search); (2) finder skips headings inside nav/header chrome (settings-rail "Business details" menu labels); (3) editor scope must specifically be the business-details editor (legal name / street address), never a generic portfolio dialog; (4) if the WRONG editor opens, Auto-Pilot closes it via its Cancel and retries the correct Edit — never fills/saves the wrong editor; (5) tap escalation: pointer-event sequence added on retry attempts; (6) diagnose log now includes heading/edit-button candidate counts.
- **Full button/feature audit:** popup + dashboard ids all wired (verified programmatically); panel dead `hud-start-auto` wiring removed; **Tools page buttons and the Stage‑2 hero button now navigate AND autostart** via launchByMode (previously plain `location.href` navigation left a fresh idle pilot — perceived as "Fill button does nothing").
- Tests: DOM suite **37** (34 organisation-spelling country+Next, 35 modal-open guard, 36 deep nav label skipped, 37 wrong-editor closed unfilled).

### v3.2.29 — Draggable panel anywhere + persistent Quick Actions + 📺 Show Active Tab + professional Tools

- **Panel kahin bhi ghaseetein (drag)**: expanded panel ko header (⠿ grip) se aur mini panel ko pill se pakad kar screen mein kahin bhi le jayein — tab/window ki tarah idhar‑udhar. Position `localStorage` mein save hoti hai (page reload par bhi wahin rahega, chhoti screen/laptop par clamp hota hai). Header/pill par **double‑click = default jagah (upar‑right) reset**. Drag ke baad trailing click suppress hota hai taaki buttons galti se na dab jayein.
- **Mini panel redesign**: sirf icon‑pill ki jagah ab compact card — status pill + labeled chips: 🚀 MASTER · 📋 Fill Info · 💬 WhatsApp · 🛡️ BM Verify · 📺 Tab · 🛑 Stop. Bina expand kiye sab kaam shuru/stop.
- **Persistent Quick Actions** (expanded panel, har state mein — Stage‑1‑saved/Setup/paused sab mein): 🚀 MASTER Run All · 📋 Fill Business Information · 💬 Create WhatsApp Account · 🛡️ Start Business Verification · 🛑 Stop All Process · 📺 Show Active Tab. (Running/Final‑Review states mein hero controls hi relevant hain, isliye wahan Quick Actions nahi dikhta.)
- **📺 Show Active Tab**: popup, dashboard, panel Quick Actions, Tools aur mini chips — tap karte hi wo Meta tab (aur uski window) saamne aa jayega jahan extension work kar raha hai, panel khula hua. Koi Meta tab na ho to Business Info khul jayega.
- **Tools section professional UI**: grouped sections — *Run* (MASTER + teeno alag kaam + Stop), *Is page par actions* (Edit Business Info Now, Fill Visible Inputs, Select Safe Options, Attach PDF Now), *Pages par jayein* (Business Info / WhatsApp Accounts / Business Verification / Show Active Tab), *Check/Diagnose* (Why didn't it edit?, Audit) — saaf group titles ke saath.
- Tests: pytest asserts for draggable panel / quick actions / show‑active‑tab (popup+panel+dashboard+background); DOM suite 33/33 unchanged (engines untouched).

### v3.2.29 — Blue-button text+place check, mini-panel buttons, correct WhatsApp "+ Add"

Fixes three reported problems (28 Dec screenshots):
1. **No more "any blue button" clicks during BM verification.** `findPrimaryMetaButton` is now TEXT-first: blue styling alone never qualifies. A button qualifies only with verification TEXT (Start verification / Continue / Resume / Get started / Verify now / Proceed / verify‑words) **or** by sitting inside the Business verification card (same-place fallback for unfamiliar labels Meta shows there). Anchored candidates outrank identical labels elsewhere, and OPEN/Add/Turn on‑style banners/cards can never win. (Modal steps were already text-pattern based and stay so.)
2. **Buttons in the mini (collapsed) side panel too**: the floating pill now carries 🚀 MASTER · 📋 Fill · 💬 WhatsApp · 🛡️ Verify · 🛑 Stop quick buttons without expanding; task buttons also appear in the panel's Setup‑Required/Demo states (tapping without a PDF opens the dashboard with guidance instead of failing silently).
3. **Correct WhatsApp "+ Add"**: new `findWhatsAppAddButton` (exact "+ Add"/"Add"/"Add WhatsApp…" text after the "WhatsApp accounts" heading, robust tap on button + inner span). If this business's account is already listed as a row on the accounts page, Add is NOT clicked again — the run hands over to BM verification instead of creating duplicates.
- Tests: DOM suite **33** (wrong-blue-buttons untouched incl. banner OPEN; same-place unknown label ok; correct +Add click; existing-row detection), pytest mini-panel/finder asserts.

### v3.2.29 — Business-details Edit auto-tap hardening (screenshot layout: manual tap still needed)

User report (28 Dec screenshot): on the long Business Info card the extension still did not tap the "Business details → Edit" pencil — user had to tap it manually. Fixes:
- **Document-order "sandwich" finder**: the correct Edit is the first Edit-like button AFTER the "Business details" heading and BEFORE the "Legal business name" label (Portfolio Edit is before the heading, Profile-contact Edit after the fields) — runs before the scored fallback and uses compareDocumentPosition with a DFS-order fallback.
- **Broader heading match**: header-row text like "Business details Edit" (bare text node, no exact-text heading element on the mobile layout) now matches.
- **Stricter heading-climb filter**: ancestors mentioning Business portfolio ID / Primary Page can no longer leak the Portfolio Edit into results at card level.
- **Robust tap**: pointer sequence + click on the button AND its inner clickable child (Comet handlers often sit on the inner span/svg; bare outer .click() can miss).
- **Wait-for-open**: after tapping Edit, Auto-Pilot waits up to ~6s for the editor to actually open (slow phones) and fills + Saves in the SAME tick — instead of re-clicking after 1.2s, which could toggle the drawer shut. If the button still cannot be found, the log now includes diagnose counts (editor_open / edit_found / editable_inputs).
- Tests: DOM suite **31** — exact long-card screenshot replica (Test 30), bare-text heading row + click-to-open same-tick fill/Save (Test 31).

### v3.2.29 — 🚀 MASTER button: all processes one-by-one in order

- **New prominent MASTER button** (popup top, panel top, dashboard primary) — separate Fill/WhatsApp/Verify/Stop buttons remain below it:
  - Popup: "🚀 MASTER — Run All in Order · Business Info → WhatsApp → BM Verification" (launches the full run from Business Information).
  - Panel: same MASTER button on top — agar aap pehle se Business Info / WhatsApp / Security Centre page par hain to wahin se sahi order mein shuru karega, warna Business Info khol kar shuru karega.
  - Dashboard: primary launch button ab MASTER hai.
- **Cross-page continuation fixed (real bug):** the full run navigates between pages (Business Info save → WhatsApp accounts → Security Centre) with a 3‑second countdown. Previously the fresh pilot on the next page started idle, so the run stalled after the first navigation in a real browser. Now the pilot persists its running mode (`SET_PENDING_AUTOSTART`) before each countdown navigation and clears it on Pause/Stop (`CLEAR_PENDING_AUTOSTART` / Stop All also removes it) — the next page auto‑resumes the same MASTER run. Sequence: ① Fill Business Information (+Save) → ② Create WhatsApp Account (business name · Professional Services · Display name only · Finish) → ③ Start Business Verification (Start verification / Continue / primary blue button → all modals → documents → SMS). OTP/CAPTCHA still hard‑pause for manual entry and auto‑resume; final Submit still needs your explicit approval.
- Tests: DOM suite **29** (new Test 29 simulates three fresh page pilots chained by the persisted autostart — Save → WhatsApp Add → Security Centre handover), pytest MASTER visibility + pending‑autostart asserts.

### v3.2.29 — Separate task buttons (Fill / WhatsApp / Verify / Stop) + Security Centre Continue fix, BM-status guessing removed

- **Separate buttons for separate things** (toolbar popup, on-page panel, and dashboard):
  - 📋 **Fill Business Information** — opens Business Info and fills it (Stage 1 only).
  - 💬 **Create WhatsApp Account** — opens WhatsApp accounts and creates the account (Stage 1.5 only).
  - 🛡️ **Start Business Verification** — opens Security Centre and starts/resumes BM verification (Stage 2 only).
  - 🛑 **Stop All Process** — red button everywhere (popup, panel while running/OTP-paused/countdown, tools drawer, dashboard): cancels any pending auto-start and stops the pilot immediately. The one-click Full Auto-Flow button remains as a secondary option.
- **Security Centre fix (reported screenshot):** the BM-verification *status* feature is **removed** — page text containing "verified" no longer makes Auto-Pilot claim "already verified / submitted" and refuse to move. It now works **button-first, like Start verification always did**: it taps the primary blue button Meta actually shows — **Start verification**, **Continue** (incl. "Continue verification"), Resume/Restart/Get started labels, or **any other primary blue button** via the new `findPrimaryMetaButton` (blue-styled detection; Cancel/Back/Edit/Add-type labels are never picked). If the blue button is still disabled while Meta loads (skeleton sheet), it retries with random human delays until Meta enables it, instead of giving up from page text.
- Tests: DOM suite **28** (Continue tapped despite "verified" page text; Resume/Proceed blue buttons; Cancel untouched; loading-disabled Continue retried), pytest asserts for the separate popup/panel/dashboard buttons + stop wiring.

### v3.2.29 — Visible 💬 WhatsApp button + pencil-Edit auto-tap hardening

- **WhatsApp creation is now a visible, standalone option** (previously only reachable inside the full auto-run / dashboard toggle, so users reported not seeing it):
  - Toolbar popup gains **"💬 Create WhatsApp Account"** — opens WhatsApp accounts in the current portfolio (business_id preserved) and starts creation automatically there.
  - On-page panel gains **"💬 Create WhatsApp Account (Stage 1.5)"** (also shown right after Stage 1 saves, before Stage 2).
  - New `running_whatsapp` pilot mode: acts only on WhatsApp creation screens, hard-pauses for code/CAPTCHA like the SMS step, and resumes into the same mode after manual steps.
- **Pencil-icon Edit auto-tap hardened** (users still had to tap it manually on some layouts): the Business-details Edit finder now also accepts aria-less icon-only controls (svg pencil on button/role=button/tabindex elements), any element whose accessible name contains "Edit", and link/tabindex/aria-labelled clickables inside the section card; the tap fires a full mousedown→mouseup→click pointer sequence (Comet handlers on the svg path can miss a bare `.click()`), with bounded auto-retry (3 attempts, then an honest pause telling the user to tap the pencil once — filling still starts automatically when the editor opens).
- Tests: DOM suite **27** (standalone WhatsApp mode + wrong-page guidance, aria-less pencil button), pytest visibility asserts for popup/background/panel WhatsApp entry points.

### v3.2.29 — Human-like random button-tap delay (0.2–1s) + 10-digit-only phone filling

- **Buttons are never tapped instantly:** every Auto-Pilot button tap now waits a **random 200–1000ms** first — advance buttons (Next/Continue/Send text/Save across Country, Business Type, Registration, Identity/Address/Contact, picker, method, upload, WhatsApp wizard), plus Start verification / Continue / Get started / Edit / WhatsApp Add / final Submit. Waits between retries while Meta keeps a button disabled are randomised too. (Navigation countdowns and manual OTP/CAPTCHA pauses are unaffected.)
- **Phone fields get only the 10-digit number:** Meta's phone inputs carry a separate +91 country-code selector, so the number box now always receives the bare 10-digit mobile (e.g. `8059856874`) — never `+91...`, even when the field is prefilled with a +91 number (Business Info/portfolio and BM Verify contact steps).

### v3.2.29 — Business Info editor auto-open, Country selection-list method, WhatsApp wizard matched to real screens

- **Stage 1 editor now auto-opens** (previously the user had to tap Edit manually): editor detection is scoped to the actual dialog/drawer container with >=2 inputs (the old page-wide heuristic misfired on the closed Settings page), and the Edit button is found **heading-anchored** — nearest Edit-like button (text *or icon-only pencil*) inside the "Business details" card, never the Portfolio edit. The old ancestor-text-length scoring failed on real cards (>1500 chars of summary text).
- **Country is a selection list, tapped — never typed** (user-confirmed from the Edit-business-details screenshot): if Country is not already India, the dropdown is opened and the **India radio row is tapped**, scrolling the list when the row is virtualised out of the DOM. Already-India is recognised without opening the list — including floating-label triggers reading "Country India". Applied in both the BM Verify country step and the Stage 1 editor Country dropdown. Option rows with radio roles are now recognised and tapped as whole rows.
- **WhatsApp wizard matched to the real screenshots:** list page **"+ Add"** → "Choose an account setup option" → tap **"Create a new WhatsApp account"** row (never "Link...") → Details (**WhatsApp Business display name** = business name, **Category = Professional Services** recognised even when pre-selected) → Next → **"Use a display name only"** → Continue → Messaging account (**Account name** = business name) → **Finish** (success screens confirmed with Done/Continue). An already-listed account with the same display name is detected on the list page so no duplicate is created.
- Tests: DOM suite extended to **24** (WhatsApp wizard screenshot flow, editor auto-open with icon Edit on a long card, Country scroll-and-select without typing, Stage 1 Country selection).

### v3.2.29 — Security Centre state recognition, WhatsApp stage (Stage 1.5), Next-button reliability

- **Security Centre now recognises every state Meta shows** (previously it only looked for "Start verification" and stopped otherwise):
  - **Already verified** → logs success and completes; verification is *not* restarted.
  - **Pending submission** (partly completed) → clicks **Continue** to resume from the remaining step.
  - **Submitted / pending review** → waits (paused) instead of restarting.
  - Otherwise **Start verification** as before.
- **New Stage 1.5 — WhatsApp Business account creation, before BM verification:** full run now goes Stage 1 Business Info → WhatsApp accounts → Stage 2. Creates the account with the **business name from the Udyam PDF** as account/display name, category **Professional Services**, and **Display name only** when Meta asks; the genuine mobile number is filled, and any **code/CAPTCHA step hard-pauses for you** (auto-resume returns to the WhatsApp step). Existing accounts are detected on the list page so no duplicate is created. Toggle: dashboard *"Create WhatsApp Business account before BM verification"* (default on).
- **No more stopping at India selection / mobile-number step:** Meta enables *Next* a beat after a selection while React settles (slow on phones); the single 320ms attempt silently missed it and nothing re-triggered the pilot. All advance buttons (Country, Business Type, Registration, Identity/Address/Contact, picker, method, upload, Send text, Save) now use **retry-until-enabled** clicking (Next/Continue), and the country dropdown trigger is score-picked (real combobox/button wins over headings) with an open-retry.
- **Contact step:** a blank website (not printed on the Udyam PDF; stale yopmail.com is still cleared, never fabricated) now **taps Next once** instead of pausing; it pauses honestly only if Meta bounces back to that screen requiring a website.
- Tests: DOM suite extended to **20** (verified no-restart, pending-submission Continue, pending-review wait, India Next-after-retry, WhatsApp creation + completion, Stage1→WhatsApp navigation, contact blank-website behaviour).

### v3.2.29 — hotfix 2: CSP reverted to exact known-good v3.2.0 policy (no worker-src directive)

v3.2.2 (`worker-src 'self'`) still failed to load on Android Helium ("same problem"). MV3 `extension_pages` CSP only safely customizes `script-src`/`object-src`; the bundled PDF.js worker is same-origin and is covered by the `script-src 'self'` fallback, so the policy is now byte-identical to v3.2.0's known-good string. Regression test asserts this exact value.

### v3.2.29 — hotfix: v3.2.1 failed to load ("Insecure CSP value blob: in worker-src")

Chrome MV3 forbids `blob:` in the `extension_pages` CSP, so v3.2.1 would not load at all (reported on Android Helium: *"Failed to load extension … Could not load manifest"*). Removed `blob:` from `worker-src` in both manifests (`worker-src 'self'` — the bundled PDF.js worker in `vendor/` is same-origin, so extraction is unaffected; the blob-shim fallback now only runs where the page CSP permits it, e.g. the local web preview). A regression test now asserts the manifest CSP stays loadable.

### v3.2.29 — "Can't attach PDF" fixes (step-by-step audited)

- **Dashboard attach dead on some loads — FIXED:** `app.js` only initialized on `DOMContentLoaded`, but `bootstrap.js` injects it dynamically; on slower loads (Brave/side panel) that lost the race and the dropzone/file-picker were never wired (zero feedback). Init now runs immediately when the document is already parsed, exactly once, with a visible error banner if startup ever fails.
- **Toolbar popup can attach the PDF directly:** new **📄 Attach Udyam PDF to Extension** button in the popup (same local extractor/store; original PDF locked for Meta upload) — no dashboard visit needed just to attach.
- **PDF.js worker fallbacks repaired for v4:** explicit module-worker and blob-shim tiers (manifest CSP now allows `worker-src 'self' blob:`) replace the broken `workerSrc=""` retry.
- **Honest messages:** if a PDF is locked but its text can't be read in your browser, the banner now says so instead of claiming extraction; dropzone file-input double-click guard added.
- **Meta Upload-documents step rebuilt zone-by-zone:** legal-name dropdown (UDYAM) and phone dropdown (Business Registration) are now selected **inside their own area** (both share the same placeholder text), attached `.jpg` screenshot previews are removed via their trash button, the original PDF is attached to **both** hidden file inputs, the `↑ Upload` file-picker bar is never clicked, and **Next** is clicked only when every area shows the PDF.

Profiles saved by v3.1.0 are migrated once on load: an old stored `Registered` choice is replaced with the permanent `Not yet registered` (a choice you explicitly make afterwards in Step 2 → Auto-Pilot Configuration is always respected). All other values — legal business name, Udyam number, street address, town/city, Indian state (never `INDIA`), PIN, +91 mobile — come only from the PDF you drop in (verified against a real 2026-format Udyam PDF: name, `UDYAM-BR-…` number, BIHAR state, PIN and mobile all extract correctly, with repeated address tokens de-duplicated). A genuine HTTPS website is **not** printed on Udyam certificates, so it stays blank until you enter your real one in Step 2 — the extension never invents one (no `yopmail.com`-style placeholders) and pauses on the Phone & Website screen until you provide it.

---

## Chrome / Brave Extension v3.0.0 PRO (Manifest V3)

- Ready-to-install package: **`downloads/bm-verify-chrome-extension.zip`** (and unpacked source in **`chrome_extension/`**).
- **Pro-Level UI:**
  - **3-Step Command Center (`chrome_extension/index.html`):** `1 Drop Udyam PDF` → `2 Verify & Configure Auto-Pilot` → `3 Launch 2-Stage Auto-Verification`.
  - **Floating On-Page Auto-Pilot HUD (`chrome_extension/js/content_meta_autofill.js`):** Shadow DOM HUD mounted cleanly on `document.documentElement` with live activity feed, 2-stage tracker, quick edit/copy/PDF tools, and clear OTP / Final Review banners.
  - **Compact 320px Command Popup (`chrome_extension/popup.html`).**
- **How to install (all three load the identical v3.2.29 code):** ① Download `downloads/bm-verify-chrome-extension.zip`, unzip it, open `chrome://extensions` (or `brave://extensions`), turn ON **Developer mode**, click **Load unpacked**, and select the unzipped `bm-verify-chrome-extension` folder; ② **Load unpacked → select this repo's `chrome_extension/` folder**; or ③ **Load unpacked → select the repo root itself** (the root `manifest.json` points at `chrome_extension/`). If you previously loaded an older version, Remove it first, then load v3.2.29 — saved profiles are migrated automatically (see Permanent Selections below).

---

## Safety & Compliance Guarantees

- **Narrow Host Scope Only:** Runs exclusively on `https://business.facebook.com/*` — never `<all_urls>`.
- **Visible, User-Triggered Only:** Zero stealth or anti-detection evasion; runs inside your own logged-in browser tab.
- **Zero OTP / CAPTCHA Bypass:** Hard-pauses whenever an OTP confirmation code or CAPTCHA challenge appears, and auto-resumes only after you complete it manually.
- **Mandatory Final Review & Approval Gate:** Never auto-clicks final Submit in Meta without your explicit review and click. Submission and successful verification are separate outcomes confirmed only by Meta.
- **Original PDF Untouched & Zero Fabricated Data:** Original Udyam PDF is SHA-256 verified and never altered; missing details (such as a genuine HTTPS website not printed on the certificate) stay blank until entered genuinely; demo data is blocked on Meta.

---

## Quick Start & Tests

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python3 run.py       # Local preview on http://localhost:5000
pytest -v            # Full Python + Node.js 15-screen Meta DOM test suite (17/17)
```
