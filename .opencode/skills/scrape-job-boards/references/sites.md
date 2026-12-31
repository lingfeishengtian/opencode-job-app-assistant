# Site matrix — what works, what walls, what to prefer

| Site | Access | Method | Notes |
|---|---|---|---|
| **Indeed** | search pages: OK login-free; detail pages: often login | browser: open `indeed.com/jobs?q=<query>&l=<location>`, extract result cards (title, company, location, snippet, salary, URL) | Verified in this project. Detail pages may demand login — if the user's session is active and they ask, read details; else use card snippets. Pagination via `&start=0,10,20…` (be polite). |
| **Greenhouse** (hosted boards) | keyless API | `sources sync --source ats` (already wired) | `boards-api.greenhouse.io/v1/boards/<board>/jobs` + `?questions=true`. Prefer over browser. |
| **Lever** (hosted postings) | keyless API | `sources sync --source ats` | `api.lever.co/v0/postings/<account>`. **Slugs are case-sensitive** ("BlackCloak" works, "blackcloak" 404s). |
| **Ashby** (hosted board) | keyless API | `sources sync --source ats` | `GET api.ashbyhq.com/posting-api/job-board/<org>` (POST → 401). |
| **Hacker News "Who is hiring"** | plain text, login-free | webfetch or browser; monthly thread (hn.algolia.com search "Who is hiring") | Posts contain company/role/location/remote/salary in text. Extract manually into the import JSON. No API wall. |
| **Company career pages** (custom) | varies | browser: open `/careers` or `/jobs`, extract listings | Many embed Greenhouse/Lever/Ashby widgets → prefer the hosted board/API instead. Workday tenants are multi-step and JS-heavy — extract listing links only, don't fight the wizard. |
| **Workday tenants** (`*.wd*.myworkdayjobs.com`) | browser only, no public API | open the posting page; **wait ~6–7 s** (SPA renders "page is loaded" placeholder first), then read body | Illumina = Workday (its Greenhouse board 404s) — a 404 on a Greenhouse board means "find their real ATS", not "no jobs". Apply flow: skill `fill-application-form`. |
| **Indeed detail URLs** (`indeed.com/viewjob?jk=…`) | login often required | map back to the employer's ATS posting via web-search of the title+company | Feed `viewjob` URLs are not the official posting — verify against the employer's own board (Verification section in SKILL.md). |
| **Wellfound** (startups) | may require login | try search page; if login wall → hand off | Startup roles; verify before promising. |
| **Dice** | search pages sometimes accessible | browser extract | Tech-focused; watch for bot interstitials → hand off. |
| **LinkedIn Jobs** | login wall + ToS restrictions | **attempt per user directive (2026-12-29)** — on bot wall/login demand, hard stop and ask the user (they fix/log in) | Never bypass; never touch credentials unless explicitly asked. |
| **Glassdoor / ZipRecruiter / Otta / Welcome to the Jungle** | bot detection / login historically | **attempt per user directive (2026-12-29)** — same rules: wall → ask user | Glassdoor is heavily JS + DataDome-protected; expect a challenge on first load. |
| **Keyless feeds** (Remotive, Arbeitnow, RemoteOK, WWR, Himalayas) | keyless APIs | `sources sync` (already wired) | The default layer; browser scraping is for what they miss. |
| **Jobicy** | dead (404) | — | Don't retry. |

## Etiquette

- One page at a time; no parallel hammering; no rapid pagination.
- Respect `robots.txt`-style norms and site terms; if a site shows an anti-bot interstitial, stop and hand off.
- Never authenticate, never solve CAPTCHAs, never use the user's credentials without an explicit request for that site.
- Record the source in the import file (`source: "indeed"`, `"career-page"`, `"hn"`, …) so provenance is traceable.