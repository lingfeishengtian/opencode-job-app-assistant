# Field Taxonomy — source & rule for every field type

Every field an application form can contain, where its answer comes from, and the rule. "Source" values: **profile** (stored candidate facts), **draft-review** (agent drafts from resume + job, user must review), **ask** (must get a user answer), **user-only** (always the user's).

| Field | Examples | Source | Rule |
|---|---|---|---|
| Name | Full name, first/last, "Given name"/"Surname" | profile | Fill; split multi-part name fields correctly |
| Email | Email address | profile | Fill; verify format kept |
| Phone | Mobile number, tel | profile | Fill with dial code if the form has a country selector |
| Current location | City/state, "Current location" | profile | Typeahead: type → pick suggestion → **verify it stays selected** |
| Current company / org | Employer, "Current company" | profile (current employer) | Fill |
| Links | LinkedIn, GitHub, **portfolio**, Twitter, "Other website", personal site | profile | Fill **every** link field present — portfolio is commonly missed |
| Resume / CV upload | Resume file, "Attach resume" | tailored PDF (`documents/tailor-*/`; stem via `preferences.resumeFileBase`) | **Upload FIRST**, wait for parse, then fill the rest so answers overwrite the parse |
| Cover letter | Cover letter upload / text box | optional | Upload/text only if relevant; draft + review; don't pad |
| "Additional information" / comments | Optional text box | optional | Leave blank unless there's something genuinely relevant — don't repeat the resume |
| Custom screening questions (text) | "Why this role?", "Describe a project", "Tell us about X" | draft-review | Draft from resume + job; honest, specific; never claim a skill not in the record; **user reviews** |
| Custom screening questions (select/radio) | "Years of experience with <tool>", degree level | profile or draft-review | Match an offered option; **numbers drift — confirm** |
| Work authorization | "Legally eligible/authorized to work in the US?" | **ask** (or profile if explicitly set) | **Never guess** — wrong answer is a hard filter |
| Visa / sponsorship | "Require sponsorship now?", "Will you require sponsorship in the future?" | **ask** (or profile) | **Never guess**; two separate questions — answer both |
| Non-compete / restrictive agreements | "Subject to a non-compete…?" | **ask** | **Never guess**; options may include "Not sure / would like to discuss" |
| Veteran status | "Are you a protected veteran?" | profile or **ask** | Voluntary; "Decline"/"I am not a veteran" options exist |
| EEO — race/ethnicity | "Race", "Ethnicity" (Hispanic/Latino + race) | profile or **ask** | Voluntary; stored separately from the résumé review; **Decline** option is equivalent; never infer |
| EEO — gender | "Gender" | profile or **ask** | Voluntary; never infer |
| EEO — disability | Disability status (+ signature that appears conditionally) | profile or **ask** | Voluntary; signature/date field appears **only after** an answer — conditional (Step 4) |
| Salary / compensation expectation | "Desired compensation", "Salary expectation", "Would you accept $X?" | profile guidance + **confirm** | Scope to **this posting's range**; **confirm the number with the user** — drafted numbers are not looked up |
| "How did you hear about us?" | Source question | honest source | Answer with the real board/search used; **never claim a referral** |
| Start date / availability / notice period | "When can you start?", notice period | profile or ask | Count from today if a date is asked; profile notice period if empty |
| Relocation / onsite / hybrid / remote | "Willing to relocate?", "Onsite/hybrid/remote?" | profile | From accepted arrangements; flag if unclear |
| Marketing / SMS / talent-pool opt-ins | "Opt-in to texts", "Join talent pool", "Job alerts" | default **No** | Leave blank/No unless profile says otherwise; flag the choice |
| Consent / certification checkboxes | "I agree to Privacy Policy & Terms", "I certify statements are true", GDPR consent | **user-only** (approval required) | **Never tick silently**; fill only with explicit approval; list in handoff |
| Pronouns | Pronoun checkboxes | profile (from gender) or ask | Fill from profile if set; else ask |
| Date fields (general) | Any date input | ask/profile | Match the field's expected format (read placeholder); verify |
| References / emergency contact | Someone else's name/email | **user-only** | **Skip** — never fill fields that belong to another person |
| Submit / Send / Apply-final | The submit button | **user-only** | **NEVER click.** Hand off. |

## Answer-quality rules

- **Numbers are drafted, not looked up** — salary, years-of-experience, and similar figures change between runs. Always confirm with the user before filling.
- **Honesty over optimization** — never claim a referral, a skill, a tool, or an experience the record doesn't show. "How did you hear" must be the real source.
- **Legal/demographic facts come from the user or an explicitly-set profile value only** — never inferred from the resume, the job, or context.
- **Voluntary fields** (EEO, marketing, talent pools): answering or declining are both fine; the choice belongs to the user, and declining has no adverse effect.
- **Optional text boxes**: blank is a valid, often preferable answer — do not generate filler.