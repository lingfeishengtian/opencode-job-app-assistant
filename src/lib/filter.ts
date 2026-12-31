import type { DatabaseSync } from "node:sqlite";

/**
 * Deterministic job filtering against the user's stored preferences.
 * Pure decision function (jobMatches) + DB application (applyJobFilter).
 */

export interface FilterPrefs {
  /** Allow remote jobs at all (default true). */
  remote?: boolean;
  /** Allowed non-remote cities, e.g. ["Dallas, TX", "Austin, TX"]. Empty/undefined = no city restriction. */
  locations?: string[];
  /** Minimum salary; jobs at or below this are rejected. */
  minSalary?: number;
  /** true = salary must be strictly greater than minSalary. */
  salaryStrictlyGreater?: boolean;
  /** Title substrings (word-boundary, case-insensitive) that disqualify, e.g. senior/staff/principal. */
  skipTitlePatterns?: string[];
  /** If set, at least one pattern must appear in the title (OR), e.g. engineering roles only. */
  titleRequirePatterns?: string[];
}

export interface JobRow {
  title: string;
  location: string | null;
  remote: number | boolean | null;
  salary_min: number | null;
  salary_max: number | null;
  description?: string | null;
}

/** Descriptions tying the role to Europe/UK work requirements (timezones, offices, German ads). */
const EUROPE_WORK_RE =
  /\b(european time ?zones?|europe-based|based in europe|remote in europe|emea|\bcet\b|\bcest\b|gmt\+|m\/w\/d|london|warsaw|dublin|amsterdam|paris|berlin|zurich|germany|united kingdom|uk-based)\b/i;
/** Explicit US-based/US-only language that overrides the Europe signals. */
const US_EXPLICIT_RE =
  /\b(us only|u\.s\. only|united states only|us candidates|must be (based|located) in the (us|u\.s\.|united states)|based in the (us|u\.s\.|united states)|work (from|in) the (us|u\.s\.|united states))\b/i;
/** "Headquarters: Remote - India" / "Remote - Europe" / "Based - Canada" style lines tying the role to a non-US work base. */
const NON_US_BASE_RE =
  /\b(headquarters|remote|based|located)\s*[:\-–]\s*(remote\s*[-–]?\s*)?(india|indian|bangladesh|pakistan|philippines|sri lanka|nepal|indonesia|vietnam|thailand|mexico|brazil|colombia|argentina|canada|europe|european|emea|uk|united kingdom|germany|france|spain|poland|netherlands|ireland|portugal|romania|ukraine|asia|africa)\b/i;
/** Non-US city/country names that may appear in titles or location fields (per-city postings). */
const NON_US_PLACE_RE = new RegExp(
  "\\b(" +
    [
      "london", "manchester", "birmingham", "leeds", "glasgow", "edinburgh", "dublin", "amsterdam", "rotterdam",
      "utrecht", "the hague", "paris", "lyon", "berlin", "munich", "hamburg", "frankfurt", "stuttgart", "zurich",
      "geneva", "basel", "madrid", "barcelona", "valencia", "seville", "milan", "rome", "lisbon", "porto",
      "warsaw", "krakow", "prague", "vienna", "budapest", "bucharest", "sofia", "athens", "stockholm", "oslo",
      "copenhagen", "helsinki", "moscow", "istanbul", "dubai", "tel aviv", "toronto", "vancouver", "montreal",
      "mexico city", "bogota", "sao paulo", "rio de janeiro", "bangalore", "bengaluru", "hyderabad", "chennai",
      "mumbai", "delhi", "pune", "gurgaon", "shanghai", "beijing", "shenzhen", "seoul", "tokyo", "osaka",
      "singapore", "jakarta", "bangkok", "manila", "sydney", "melbourne", "auckland",
      "united kingdom", "uk", "germany", "france", "spain", "italy", "netherlands", "portugal", "poland",
      "czechia", "austria", "hungary", "romania", "bulgaria", "greece", "sweden", "norway", "denmark",
      "finland", "russia", "ukraine", "turkey", "india", "china", "japan", "korea", "indonesia", "thailand",
      "philippines", "vietnam", "australia", "new zealand", "canada", "mexico", "brazil", "colombia",
      "argentina", "chile", "peru", "south africa", "nigeria", "egypt",
    ].join("|") +
  ")\\b",
  "i",
);
/** US markers that veto the non-US place check when a listing mixes regions (e.g. "Canada; United States"). */
const US_MARKER_RE = /\b(usa|u\.s\.a?\.?|us|united states|america|americas|north america|tx|texas)\b/i;
/** US state abbreviations, case-sensitive (uppercase only) so "Remote in Phoenix, AZ" is accepted. */
const US_STATE_ABBR_RE =
  /\b(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;

/** Remote jobs: named locations must be generic/US; empty location = remote-board default (accept). */
const REMOTE_OK_RE =
  /^(remote( job)?|anywhere( in the world)?|worldwide|global|us|usa|u\.s\.a\.|united states?( of america)?|america|americas|north america)$/i;
/** Multi-country lists are accepted when the US is explicitly included (and not excluded). */
const US_INCLUDED_RE = /\b(usa|u\.s\.a?\.?|united states|america)\b/i;
const US_EXCLUDED_RE = /\b(except|excluding|not)\b[^.]{0,25}\b(us|usa|u\.s\.|united states)\b/i;

/** Decide whether a job matches the preferences. Rejection reasons are returned for transparency. */
export function jobMatches(job: JobRow, prefs: FilterPrefs): { match: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const title = job.title ?? "";

  for (const pat of prefs.skipTitlePatterns ?? []) {
    if (new RegExp(`\\b${pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(title)) {
      reasons.push(`title: "${pat}"`);
    }
  }

  if (prefs.titleRequirePatterns?.length) {
    const lower = title.toLowerCase();
    if (!prefs.titleRequirePatterns.some((p) => lower.includes(p.toLowerCase()))) {
      reasons.push("title not in required fields");
    }
  }

  if (prefs.minSalary !== undefined) {
    const lo = job.salary_min;
    const hi = job.salary_max ?? lo;
    const strictly = prefs.salaryStrictlyGreater !== false;
    const certainPass = lo !== null && (strictly ? lo > prefs.minSalary : lo >= prefs.minSalary);
    const possiblePass = hi !== null && (strictly ? hi > prefs.minSalary : hi >= prefs.minSalary);
    const salaryKnown = lo !== null || hi !== null;
    if (salaryKnown && !certainPass && !possiblePass) {
      reasons.push(`salary <= ${prefs.minSalary}`);
    }
    // Both salary fields null => unknown => keep (score later).
  }

  const loc = job.location ?? "";
  const isRemote = Boolean(job.remote) || /\bremote\b|anywhere|worldwide/i.test(loc);
  if (isRemote) {
    if (prefs.remote === false) {
      reasons.push("remote not allowed");
    } else {
      const t = loc.trim();
      const usOk =
        !t ||
        REMOTE_OK_RE.test(t) ||
        (US_INCLUDED_RE.test(t) && !US_EXCLUDED_RE.test(t)) ||
        US_STATE_ABBR_RE.test(t);
      if (!usOk) reasons.push(`remote location not US: ${loc}`);
    }
  } else {
    // Match on the city name (first comma-token) so "Dallas, TX" matches "Dallas, Texas" etc.
    const cities = (prefs.locations ?? []).map((c) => c.split(",")[0].trim().toLowerCase()).filter(Boolean);
    if (cities.length && !cities.some((c) => loc.toLowerCase().includes(c))) {
      reasons.push(`location not allowed: ${loc || "unknown"}`);
    }
  }

  const desc = job.description ?? "";
  if ((EUROPE_WORK_RE.test(desc) || NON_US_BASE_RE.test(desc)) && !US_EXPLICIT_RE.test(desc)) {
    reasons.push("description ties role to non-US base");
  }

  // Per-city postings sometimes say "Remote" in the location field but name a foreign city in the title.
  const placeHay = `${title} ${loc}`;
  if (NON_US_PLACE_RE.test(placeHay) && !US_MARKER_RE.test(placeHay)) {
    reasons.push("title/location names a non-US place");
  }

  return { match: reasons.length === 0, reasons };
}

export interface FilterResult {
  total: number;
  skipped: number;
  kept: number;
  byReason: Record<string, number>;
}

/** Apply the filter to all jobs currently in 'discovered' status. Dry run writes nothing. */
export function applyJobFilter(db: DatabaseSync, prefs: FilterPrefs, dryRun = false): FilterResult {
  const rows = db
    .prepare("SELECT id, title, location, remote, salary_min, salary_max, description FROM jobs WHERE status = 'discovered'")
    .all() as unknown as Array<JobRow & { id: string }>;

  const update = db.prepare("UPDATE jobs SET status = 'skipped', skip_reason = ? WHERE id = ?");
  let skipped = 0;
  const byReason: Record<string, number> = {};

  for (const row of rows) {
    const { match, reasons } = jobMatches(row, prefs);
    if (match) continue;
    skipped++;
    if (!dryRun) update.run(reasons.join("; "), row.id);
    for (const reason of reasons) {
      const key = reason.split(":")[0];
      byReason[key] = (byReason[key] ?? 0) + 1;
    }
  }

  return { total: rows.length, skipped, kept: rows.length - skipped, byReason };
}