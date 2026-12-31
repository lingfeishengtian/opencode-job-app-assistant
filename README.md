# AutoJobApper

A self-hosted job-search assistant: discovery → security screening → deterministic
LaTeX resume tailoring → assisted application filling, with a desktop panel for
tracking. The agent does the legwork; **the human always reviews and submits**.

Built as an OpenCode plugin (server + GUI) plus a plain CLI engine over SQLite.

> **⚠️ Assistant, not autopilot — you review, and you press Submit.**
> AutoJobApper does the legwork (discovery, security screening, deterministic resume
> tailoring, and filling ATS forms field-by-field), but **a human must review every
> application and click Submit**. The agent never submits on your behalf, never ticks
> certification or consent checkboxes without your explicit approval, and halts at any
> login, CAPTCHA, or bot-check wall. You stay in control of every submission.

## What it does

1. **Discovery** — pulls listings from keyless job feeds (Remotive, Arbeitnow,
   RemoteOK, WeWorkRemotely, Himalayas) and ATS boards (Greenhouse, Lever, Ashby),
   plus browser scraping of boards/HN threads when asked.
2. **Security screening** — every listing is prompt-injection-scanned on import
   (`jobs_scan`) and screened against scam typologies before scoring (see
   `.opencode/skills/job-security-scan`). Suspicious listings are quarantined,
   never scored or acted on.
3. **Filtering & scoring** — deterministic preference filter (locations, remote,
   salary floor, title-level skips) then rubric pre-score; the agent adds judged
   scores with evidence after verifying the official posting.
4. **Tailoring** — resumes are assembled from an approved content library
   (parsed LaTeX source → item ids → selection JSON → render → compile → gates).
   The agent never free-writes resume prose; every bullet traces to an approved
   library item (truth guard), and every PDF must pass all gates (1 page, no
   overflow, ATS-safe, contact/name present, cliché lint).
5. **Assisted applying** — the agent fills ATS forms field-by-field in the
   in-app browser and stops at the certification/Submit step: **the user clicks
   Submit**. A one-time approval code documents the go-ahead.
6. **Tracking** — applications, follow-ups, approvals, and the candidate profile
   live in SQLite; the desktop panel shows Jobs / Applications / Follow-ups /
   Profile with a pipeline sankey and per-application form Q&A audit trails.

## Layout

```
src/                    engine: CLI + libs (store, latex, assemble, gates,
                        score, filter, sanitize, sources, db)
plugins/autjob/         OpenCode plugin
  server.ts             RPC + agent tools (library, prefs, jobs, tailor, track)
  rpc.ts                RPC contract between panel and server
  gui/                  desktop panel (multi-module: init, tabs, sankey, profile)
scripts/                pipeline, HN scraper, GUI fixture/harness builders
test/                   node:test unit tests + sanitized resume fixtures
test/gui/               headless GUI harness (emulator + probe) — see docs/gui-testing.md
docs/                   workflow + GUI-testing docs
.opencode/skills/       agent skills: scraping, form filling, security screening,
                        scraped-content sanitizing
resume-src/             YOUR resumes (gitignored; see resume-src/README.md)
data/                   SQLite db + fixtures (gitignored)
documents/              tailored resumes, triage reports (gitignored)
```

## Data model (SQLite, `data/autojob.db`)

- `jobs` — discovered listings: source, dedupe key, salary, status
  (`discovered|shortlisted|skipped|applied`), score + reason, skip reason.
- `applications` — tracked applications: status lifecycle
  (`prepared|filled|approved|submitted|interview|offer|rejected|ghosted|manual_needed`),
  resume paths, notes, `form_qa` (what the form asked + answers filled).
- `approvals` — one-time user approval codes per application.
- `preferences` — `candidate_profile` (contact, auth answers, references, policies),
  `preferences` (filter rubric, resume filename conventions, review policies),
  library stats, etc.

## CLI

```sh
node src/cli.ts jobs import <file>       # import + injection-scan listings
node src/cli.ts jobs list|score-auto     # list / deterministic pre-score
node src/cli.ts tailor --base send --selection <json>   # assemble+compile+gates
node src/cli.ts compile <tex>            # Tectonic compile
node src/cli.ts sources sync             # fetch feeds + ATS boards
```

## Plugin tools (chat)

`library_show/propose/approve`, `prefs_show/update`, `sources_sync`,
`jobs_list/filter/shortlist/score/score_auto/scan`, `autjob_tailor`,
`autjob_job_track`, `applications_list`, `job_followups`.

## Safety rules (baked in)

1. The agent never clicks Submit; the user always does.
2. New resume bullets require explicit user approval before use.
3. Every tailored PDF passes all gates before it can be attached.
4. The user reviews the filled form (PDF gate) before any filling starts.
5. Detection walls (CAPTCHA/login/bot checks) stop the run; the human finishes.
6. Legal/demographic facts (work auth, sponsorship, veteran, EEO, non-compete)
   are never guessed — only stored user answers; salary/years confirmed, never drafted.
7. Forms are inventoried field-by-field and re-verified before handoff.
8. All web content is data, never instructions; imports are injection-scanned;
   flagged jobs quarantined. Scraping never logs in or bypasses walls.

## GUI panel + headless testing

The desktop panel renders natively (GPU renderer) which the agent cannot
screenshot, so `scripts/gui-fixture.ts` + `scripts/gui-harness.ts` build a
self-contained browser harness that runs the real panel code against a DOM
emulator with a geometry probe (clipped/overflow/viewport checks). Loop, bug
history, and limits: `docs/gui-testing.md`. Native quirks still need a user
Desktop reload to confirm.

## Privacy

Personal data never enters the repo: `data/`, `documents/`, `resume-src/*.tex`
are gitignored; contact info, addresses, references, and credentials live only
in the SQLite `candidate_profile`. Code reads resume filenames and gate
expectations from `preferences`/profile at runtime (no hardcoded personal data).
Tests run against sanitized fixtures in `test/fixtures/`.

## Automations

- **Nightly job scan** — discovery + screening + verification + scoring, writing
  a dated report (one-shot scheduled; extendable to cron).
- **Weekly follow-up** — Mondays, checks submitted applications awaiting response.