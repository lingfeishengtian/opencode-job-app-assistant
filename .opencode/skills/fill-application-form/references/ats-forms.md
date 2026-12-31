# ATS Form Maps & Quirks

Field structures observed on live postings (atsfill adapters, last verified Oct–Nov 2026) plus employer-doc quirks. Use these to recognize forms quickly — but **always do the Step 1 inventory on the actual page**; employers customize heavily and these are starting points, not guarantees.

## Lever (`jobs.lever.co/<account>/<uuid>/apply`)

Single long server-rendered column. Every field is a **named control**; the `name` is the field id:

| Field | Control | Notes |
|---|---|---|
| `name`, `email`, `org` | `input[type=text\|email]` | org = current company |
| `phone` | plain `input` | |
| location | `#location-input` typeahead → hidden `selectedLocation` (JSON) | **suggestion picker** — type, pick suggestion, verify it sticks. Required on ~half of postings |
| resume | `input[type=file]` inside an `<a>` showing `.filename` | **required on most**; upload first, wait for parse |
| `urls[LinkedIn]`, `urls[GitHub]`, `urls[Portfolio]`, `urls[Other]`, `urls[Twitter]` | text inputs | portfolio often present — **don't miss it** |
| `cards[<card>][field<n>]` | text / textarea / radio (`ul[data-qa=multiple-choice]`) / checkbox (`ul[data-qa=checkboxes]`) / select / file | custom questions; option text in `.application-answer-alternative` |
| `eeo[gender\|race\|veteran\|disability]` | select (race sometimes radios); **option text can differ from value** | voluntary; match by option text |
| `eeo[disabilitySignature]`, `eeo[disabilitySignatureDate]` | text + date (`MM/DD/YYYY`), **hidden until `eeo[disability]` is answered** | conditional field — Step 4 |
| `consent[store\|marketing]` | checkbox beside a hidden `0` | Yes/No choice |
| `comments` | textarea labelled by placeholder | "additional information" — optional, don't pad it |

- Required marker: `<span class="required">✱</span>` or the `required` attribute (consent boxes carry only the attribute).
- A question sits in `.application-question`; its label is `.application-label .text`.
- **"Apply with LinkedIn" (`.awli-application-row`) is on every posting — never use it.**
- Resume upload triggers "Analyzing resume…" → "Success!" / "Couldn't auto-read resume." and may auto-fill fields — fill your answers **after** it settles so they overwrite.
- Lever's postings API (`api.lever.co/v0/postings/…`) does **not** include the application's questions, so read the page.

## Greenhouse (hosted `boards-api.greenhouse.io` / employer `form#application-form`)

Sections: contact block → uploads & links → company custom questions → voluntary self-identification.

| Field | Control | Notes |
|---|---|---|
| phone | `fieldset.phone-input`: Country react-select + `input[type=tel]#phone` (intl-tel-input) | answer with its dial code |
| dropdowns | react-select (`role=combobox`); options render **on open** | multi-select uses `.select__value-container--is-multi` |
| location / some schools | typeahead that suggests **only as you type** | verify selection |
| checkbox groups | `fieldset.checkbox` (one box per option) | |
| lone checkbox | GDPR consent, an employment row's "Current role" | Yes/No |
| resume / cover letter | `.file-upload` group with an "Enter manually" textarea behind a button | file **or** pasted text (`resume_text`, `cover_letter_text`) |
| education rows | `school--0`, … (added by the page, not the API) | |
| employment rows | company, title, month selects, four-char year inputs | **month/year dropdowns mis-map** — verify dates |
| US EEOC selects | race select is **conditional**: drawn only while `hispanic_ethnicity` = `No`, removed on `Yes`/`Decline` | conditional field — Step 4 |
| demographic selects | under their own ids, with a consent box | |

- The **Job Board API** answers keyless: `boards-api.greenhouse.io/v1/boards/<board>/jobs/<id>?questions=true` — gives the field names the page uses as input ids. But education/data-compliance consents, the EEOC race options, and demographic questions don't map reliably from the API — fall back to a browser read.
- **EEO answers are stored in a separate database table** from the core application — recruiters reviewing the résumé do **not** see them; they route to compliance reporting only. "Decline to self-identify" is functionally identical to any specific answer on the résumé-review surface.
- Embedded forms: if the employer embeds the Greenhouse form in a frame on their own careers page, a top-level read may find nothing — apply from the **hosted Greenhouse board** instead.
- Newer Greenhouse forms render location and many yes/no questions as **suggestion pickers**, not standard dropdowns — pick the option yourself and check it stays selected.

## Workday (`<tenant>.wd*.myworkdayjobs.com`)

Multi-step wizard. Highest-risk platform for autofill. **Verified live end-to-end Dec 2026** (Illumina, 6-step manual application + post-account task):

- **Flow**: job page → Apply → *Autofill with Resume / Apply Manually / Use My Last Application* → (account wall: **Create Account / Sign In** — hard stop, user handles credentials) → wizard: My Information → My Experience → Application Questions → Voluntary Disclosures (EEO + T&C cert) → Self Identify (CC-305 disability form: Name, Employee ID blank, signature Date, disability radio) → Review → **Submit (user)**.
- **Honeypot**: hidden `name="website"` ("This input is for robots only, do not enter if you're human") — never fill (rule 7).
- **My Information**: "How Did You Hear About Us?" may open a second-tier *specific board* picker (select the honest board, e.g. Indeed). Country pre-fills from account. Typeahead tokens ("1 item selected, X") — verify via chips/text.
- **My Experience**: Work Experience / Education / Skills / Resume-CV / Websites rows via **Add** / **Add Another**. "I currently work here" checkbox **hides the end-date fields** (expected). Role Description textarea takes multi-line bullets.
- **Dates**: MM/YYYY and MM/DD/YYYY **spinbutton sections reject `fill`** (garbling: "06"→"", "2025"→"2012"). Working patterns: (1) **Calendar trigger** (aria-label "Calendar"): trusted click → `Next Year`/`Previous Year` arrows (synthetic clicks OK) → month cells → day cells with aria-labels like `"Tuesday 29 December 2026"` (match full label — leading/trailing adjacent-month days repeat the number). (2) **No trigger** (CC-305 DOB): trusted click segment + **press real digit keys**. Signature-date validation uses the **client's local timezone** (UTC day can fail "Enter today's date").
- **Skills typeahead**: search is server-side — set query (execCommand/keys) + **press Enter to commit**, wait **4–6 s** (early checks show stale "No Items."); options render in a **ReactVirtualized grid** (~15 DOM nodes, absolute) — scroll **the grid element itself**; labels carry " not checked" suffix; **trusted click** selects; selected tokens = chips (delete = synthetic click on token SVG). Taxonomy is employer-specific: "TypeScript" may return nothing while "C++ Programming Language", "Data Analysis", "CI/CD" exist. Align to JD keywords; truth guard applies.
- **Field-of-study typeahead**: static "first 100 alphabetically" list, **no filtering ever** — scroll the virtualized grid to the entry, trusted click; selection becomes a token ("1 item selected, Computer Science").
- **Degree select**: full taxonomy dropdown (e.g. "Bachelor of Science (B.S.)"); options render on open; trusted click.
- **Resume upload**: hidden `input[type=file]` (data-automation-id `file-upload-input-ref`) — reveal via style + aria-label, snapshot, `files.upload` to that ref; success = "Successfully Uploaded!" chip (filename, size); raw `input.files` stays 0 (framework intercepts). 5 MB cap.
- **Websites**: one URL per row via Add Another.
- **Voluntary Disclosures**: race/gender/veteran selects (each with "Decline to State") + **T&C certification checkbox** (`termsAndConditions--acceptTermsAndAgreements`) — user approval only (rule 6).
- **CC-305 Self Identify**: Name, Employee ID (blank), signature Date (local today), three-radio disability status — **user's answer only** (rule 2).
- **Back preserves drafts**; **ids regenerate** on re-render (`workExperience-84--…` → `workExperience-317--…`) — never hardcode.
- **Post-application**: Candidate Home → My Tasks may hold a **"Voluntary Self-Identification" dialog** (Gender, Date of Birth MM/DD/YYYY, Race/Ethnicity, Pronoun) — separate from the application; reuse-policy answers apply; its Submit completes the task, not the application.
- Legacy caveats still apply: month/year dropdowns can mis-map non-standard formats ("05/2023", "Summer 2023"); stacked promotions can merge into one range; degree/major can mis-map — **verify every date and degree**. Work-history/education loops add rows dynamically — re-read after each add.
- **Verified live again Dec 2026 (Verizon, 5-step wizard)** — step count VARIES by tenant; read the stepper:
  - **Custom comboboxes** (`button[aria-haspopup=listbox]` + adjacent filter input; `personalInfoUS--gender`, `language-539--language`, Overall selects): open on **synthetic mousedown** on the button; trusted click / Enter / Space often fail or toggle shut. Long static taxonomy lists keep ALL options in the DOM — query without the visibility filter; `scrollIntoView` + synthetic mouse events work off-screen. Select-button `innerText` is just "Select One" — target by `aria-label` or `button[name=…]` (ids stable within a render generation).
  - **Option labels vary**: prefix-match ("No – I do not require employer visa sponsorship", "5 - Fluent"); option queries can carry stale leftovers from other typeaheads ("Computer Science") — filter by expected pattern. Menu toggle race: Escape + pause between dropdowns; a silent first-open fail → retry once, then trusted ref-click.
  - **Field-of-study picker asks scope first**: "Partial List (First 500 Entries)" vs "All" — click **All**, then query + Enter + trusted click (suffix " not checked").
  - **Controlled inputs clear on re-render** (field-of-study cleared twice, address inputs once): re-verify text inputs after every dropdown action; fill them LAST, verify immediately before Save. **DOM value ≠ selection**: typed typeahead text validates as empty until the OPTION is clicked — verify via "1 item selected, X" / chips, never `input.value`.
  - **Language rows**: Add → Language select + "I am fluent in this language." checkbox + Overall select (1-Beginner…5-Fluent). Fluent box OFF when speaking is below fluent (Japanese reading-advanced/speaking-intermediate → Overall 3, no tick).
  - **Role Description**: newline-separated plain-text approved bullets (de-LaTeX first). Spinbutton dates: click segment + real digit keys (06/2025, 09/2022, 05/2025 verified); "I currently work here" hides To.
  - **Account creation agent-permitted** (`preferences.workdayAccountPolicy`): Create Account → email/password/verify + required "I agree" consent (blocks with "Please check the box to continue" despite DOM `required:false`); honeypot on both auth forms; Verizon needed NO email verification code. Review renders consents read-only ("Terms and Conditions … Yes").
  - Question selects with long option labels; relatives-at-employer / board / spouse questions are NEW facts (ask), non-compete / gov / military reuse profile.

## ADP Workforce Now (`workforcenow.adp.com/mascsr/…recruitment.html?cid=…&jobId=…`)

Verified live Dec 2026 (Viability req 3019):

- **Flow**: job → Apply → "Tell us about yourself" (first/last/email/mobile/country) → Continue → **"Get your verification code" dialog** (phone or email — code is user-only, hand off) → wizard: Personal Information → Resume → Questions → Voluntary Self-ID → Review → Self-Attest & Submit (user ticks cert + clicks Submit).
- Personal Information: required **address block** (country combobox, line1, city, state, postal); **mobile locked when signed in via mobile OTP** ("You must sign in with your email address to update the mobile number") — informational, not blocking; SMS opt-in checkbox optional → default unchecked.
- **State field = combobox with `select-filter-input`**: typing opens the filter input; options render "TX - Texas"; **filter matches prefixes only** ("Texas" → "No match found", "TX" → matches); commit with mousedown/mouseup/click on the option.
- **Address country = react-select (MDFSelectBox)**: programmatic value shows display text but never commits (red border rgb(197,52,34) + `menu-is-open`); click the option in the opened menu via mouse-event sequence.
- Inputs carry `aria-label`, not `<label>`; the 245 country options eat the snapshot line budget so address/State/Postal vanish from snapshots — use `find()` per label; re-renders clear filled text inputs (re-fill + verify).
- Resume step: hidden file input → upload → **"Bravo! We have your resume."** chip.
- Questions step: conditional follow-ups can stay **visible + required** when the parent answer is No → fill "N/A"; references are free text (store to profile for reuse); "how did you hear" is a small employer-specific list (Glassdoor often absent → "Other" honestly).
- Self-ID: gender/ethnicity/race comboboxes + veteran/disability as custom `<sdf-radio-button role=radio>` (no native input — `check` tool fails; trusted click; verify `aria-checked`).

## Workable (`apply.workable.com/<account>/j/<id>`)

Verified live Dec 2026 (Multi Media):

- Compact single form: personal info (first/last/email/pronouns/phone+country) → profile (resume upload; education optional) → details (GitHub link, accommodations radio, work-auth radio, sponsorship radio) → Submit. **No EEO block, no certification checkbox** on this tenant.
- Resume: hidden `input[type=file]` (`value=<hidden>`) — `files.upload` straight to that ref; chip confirms filename.
- Radios: snapshot refs misalign with the real inputs — native `input[type=radio]` accepts synthetic `.click()`; verify `.checked`.
- Cookie banner "Decline all" is safe (site UI, not an application consent).

## Ashby (`jobs.ashbyhq.com/<org>`)

- Posting API (keyless): `GET https://api.ashbyhq.com/posting-api/job-board/<org>?includeCompensation=true` — one request returns the whole board with `descriptionPlain`, `jobUrl`, `applyUrl`, compensation. The API does **not** return the application form's questions — read the page.
- Application form fields resemble Greenhouse (contact, custom questions, EEO-style selects); do the full inventory.

## Paylocity (`recruiting.paylocity.com/Recruiting/jobs/Apply/<id>`)

Verified live Dec 2026 (Gravitate Energy, 4-step wizard):

- Flow: Step 1 Info+work+education → Step 2 work-auth/sponsorship radios → Step 3 references → Step 4 review + **truthfulness acknowledgement checkbox** (user-only) + Submit. Step-4 "Edit" buttons are `div.button` (not links) — JS `.click()` them to jump back; radios/dropdowns survive re-navigation.
- Resume upload: modal ("Apply with resume") has its own hidden file input inside `div.modal` (un-hide ancestor chain if needed); the **main-form resume slot is a separate `input[type=file]`** with context "Select Resume to Upload" — that's the one to upload to. Autofill ("Fill out application with my resume") populates everything but **mis-splits names** (Last=middle-name style errors, then append-corruption on retype) — fix via native value setter + input/change/blur events (browser `fill` appends instead of replacing on this tenant).
- Controlled date widget (`info.dateAvailableToStart`): native setter shows the DOM value but internal state stays empty ("(date) is required" on Next) — **must type with real keystrokes** (`press` per char + Tab); it normalizes to ISO.
- Custom comboboxes (supervisor-contact, degree, reference type): DIV triggers — `scrollIntoView` + synthetic click opens; options are `[role=option], li, [class*=option]` — dispatch mousedown/mouseup/click on the option. Verify via the element's id/name text after selection.
- Autofill garbage watch: work-history "Address Line 1" gets stuffed with the literal city+state string — clear it (native setter) or the review page renders duplicated Contact lines; user flagged this.
- Review page shows every answer — re-read it before the cert gate; errors surface only on Next Step as `[class*=error]` divs.

## Indeed Apply (`smartapply.indeed.com/beta/indeedapply/…`)

Verified live Dec 2026 (NextEra Analytics):

- Use when the employer has **no external ATS posting** (Indeed "Apply with Indeed" only). Requires the user's Indeed session already signed in — never touch credentials; if a login wall appears, hard stop + hand off.
- Flow: "Review your resume" (29%) → "Highlight details from your resume" (57%, review auto-extracted work/edu bullets) → "Review your application" (100%) → Submit. Progress % is in the page text.
- Resume swap: "Use a different resume" → dialog → hidden `input[type=file]` (reveal via style + aria-label, then `files.upload` to its ref). Uploaded file shows "Uploaded just now".
- The 57% details screen lists parsed bullets — verify against the tailored PDF; it's what employers see alongside the file.
- Job-alert checkbox on the final page = marketing opt-in: leave **unchecked** (policy). Post-apply demographic survey: **never touch** (user-only domain).
- Screening questions vary per employer — some Indeed Apply flows add work-auth/location questions; inventory before claiming "none".
- Submit is always the user's click ("Submit your application"); confirmation = "Your application has been submitted!" + email notice.

## Cross-platform rules

- **Recognized work-authorization / sponsorship / EEO questions are sensitive**: answer only from explicit profile/user answers (every production tool deliberately skips or restricts these). Unusual wording can evade a matcher — final review always matters.
- **Voluntary self-ID blocks** may bundle employer-added questions (e.g. "Are you a former employee?") that *look* like mandated EEO but are tenant additions. Treat a first-time-seen question as new: surface it to the user, cache the answer per-employer only.
- **Consent / declaration checkboxes** ("I acknowledge…", "I agree…"): these are the user's — fill only with approval, flag in handoff.
- **Signatures** (type-your-name-to-sign): you may type the user's name but mark it for review.
- **CAPTCHA / OTP / identity checks**: always the user's. Never bypass.
- **Tool schema gotchas**: `fill_form` fields need an explicit `type: "text"|"select"|"check"`; `press` rejects `" "` (empty key) — use `"Space"`.
- **Company-identity collisions**: the same job title can exist at different companies across boards (RTX BBN vs Verizon both posted "Full Stack AI Software Engineer" in Dec 2026). Confirm the OFFICIAL posting's company, and its clearance/citizenship lines, before scoring high or applying — clearance-required = hard blocker per the rubric.
- **Approval scopes live in preferences**: `resumeReviewPolicy` (PDF review before fill/submit), `workdayAccountPolicy` (+ `consentCheckboxApproval`), `termsAndConditionsApproval`, `reusePolicy`. Check them before treating a consent as forbidden or allowed.