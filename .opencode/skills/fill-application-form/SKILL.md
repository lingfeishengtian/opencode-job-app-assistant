---
name: fill-application-form
description: Fill job application web forms (Lever, Greenhouse, Workday, Ashby, and custom ATS pages) using the in-app browser. Use when the user asks to apply to a job, fill out an application, or complete an ATS/careers-page form. Fills and verifies every field but NEVER submits — the user always clicks Submit.
---

# Fill Job Application Forms

Fill an employer's application form completely and correctly, then hand off for the user to submit. Built from research on web-agent form-filling (FormFactory, FormGym, WebCanvas/Mind2Web-Live) and the converged rules of production autofill tools (atsfill, JobFill, OwlApply, ApplyBuddy, Jobaholic, Joblex). Academic benchmarks put autonomous form-filling agents under 5% accuracy — the failure modes are dynamic layouts, conditional fields, stale selectors, and skipped fields. This workflow is designed around exactly those failures.

## Hard rules — never violate

0. **PDF review gate (user directive, stored in `preferences.resumeReviewPolicy`):** before filling ANY application form, present the tailored PDF (`documents/tailor-*/`) to the user for review and wait for explicit approval. Never fill or advance a form whose tailored resume the user has not approved. Open the PDF in a browser tab (`tabs.open({ path })`) so the user can read it.
1. **NEVER click Submit / Send / Apply-final / "Submit Application".** The user always presses it. You fill, verify, and hand off. (On multi-page forms you may advance with Next/Continue only under the strict conditions in §Multi-page.)
2. **NEVER guess legal or demographic facts** — work authorization, visa/sponsorship, veteran status, EEO (race/gender/disability), non-compete/restrictive agreements, disability. Fill only from the candidate profile or an explicit user answer. If missing → **ask**, or leave blank and flag it. A wrong auto-selected eligibility answer is a hard filter that disqualifies the applicant.
3. **CAPTCHA / login wall / "prove you're human" / bot detection → HARD STOP.** Do not attempt to bypass or solve. Tell the user exactly what blocked you and hand off. **Exception (user directive 2026-12-29, `preferences.workdayAccountPolicy`):** creating a NEW Workday account IS permitted — sign up with the stored credentials (`candidate_profile.credentials.workday`). Email/phone verification codes remain user-only: if Workday demands a code or link, hand off that step. Existing-account sign-ins and CAPTCHAs stay hard stops.
4. **NEVER fabricate content** — screening answers, "why this company", years of experience, salary numbers. Draft only from the resume + profile, mark every draft for user review, and **confirm any number (salary, years) with the user before filling** — drafted numbers are not looked up and drift between runs.
5. **Do not overwrite** a field the user or the site already filled, unless the user explicitly asks.
6. **Certification / consent checkboxes** ("I agree to the Privacy Policy & Terms", "I certify that all statements are true and complete"): fill **only with explicit user approval**, and list them prominently in the handoff summary. Never tick them silently.
7. **NEVER fill honeypot/trap fields** (e.g. Workday's hidden `name="website"` — "This input is for robots only, do not enter if you're human"). Detect by name/placeholder/honeypot wording and leave blank, always.

## Step 0 — Load the candidate profile + build the FULL fact map

Read the stored profile (AutoJobApper preference key `candidate_profile`; if absent, ask the user to build it). It holds the stable facts: name, email, phone, location, links (LinkedIn/GitHub/portfolio), work authorization, sponsorship (now/future), veteran status, EEO preferences, salary guidance, and the "how did you hear" policy.

**Build the fact map from the ENTIRE resume source, not headings.** Parse every `resumeItem`/bullet line of the tailored `.tex` (and the profile) into a structured `fact → value` map — or simply run `node scripts/resume-facts.ts` (outputs `data/resume-facts.json`: experiences with all bullets, education incl. GPA/honors, projects with tech/awards, skills). Heading-level extraction alone has missed bullet-level facts — a real session left "Overall Result (GPA)" blank because GPA: 3.9; Summa Cum Laude lived in a bullet under Education, not the subheading. Capture: degrees **with GPA/honors**, every employer with title/dates/location/**all bullets**, every project, every skill line, dates.

**Reuse policy (user directive, stored in `preferences.reusePolicy`):** if a form asks for a fact already in the profile or explicitly answered earlier in this session (e.g. an EEO gender/race answer reused for a separate self-ID survey), **reuse it without re-asking**. Ask only for genuinely new facts (DOB, pronouns, salary for a new range, address if not stored). Store every new fact the user gives (address, DOB…) into `candidate_profile` immediately — "store form information somewhere so you remember" is a standing request.

Mark every field with **no** known answer as `ASK-or-leave-blank`. Per-role items (compensation for this range, "how did you hear about *this* company", free-text screening questions) are **not** in the profile — handle them in Step 3.

## Step 1 — Pre-flight field inventory  ← the step that was skipped and caused missed fields

**Do not fill anything until this inventory is complete.** The original session declared a form "complete" while leaving two certification checkboxes, the entire EEO section, and the portfolio URL untouched — because the agent worked from a partial interactive snapshot instead of enumerating the whole form.

- Take a **full** snapshot (`interactive: true`) **and** read all visible static text: section headings, certification statements, "voluntary" / "completion is optional" notes, and required markers (`✱`, `required`).
- Enumerate **every** interactive element: text/email/tel/number/password inputs, textareas, `<select>`/comboboxes, radio groups, checkboxes, file inputs, date fields, typeahead/suggestion pickers.
- Enumerate **every section**: contact block, links, resume/cover-letter uploads, custom/screening questions, work-authorization questions, EEO / self-identification, certifications/consents, submit area.
- Produce a complete map: `ref → { label, type, required?, section, planned value, source (profile | draft-review | ask | user-only) }`.
- If you are not certain you captured everything, **scroll the entire form and re-snapshot** before proceeding. Forms are long; the certification and EEO blocks are usually at the bottom and are the easiest to miss.

## Step 2 — Upload the resume FIRST

- Locate the resume/CV file input and upload the tailored PDF (stem configurable via `preferences.resumeFileBase`).
- **Wait for the site to parse it** ("Analyzing resume…" → "Success!" or "Couldn't auto-read resume"). Many ATS pages auto-fill fields from the uploaded resume; your explicit answers must **overwrite** the parse, so fill everything *after* this step settles.
- If parsing fails or the file is rejected, note it and continue filling manually.

## Step 3 — Fill every field (section order)

For each entry in the inventory map:

- **Text inputs** (name, email, phone, current company, links): fill from profile with `fill`.
- **Selects / comboboxes**: use `select` with the option's **text or value** (never an invented ref). If options only render when opened, open and read them first. Note: on some ATS the option *text* differs from its *value* — match by text, then verify.
- **Radio groups**: select exactly one option by its text. For eligibility/sponsorship/non-compete radios: use the profile answer, or **ask** — never guess.
- **Checkboxes**: consent/certification → user approval required (rule 6). Optional marketing/SMS opt-ins → default to **No** unless the profile says otherwise, and flag the choice.
- **Typeahead / location pickers**: type the value, pick the matching suggestion, then **verify it stays selected** (these silently drop values). For taxonomy pickers (skills, field-of-study) see §Taxonomy typeaheads below — they behave very differently from location pickers.
- **Date fields**: match the format the field expects (read its placeholder); verify. **Workday-style spinbutton date sections reject programmatic `fill`** (values get cleared or garbled: "06"→"", "2025"→"2012"). Use one of two proven patterns:
  1. **Calendar trigger** (aria-label "Calendar"): trusted click → year arrows (`Next Year`/`Previous Year`, synthetic `.click()` works) → month/day cells. Day cells carry aria-labels like `"Tuesday 29 December 2026"` — **match the full aria-label** so leading/trailing days of adjacent months ("29" from November) can't be mis-picked.
  2. **No trigger** (bare MM/DD/YYYY inputs): trusted click the segment, then **press real digit keys** (`browser.press` per character) — this works where `fill` fails.
  - **"Today" validations use the CLIENT's local timezone**, not UTC: a signature date of the UTC day can fail with "Enter today's date" while the user's local day is yesterday. Sign with the user's local date.
- **Hidden file inputs (resume upload)**: `files.upload` needs a ref to the actual `input[type=file]`; hidden inputs never appear in snapshots. **Reveal it first** (`style.cssText` display/visibility/opacity + an `aria-label`), snapshot, upload to that ref. Success = the site's own chip/text ("Successfully Uploaded!", filename + size) — the raw `input.files.length` often stays 0 because the framework intercepts the file.
- **Free-text screening questions** ("Why this role?", "Describe a project…"): draft from resume + the job, **mark `draft-review`**, or ask the user. Keep answers honest and specific; never claim a skill/tool not in the record.
- **"How did you hear about us?"**: answer with the honest source (the job board/search you actually used). **Never claim a referral** you don't have.
- **Compensation / salary expectation**: use the profile guidance scoped to *this* posting's range, and **confirm the number with the user** before filling (rule 4).

**Refs go stale after interactions** (React/Vue/Angular re-render). Re-snapshot before acting on a new element if the page changed since your last snapshot. Use the browser `fill`/`check`/`select` tools (they dispatch proper input events) rather than setting `.value` directly — framework inputs silently ignore direct assignment. **When duplicate labels exist** (three "Select One" buttons), a label→ref map collapses them — keep an **ordered list** of `{ref, kind, label}` and index by position/heading context. **Synthetic `.click()` works on some widgets and is ignored by others** (typeahead options and react-virtualized rows often check `isTrusted`; date-picker arrows/cells, token-delete icons, and plain checkboxes accept synthetic clicks): try synthetic first (cheap), fall back to a trusted snapshot-ref click.

## Step 4 — Catch conditional / dynamic fields

Forms reveal fields in response to answers: "please give details" boxes, a disability signature appearing only after you answer the disability question, location follow-ups, dependent field groups.

- **Re-read the form after filling.** If new required fields appeared, fill them under the same rules and re-verify.
- Repeat until a full re-read produces **no new fields**. (WebCanvas/Mind2Web-Live show dynamic field emergence is a top failure cause.)

## Step 5 — Read back and verify  ← the second safeguard against "done but incomplete"

- **Read every field's value back** (via `evaluate`) and confirm each holds the intended value. Do not trust that a fill "took".
- **Probe the right thing per control type** — `innerText` alone gives false negatives/positives: text values live in `input.value` (a company/school name never appears in innerText), typeahead selections render as **token chips / "N items selected"** text (the option's aria "press delete to clear value" *means selected*; `aria-checked` probes misread tokens), checkboxes/radios via `.checked`, spinbutton dates via their input values. Combine value probes with the section's visible text.
- Build a **completion checklist**:
  - every **required** field (`✱`) has a value;
  - every **radio group** has exactly one selection;
  - every **certification/consent** is in its approved state (or explicitly flagged for the user);
  - **EEO / self-ID** is answered from the profile, or explicitly declined/blank by user choice;
  - **nothing is unexpectedly blank** — every empty field is a known-voluntary or user-flagged field.
- Classify each field: `filled (profile)` · `drafted (needs review)` · `user answer` · `left blank (voluntary/declined)` · `needs user`.

## Step 6 — Hand off (do NOT submit)

- **Persist what the form asked**: record the form's questions/fields and the answers filled via `autjob_job_track`'s `formQa` parameter (stored in `applications.form_qa`, shown in the panel's application detail). Do this for every application — it is the audit trail for "what was asked".
- Present the completion checklist **and** a screenshot of the filled form.
- State plainly: everything is filled and verified; **the user clicks Submit**.
- List exactly what still needs the user (answers you couldn't make, drafts to review, certifications to confirm).
- If a CAPTCHA / bot wall is present at submit time, that is the user's manual finish — you stay out.

## Multi-page forms

Fill each step. You may press **Next / Continue / Review** only when ALL hold: the button text is exactly Next/Continue/Review, the form shows "step N of M", every required field on the current page is filled and verified, and the page actually changes. **The final page — the one carrying Submit — always belongs to the user.** Never press a submit-type button on any page.

**Workday wizard specifics** (verified live, Dec 2026): 6 steps — My Information → My Experience → Application Questions → Voluntary Disclosures → Self Identify → Review — with **Save and Continue** / **Back** (same advance-only permission as above). **Back preserves all draft data**, but element IDs are **regenerated** on re-render (`workExperience-84--…` → `workExperience-317--…`) — never hardcode ids; re-derive per visit. Checking "I currently work here" hides the end-date fields (expected, not a missing field). If the wizard opens with **Create Account / Sign In**, that's a login wall → hard stop (rule 3): the user creates or signs into the account, then you continue from wherever it lands.

## Iframes, shadow DOM, and embedded forms

- Some employers embed the ATS form in an iframe or a dialog over a job list. If the form isn't reachable in the top-level document, read/fill within the correct frame (`frames` → `frameID`), or open the employer's **hosted** ATS board directly (e.g. the Lever/Greenhouse URL) instead of the embedded copy.
- Controls inside closed shadow DOM or unusual cross-origin frames may not be operable — list them for the user rather than forcing.

## Lessons from the session this skill was built on

| What went wrong | Fix baked in here |
|---|---|
| Missed two certification checkboxes (privacy/TOS + truthfulness) | Step 1 full inventory + Step 5 checklist + rule 6 |
| Missed the entire EEO section | Field taxonomy + profile + Step 5 checklist |
| Missed the portfolio URL | Candidate profile (links pre-stored) |
| Had to ask mid-flow for eligibility/sponsorship/non-compete | Profile pre-fill; ask only for what's missing |
| Clicked Submit once | Hard rule 1 — never submit |
| Stale refs after resume upload / re-render | Re-snapshot rule in Step 3 |
| Guessed the desired-compensation number | Rule 4 — confirm numbers with the user |
| Missed GPA (bullet-level education fact; headings-only extraction) | Step 0: full fact map from the entire resume source |
| Spinbutton date inputs garbled by `fill` ("06"→"", "2025"→"2012") | Calendar-picker or real-keystroke patterns (§Step 3) |
| Signature date rejected — UTC day vs user's client-local day | Sign with the user's local date (§Step 3) |
| Skill search stale "No Items." (latency; programmatic set doesn't trigger) | Enter-commit + 4–6 s wait (§Taxonomy typeaheads) |
| Virtualized taxonomy wouldn't scroll (scrolled an ancestor) | Scroll the ReactVirtualized grid element itself |
| Synthetic clicks ignored on typeahead options | Trusted ref-click fallback (§Step 3 refs rule) |
| Three "Select One" buttons collapsed into one ref | Ordered `{ref, kind, label}` list, index by position |
| `files.upload` rejected the "Select files" button | Reveal hidden file input + aria-label, upload to it |
| innerText probe reported saved work/experience as missing | Probe `.value` / token chips / `.checked` per control type |
| Re-asked the user about facts already answered | Reuse policy (§Step 0 + `preferences.reusePolicy`) |
| Typed Field-of-Study text validated fine but Save failed "required and must have a value" | **DOM value ≠ component state** — typeahead/controlled fields need the OPTION selected (trusted click); verify via section text ("1 item selected, X")/chips, never `input.value` |
| Address/field-of-study inputs filled, then empty after a dropdown op | **Re-renders clear text inputs** — re-verify after every dropdown action; fill text fields LAST and verify immediately before advancing |
| State combobox: filter "Texas" → "No match found" | Options are "TX - Texas" — **filter matches prefixes only**; type "TX" |
| `check` tool: "Target is not an enabled checkbox or radio" on ADP radios | Radios are custom `<sdf-radio-button role=radio>` web components (no native input) — **trusted click** the ref; verify `aria-checked` |
| Snapshot missing address/State/Postal fields | Long option lists (245 countries) eat the snapshot line budget — use `find()` per label; prefer DOM `id`/`name` selectors for custom ATS components |
| RTX posting with Verizon's exact job title | **Company-identity collisions across boards** — verify official posting company + clearance/citizenship lines before scoring high (clearance = hard blocker) |

## December 2026 live-session mechanics (Verizon Workday · Viability ADP · Multi Media Workable)

- **Workday custom comboboxes** (`button[aria-haspopup=listbox]` + adjacent filter input; e.g. `personalInfoUS--gender`, `language-539--language`, Overall selects): open on **synthetic mousedown** on the button — trusted click, Enter and Space often fail or toggle shut. Long/static taxonomy lists keep ALL options in the DOM: query without the visibility filter, `scrollIntoView` + synthetic mouse events work off-screen.
- Select-button `innerText` is just "Select One" (accessible name lives outside): target by `aria-label` or `button[name=…]` (ids stable within a render generation; snapshot refs go stale fast after re-renders).
- **Dropdown option labels vary** — prefix-match ("No – I do not require employer visa sponsorship", "5 - Fluent"); option queries can contain stale leftovers from other typeaheads ("Computer Science") — filter by the expected pattern.
- **Menu toggle race**: Escape + pause before opening the next dropdown; a first open attempt can silently fail — retry once, then fall back to a trusted ref-click.
- **Field-of-study picker asks scope first**: "Partial List (First 500 Entries)" vs "All" — click **All**, then query + Enter + trusted click on the " not checked"-suffixed option.
- **Language rows**: Add → Language select + "I am fluent in this language." checkbox + Overall select (1-Beginner…5-Fluent). Map user-stated proficiency; leave fluent UNCHECKED when speaking is below fluent (e.g. Japanese reading advanced / speaking intermediate → Overall 3, no fluent tick).
- **Role Description** textarea: paste approved bullets as newline-separated plain text (de-LaTeX: `\$`→`$`, `\&`→`&`, `\sim`→`~`, `\textsuperscript{2}`→`2`).
- **Wizard step count varies by tenant** (Illumina 6, Verizon 5) — read the stepper, never assume the map.
- **Account creation is agent-permitted** (`preferences.workdayAccountPolicy`): Create Account → email + password + verify + the required "I agree" consent (DOM `required:false` but blocks with "Please check the box to continue" — approval scopes live in `workdayAccountPolicy.consentCheckboxApproval` / `termsAndConditionsApproval`). Honeypot on BOTH auth forms ("Enter website… robots only") — never fill. Verizon creation needed NO email verification code.
- **Review renders certifications read-only** ("Terms and Conditions … Yes"); some tenants have no pre-submit cert checkbox — T&C at disclosures was the only consent.
- **ADP Workforce Now** (see ats-forms.md): guest contact + address step → verification-code dialog (user-only) → wizard; state combobox filter-input prefixes; MDFSelectBox country needs a real option click; "Bravo! We have your resume."; conditional questions stay visible+required when the parent is No → "N/A"; Self-Attest checkbox + Submit are the user's.
- **Tool schema gotchas**: `fill_form` fields need explicit `type: "text"|"select"|"check"`; `press` rejects `" "` — use `"Space"`.
| Honeypot trap field on Workday ("robots only") | Rule 7 — never fill trap fields |

## December 31 live-session lessons (Gravitate Paylocity · NextEra Indeed Apply)

Tenant mechanics live in `references/ats-forms.md`; the transferable lessons:

- **Resume autofill is untrusted draft data — audit every autofilled field against the fact map** before declaring a step complete. Today's autofill bugs the checklist missed but the USER caught: last name mis-split (Middle promoted to Last, then append-corruption on retype), degree auto-set to "Other" (resume says BS), and work-history "Address Line 1" stuffed with the literal city+state string (review page rendered duplicated Contact lines → "Contact looks odd for both jobs").
- **required ≠ correct.** An optional-but-displayed field silently dropped its value (home Address Line 1: `fill_form` reported success, value never landed) and validation passed because the field wasn't required. The final review/summary page is the last place to catch this: **diff every displayed value against the profile facts**, not just required-field presence.
- **Input-method matrix for controlled forms** (when `fill` misbehaves): (a) native value setter (`HTMLInputElement.prototype` setter) + input/change/blur events — works for text/textarea on React tenants; (b) **real keystrokes + Tab** — the ONLY pattern that works for controlled date widgets (native setter shows the DOM value but internal state stays empty → "(date) is required" on Next; keystrokes normalized "01/21/2027"→"2027-01-21" and stuck); (c) never retype over a corrupted field with `fill`/`press` alone — it appends.
- **Fresh regex per `find()` parse.** Reusing an exhausted `/g` regex (lastIndex at end) on the second parse yields zero matches → null ref → failed click. Parse each find result with a new literal.
- **Identify controls by id before acting.** Two "No" dropdowns collided on a text-find ref (`@e2993` was "Have you worked with us before?", not the supervisor combobox) — dump every element matching the pattern with `id`+current value, then target. Custom DIV comboboxes: `scrollIntoView` + synthetic click to open, dispatch mousedown/mouseup/click on the option, verify via the widget's own text after.
- **Modal file inputs may never gain an a11y ref** even after un-hiding the ancestor chain (`div.modal` display:none) — `find()` returns nothing usable. Fall back to the **main-form resume slot** (a separate `input[type=file]` with real context text) instead of fighting the modal.
- **Browser-wide timeout recovery:** a heavy `evaluate` froze the CDP connection (even `tabs.list` timed out). Pause ~8 s, retry `tabs.list` ONCE; never blindly repeat the mutating action or start another recording. Keep evaluate scripts light.
- **Indeed Apply is a legitimate channel when no external ATS posting exists** (NextEra: "Apply with Indeed" only, no company link in the JD): the user's signed-in session carries through (never touch credentials); swap the default resume via "Use a different resume" → dialog → reveal hidden file input → upload ("Uploaded just now" = success); verify the auto-extracted bullets on the 57% details screen against the tailored PDF; leave the job-alert checkbox unchecked (marketing opt-in policy); the post-apply demographic survey is never touched.
- **Policy held cleanly under pressure:** truthfulness acknowledgement = user ticked + submitted themselves; new facts stored the moment they were given (supervisor-contact per employer, "available to start = always today+3 weeks", reference type/years) so the NEXT form reuses them without re-asking.

## Taxonomy typeaheads (Workday skills / field-of-study style pickers)

Distinct from location pickers — verified mechanics:

- **Two list behaviors**: a *static* "first 100 results alphabetically" list (field-of-study — no filtering ever; you must **scroll to the entry**) vs a *search* list (skills — query-driven, server-side).
- **Virtualized rendering**: the list is a ReactVirtualized grid — only ~15 options exist in the DOM, absolutely positioned. Scroll **the grid element itself** (`el.scrollTop`, found via `scrollHeight >> clientHeight` on the `[role=listbox]` with the ReactVirtualized class) — scrolling an ancestor does nothing.
- **Search commit**: programmatic value-setting (`fill`, `execCommand insertText`) does **not** trigger the search. Type the query, then **press Enter** to commit; results land after **4–6 s** of server latency — checking at 1 s shows stale "No Items.".
- **Option labels carry a " not checked" suffix** — match with startsWith/regex, never exact equality.
- **Selection needs a trusted click** on the option's snapshot ref (synthetic clicks are ignored). Selected tokens render as chips; removal = synthetic click on the token's delete SVG (that one works synthetically).
- **Verify via the section text** ("N items selected", token chips), not aria-checked probes.

## ATS skill alignment

When the form has a skills field and the user asks for ATS alignment:

1. Extract the tech keywords from the **official posting** (languages, frameworks, tools — e.g. "Java, C#, C++ and Python (Java preferred)", "data analysis", "CI/CD").
2. Search the employer's taxonomy for each; add the matches that exist.
3. **Truth guard**: skip anything not backed by the resume (a JD listing C# does not justify adding C#). Preferred-stack boosts (e.g. Rust) still apply.
4. Keep core-stack skills already added; don't pad with soft skills the taxonomy forces.

## Employer policy clauses in the posting

At verification time (before filling), scan the official posting for policy lines and **flag them to the user**:

- **Generative-AI bans** ("prohibits the use of generative AI in the application and interview process") → surface it; the user decides per application (stance stored in `preferences.aiAssistanceStance`: narrow reading = user-authored content + agent-as-automation is acceptable; flag, don't re-litigate, never generate unsanctioned content).
- **Sponsorship eligibility** ("not eligible for visa sponsorship") → cross-check the profile answer; a citizen answering "No sponsorship needed" is consistent, a mismatch is a hard flag.
- **Background-check / accommodation statements** → informational; mention in handoff.

## Post-application tasks (separate from the application)

After submitting (or after account creation), employer portals may assign tasks on the **Candidate Home / My Tasks** page — e.g. Workday's "Voluntary Self-Identification" dialog (gender, DOB, race/ethnicity, pronouns). These are **not** the application form: fill them under the same hard rules, applying the **reuse policy** (EEO answers already given → reuse without re-asking; DOB/pronouns → ask if new, then store to profile). Completing such a task dialog (its own Submit) is task completion, not an application submit.

## References

- `references/ats-forms.md` — Lever / Greenhouse / Workday / Ashby field maps and quirks.
- `references/field-taxonomy.md` — every field type, where its answer comes from, and the rule for it.