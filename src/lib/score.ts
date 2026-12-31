import type { DatabaseSync } from "node:sqlite";

/**
 * Deterministic job pre-scoring (1-10) — a triage ranking over the filtered
 * pool. The agent's judgment score (jobs_score / `jobs score`) stays
 * AUTHORITATIVE: auto-scoring only fills jobs without a score unless --force.
 *
 * Rubric (locked with the user, 2026-12-29):
 *  - Rust counts as a preferred stack (boost), alongside TS/React/Node/JS/full-stack.
 *  - Sponsorship is NOT a factor — the user does not require it. Never penalized.
 *  - Security clearance required = hard blocker (cap 2). Internships capped too.
 *  - Description contradicting the "remote" tag (onsite/in-office/"must be based
 *    in X"/hybrid/local candidates) = red flag -> reduce score.
 *  - Plus: years-required bands vs ~2 yrs profile, salary vs the $98,800 floor,
 *    AI emphasis (standing preference), role-type cap for non-core-SWE titles.
 */

export interface ScoreRow {
  title: string;
  company?: string | null;
  location?: string | null;
  remote?: number | boolean | null;
  salary_min?: number | null;
  salary_max?: number | null;
  description?: string | null;
}

export interface ScoreOpts {
  /** Salary floor from prefs.minSalary (default 98800). */
  minSalary?: number;
  /** Allowed non-remote cities, full strings like "Dallas, TX" (prefs.locations). */
  locations?: string[];
  /** Profile experience, used only in reason text (default 2). */
  experienceYears?: number;
}

export interface FitScore {
  score: number;
  reasons: string[];
}

// ---------- regexes ----------

/** Security-clearance requirement = hard blocker. Deliberately narrow: bare
 *  "clearance" alone is NOT enough (avoid false positives); requires a
 *  clearance/secret/polygraph term in a requirement context. */
const CLEARANCE_RE =
  /\b(security\s+clearance|clearance\s+(required|requirement|needed|must)|required\s+clearance|top\s+secret|ts\/sci|secret\s+clearance|active\s+clearance|polygraph|must\s+(hold|have|obtain|maintain|pass|be able to obtain)[^.]{0,40}clearance|eligib(?:le|ility)[^.]{0,30}clearance)\b/i;

/** Titles that are tech-adjacent but not core SWE -> cap 3. Includes "AI Trainer"
 *  data-annotation gigs (DataAnnotation/AfterQuery-style), which pay hourly and
 *  are not engineering roles. */
const NON_SWE_TITLE_RE =
  /\b(dev\s?rel(?:opment)?|developer\s+(advocate|relations)|advocate|support|service\s+desk|help\s?desk|recruit(?:er|ment)?|talent|people\s+(team|ops|operations)|product\s+manager|project\s+manager|scrum|research\s+(engineer|scientist)|quant(?:itative)?\s+(research|trading)|trader|data\s+analyst|business\s+analyst|ai\s+trainer)\b/i;

/** Strong contradictions to a "remote" tag: real office presence required. */
const REMOTE_STRONG_RE =
  /\b(onsite|on-site|on\s+site|in-office|in\s+office|office-based|office\s+based|RTO|return[-\s]to[-\s]office|local\s+candidates?|commut(e|ing|er)|no\s+remote|not\s+remote|cannot\s+be\s+remote|remote\s+(is\s+)?not\s+(available|allowed|offered|an\s+option)|\d+\s+days?\s+(a|per|in\s+the)\s+(week|office))\b/i;

/** "must be based/located in <specific place>" — vetoes generic US-wide remote. */
const MUST_BE_BASED_RE = /\bmust\s+be\s+(based|located|residing|living|working)\s+(in|at|from)\s+(?!the\s+(us|u\.s\.|usa|united\s+states|america|north\s+america)\b)/i;

const HYBRID_RE = /\bhybrid\b/i;

/** Core stack (the user: TS/React/Node/JS/full-stack). Rust is separate + preferred. */
const CORE_STACK_RES: RegExp[] = [
  /\btypescript\b/i,
  /\breact(?:\.?js)?\b/i,
  /\bnode(?:\.?js)?\b/i,
  /\bjavascript\b/i,
  /\bfull[\s-]?stack\b/i,
];
const RUST_RE = /\brust\b/i;

/** AI emphasis (standing preference). Domain keywords only — imperative hijacks
 *  are handled by the injection scanner, never here. */
const AI_RE = /\b(ai|a\.i\.|llms?|machine\s+learning|ml|agentic|genai|generative\s+(ai|models?)|foundation\s+models?|claude|gpt|copilot|langchain|openai|bedrock)\b/i;

const JUNIOR_TITLE_RE = /\b(new\s+grad|entry[\s-]?level|junior|associate)\b/i;
const SENIOR_TITLE_RE = /\b(senior|staff|principal|lead|architect)\b/i;

// ---------- helpers ----------

function countCoreStack(text: string): number {
  return CORE_STACK_RES.filter((re) => re.test(text)).length;
}

function dfwMatch(location: string, locations: string[]): boolean {
  const hay = location.toLowerCase();
  return locations.some((c) => hay.includes(c.split(",")[0].trim().toLowerCase()));
}

/** Word forms so spelled-out requirements ("three or more years", "four or
 *  more years") are caught — digit-only matching missed Verizon's real bar. */
const WORD_NUMS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

/**
 * Parse the minimum years of experience a posting demands, from the
 * description. Context-checked (require/need/experience/... nearby) so benefit
 * text ("1 year of service", "PTO after 2 years") does not match. Ranges
 * ("3-5 years") contribute their LOWER bound; the upper bound is masked so it
 * is not double-counted. Returns null when nothing credible is found.
 */
export function parseYearsRequired(desc: string): number | null {
  const text = desc ?? "";
  const ctxRe = /\b(require|request|ask|need|must|experienc|qualificat|preferr|plus|background|minimum|least|exp\.)/i;
  const nearContext = (idx: number, len: number): boolean => {
    const s = Math.max(0, idx - 80);
    const e = Math.min(text.length, idx + len + 80);
    return ctxRe.test(text.slice(s, e));
  };
  const nums: number[] = [];
  const spanned: Array<[number, number]> = [];
  const rangeRe = /\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(?:years?|yrs?)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = rangeRe.exec(text))) {
    if (nearContext(m.index, m[0].length)) nums.push(Number(m[1]));
    spanned.push([m.index, m.index + m[0].length]);
  }
  const singleRe = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(?:\+|or\s+more)?\s*(?:years?|yrs?)\b/gi;
  while ((m = singleRe.exec(text))) {
    const match = m;
    if (spanned.some(([a, b]) => match.index >= a && match.index < b)) continue;
    if (!nearContext(match.index, match[0].length)) continue;
    const raw = match[1].toLowerCase();
    nums.push(/^\d/.test(raw) ? Number(raw) : WORD_NUMS[raw] ?? 0);
  }
  if (!nums.length) return null;
  return Math.max(...nums);
}

// ---------- scoring ----------

export function scoreJobFit(row: ScoreRow, opts: ScoreOpts = {}): FitScore {
  const minSalary = opts.minSalary ?? 98800;
  const expYrs = opts.experienceYears ?? 2;
  const title = row.title ?? "";
  const desc = row.description ?? "";
  const loc = row.location ?? "";
  const hay = `${title}\n${desc}`;
  const isRemote = Boolean(row.remote) || /\bremote\b/i.test(loc);
  const reasons: string[] = [];
  let s = 4; // base
  let cap = 10;

  // --- Hard blockers / caps (applied AFTER all adjustments) ---
  if (CLEARANCE_RE.test(hay)) {
    cap = Math.min(cap, 2);
    reasons.push("BLOCKER: security clearance required");
  }
  if (/\bintern(ship)?\b/i.test(title)) {
    cap = Math.min(cap, 2);
    reasons.push("BLOCKER: internship");
  }
  if (NON_SWE_TITLE_RE.test(title)) {
    cap = Math.min(cap, 3);
    reasons.push("not a core SWE role (capped)");
  }

  // --- Level band (title) ---
  if (SENIOR_TITLE_RE.test(title)) {
    s -= 2;
    reasons.push("senior-level title (filter usually skips these)");
  } else if (/\b(?:III|IV|V)\b/.test(title) && /\b(engineer|developer|software|sde|swe)\b/i.test(title)) {
    s -= 1;
    reasons.push("level III+ (implies 3-5+ yrs)");
  }
  if (JUNIOR_TITLE_RE.test(title)) {
    s += 1;
    reasons.push("early-career band fits ~2 yrs profile");
  }

  // --- Years required (description, context-checked) ---
  const yrs = parseYearsRequired(desc);
  if (yrs !== null) {
    if (yrs >= 5) {
      s -= 2;
      reasons.push(`requires ${yrs}+ yrs (profile ~${expYrs})`);
    } else if (yrs >= 3) {
      s -= 1;
      reasons.push(`requires ${yrs}+ yrs`);
    } else if (!JUNIOR_TITLE_RE.test(title)) {
      s += 1;
      reasons.push(`${yrs}+ yrs band fits profile`);
    }
  }

  // --- Stack fit (Rust counts as preferred) ---
  const core = countCoreStack(hay);
  const hasRust = RUST_RE.test(hay);
  if (hasRust) {
    s += 1;
    reasons.push("Rust in stack (preferred)");
  }
  if (core >= 2) {
    s += 1;
    reasons.push("core stack match (TS/React/Node/JS/full-stack)");
  }
  if (core === 0 && !hasRust) {
    s -= 1;
    reasons.push("no core stack signals");
  }

  // --- AI emphasis (standing preference) ---
  if (AI_RE.test(hay)) {
    s += 1;
    reasons.push("AI/ML emphasis");
  }

  // --- Salary vs floor ---
  const lo = row.salary_min ?? null;
  const hi = row.salary_max ?? lo;
  if (lo !== null) {
    if (lo > minSalary) {
      s += 1;
      reasons.push(`salary above $${minSalary.toLocaleString("en-US")} floor ($${lo.toLocaleString("en-US")}${hi !== null && hi !== lo ? `-$${hi.toLocaleString("en-US")}` : ""})`);
    } else if (hi !== null && hi > minSalary) {
      s -= 1;
      reasons.push(`salary range straddles floor ($${lo.toLocaleString("en-US")}-$${hi.toLocaleString("en-US")})`);
    } else {
      s -= 2;
      reasons.push(`salary at/below floor ($${lo.toLocaleString("en-US")})`);
    }
  }

  // --- Remote-contradiction red flag (description vs "remote" tag) ---
  if (isRemote) {
    if (REMOTE_STRONG_RE.test(desc)) {
      s -= 2;
      reasons.push("RED FLAG: description contradicts 'remote' (onsite/in-office requirement)");
    } else if (MUST_BE_BASED_RE.test(desc)) {
      s -= 2;
      reasons.push("RED FLAG: description requires a specific work base");
    } else if (HYBRID_RE.test(desc)) {
      s -= 1;
      reasons.push("RED FLAG: description says hybrid despite 'remote' tag");
    }
  } else {
    if (!loc.trim()) {
      s -= 1;
      reasons.push("location unknown");
    } else if ((opts.locations ?? []).length && !dfwMatch(loc, opts.locations!)) {
      s -= 1;
      reasons.push(`location outside allowed cities: ${loc}`);
    }
  }

  s = Math.max(1, Math.min(10, Math.min(s, cap)));
  return { score: s, reasons };
}

// ---------- DB application ----------

export interface AutoScoreRunOpts {
  /** Rescore jobs that already have a score (agent scores overwritten!). */
  force?: boolean;
  /** Restrict to specific job ids. */
  ids?: string[];
}

export interface AutoScoreResult {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  score: number;
  reasons: string[];
}

/**
 * Deterministically score discovered/shortlisted jobs. By default only fills
 * jobs with score IS NULL (agent scores are authoritative); `force` rescores.
 */
export function applyAutoScores(db: DatabaseSync, opts: ScoreOpts = {}, run: AutoScoreRunOpts = {}): AutoScoreResult[] {
  const where: string[] = ["status IN ('discovered','shortlisted')"];
  const params: string[] = [];
  if (run.ids?.length) {
    where.push(`id IN (${run.ids.map(() => "?").join(",")})`);
    params.push(...run.ids);
  } else if (!run.force) {
    where.push("score IS NULL");
  }
  const rows = db
    .prepare(`SELECT id, title, company, location, remote, salary_min, salary_max, description FROM jobs WHERE ${where.join(" AND ")}`)
    .all(...params) as unknown as Array<ScoreRow & { id: string }>;
  const update = db.prepare("UPDATE jobs SET score = ?, score_reason = ? WHERE id = ?");
  const out: AutoScoreResult[] = [];
  for (const r of rows) {
    const fit = scoreJobFit(r, opts);
    update.run(fit.score, fit.reasons.join("; "), r.id);
    out.push({ id: r.id, title: r.title, company: r.company ?? null, location: r.location ?? null, score: fit.score, reasons: fit.reasons });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}