import { stripHtml } from "../util.ts";
import { parseSalary, type NormalizedJob } from "./remote.ts";
import { matchesSearch } from "./keyless.ts";

/**
 * ATS job boards with public, keyless JSON APIs:
 * - Greenhouse: boards-api.greenhouse.io/v1/boards/{board}/jobs
 * - Lever:      api.lever.co/v0/postings/{board}?mode=json
 * - Ashby:      api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true
 * One request per board returns the whole listing (descriptions included).
 */

const HEADERS = { "User-Agent": "AutoJobApper/0.1 (job search)", Accept: "application/json" };

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: signal ?? AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

/** Board slug -> display company name (first letter capitalized). */
export function boardToCompany(board: string): string {
  return board.charAt(0).toUpperCase() + board.slice(1);
}

/** Parse "$150K - $280K" / "£92K - £126K" style summaries (K/M suffixes). */
export function parseKSalary(raw: string | null | undefined): { min: number | null; max: number | null; currency: string | null } {
  if (!raw) return { min: null, max: null, currency: null };
  const currency = /\$/.test(raw) ? "USD" : /£/.test(raw) ? "GBP" : /€/.test(raw) ? "EUR" : null;
  const nums = [...raw.matchAll(/([\d,.]+)\s*([KkMm])?/g)]
    .map((m) => {
      const n = parseFloat(m[1].replace(/,/g, ""));
      if (Number.isNaN(n)) return NaN;
      const suffix = m[2]?.toLowerCase();
      return suffix === "k" ? n * 1_000 : suffix === "m" ? n * 1_000_000 : n;
    })
    .filter((n) => !Number.isNaN(n) && n >= 1_000); // reject stray small numbers
  if (nums.length === 0) return { min: null, max: null, currency };
  if (nums.length === 1) return { min: nums[0], max: nums[0], currency };
  return { min: Math.min(nums[0], nums[1]), max: Math.max(nums[0], nums[1]), currency };
}

const REMISH_RE = /\b(remote|anywhere|distributed|worldwide)\b/i;

/** Sort by postedAt descending (nulls last) so the limit keeps the freshest jobs. */
function byNewest(jobs: NormalizedJob[]): NormalizedJob[] {
  return [...jobs].sort((a, b) => {
    if (!a.postedAt && !b.postedAt) return 0;
    if (!a.postedAt) return 1;
    if (!b.postedAt) return -1;
    return b.postedAt.localeCompare(a.postedAt);
  });
}

// ---------- Greenhouse ----------

export function mapGreenhouseJob(board: string, raw: Record<string, unknown>): NormalizedJob | null {
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const url = typeof raw.absolute_url === "string" ? raw.absolute_url : "";
  if (!title || !url) return null;
  const loc = raw.location && typeof raw.location === "object" ? String((raw.location as Record<string, unknown>).name ?? "") : "";
  return {
    source: "greenhouse",
    externalId: String(raw.id ?? url),
    title,
    company: boardToCompany(board),
    location: loc || null,
    remote: REMISH_RE.test(loc),
    url,
    description: stripHtml(String(raw.content ?? "")),
    postedAt: typeof raw.updated_at === "string" ? raw.updated_at : null,
    salaryMin: null,
    salaryMax: null,
    currency: null,
  };
}

export async function fetchGreenhouse(board: string, search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const data = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true`, signal)) as {
    jobs?: Array<Record<string, unknown>>;
  };
  return byNewest(
    (data.jobs ?? [])
      .map((j) => mapGreenhouseJob(board, j))
      .filter((j): j is NormalizedJob => !!j)
      .filter((j) => matchesSearch(j, search)),
  ).slice(0, limit);
}

// ---------- Lever ----------

export function mapLeverPosting(board: string, raw: Record<string, unknown>): NormalizedJob | null {
  const title = typeof raw.text === "string" ? raw.text.trim() : "";
  const hostedUrl = typeof raw.hostedUrl === "string" ? raw.hostedUrl : "";
  const applyUrl = typeof raw.applyUrl === "string" ? raw.applyUrl : "";
  if (!title || (!hostedUrl && !applyUrl)) return null;
  const cats = raw.categories && typeof raw.categories === "object" ? (raw.categories as Record<string, unknown>) : {};
  const loc = typeof cats.location === "string" ? cats.location : Array.isArray(cats.allLocations) ? (cats.allLocations as string[]).join(", ") : "";
  const workplace = typeof raw.workplaceType === "string" ? raw.workplaceType : "";
  const createdAt = typeof raw.createdAt === "number" ? new Date(raw.createdAt).toISOString() : null;
  return {
    source: "lever",
    externalId: String(raw.id ?? hostedUrl ?? applyUrl),
    title,
    company: boardToCompany(board),
    location: loc || null,
    remote: workplace === "remote" || REMISH_RE.test(loc),
    url: hostedUrl || applyUrl,
    description: stripHtml(String(raw.descriptionPlain ?? "")),
    postedAt: createdAt,
    salaryMin: null,
    salaryMax: null,
    currency: null,
  };
}

export async function fetchLever(board: string, search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const data = (await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(board)}?mode=json`, signal)) as unknown;
  const postings = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  return byNewest(
    postings
      .map((p) => mapLeverPosting(board, p))
      .filter((j): j is NormalizedJob => !!j)
      .filter((j) => matchesSearch(j, search)),
  ).slice(0, limit);
}

// ---------- Ashby ----------

export function mapAshbyJob(board: string, raw: Record<string, unknown>): NormalizedJob | null {
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const jobUrl = typeof raw.jobUrl === "string" ? raw.jobUrl : "";
  const applyUrl = typeof raw.applyUrl === "string" ? raw.applyUrl : "";
  if (!title || (!jobUrl && !applyUrl)) return null;
  const loc = typeof raw.location === "string" ? raw.location.trim() : "";
  const workplace = typeof raw.workplaceType === "string" ? raw.workplaceType : "";
  const comp =
    raw.compensation && typeof raw.compensation === "object"
      ? String((raw.compensation as Record<string, unknown>).scrapeableCompensationSalarySummary ?? "")
      : "";
  const salary = parseKSalary(comp || null);
  return {
    source: "ashby",
    externalId: String(raw.id ?? jobUrl ?? applyUrl),
    title,
    company: boardToCompany(board),
    location: loc || null,
    remote: workplace === "Remote" || raw.isRemote === true || REMISH_RE.test(loc),
    url: jobUrl || applyUrl,
    description:
      stripHtml(String(raw.descriptionPlain ?? "")) || stripHtml(String(raw.descriptionHtml ?? "")),
    postedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : null,
    salaryMin: salary.min,
    salaryMax: salary.max,
    currency: salary.currency,
  };
}

export async function fetchAshby(board: string, search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const data = (await getJson(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`,
    signal,
  )) as { jobs?: Array<Record<string, unknown>> };
  return byNewest(
    (data.jobs ?? [])
      .map((j) => mapAshbyJob(board, j))
      .filter((j): j is NormalizedJob => !!j)
      .filter((j) => matchesSearch(j, search)),
  ).slice(0, limit);
}

// ---------- Orchestration ----------

export interface AtsBoards {
  greenhouse?: string[];
  lever?: string[];
  ashby?: string[];
}

/** Default watchlist: boards verified live (HTTP 200) on 2026-12-28. */
export const DEFAULT_ATS_BOARDS: AtsBoards = {
  greenhouse: [
    "stripe", "gitlab", "cloudflare", "airtable", "ramp", "mercury", "brex",
    "anthropic", "databricks", "figma", "speechify", "heygen", "datadog", "dropbox",
  ],
  lever: ["curai", "aledade", "teamsnap", "BlackCloak", "bluesight", "agile-defense", "kinter"],
  ashby: ["supabase", "resend", "runpod", "tenex", "tremendous", "spruceid", "openai", "notion", "ramp", "linear"],
};

export type AtsPlatform = keyof AtsBoards;

/** Fetch + store jobs for every configured ATS board. Returns per-board status lines. */
export async function syncAtsBoards(
  insert: (jobs: NormalizedJob[]) => { inserted: number; refreshed: number },
  boards: AtsBoards,
  search: string,
  limitPerBoard = 50,
): Promise<string[]> {
  const out: string[] = [];
  const fetchers: Record<AtsPlatform, (board: string, search: string, limit: number) => Promise<NormalizedJob[]>> = {
    greenhouse: fetchGreenhouse,
    lever: fetchLever,
    ashby: fetchAshby,
  };
  for (const platform of Object.keys(fetchers) as AtsPlatform[]) {
    for (const board of boards[platform] ?? []) {
      try {
        const jobs = await fetchers[platform](board, search, limitPerBoard);
        const { inserted, refreshed } = insert(jobs);
        out.push(`${platform}/${board}: ${jobs.length} fetched, ${inserted} new, ${refreshed} refreshed`);
      } catch (err) {
        out.push(`${platform}/${board}: FAILED - ${(err as Error).message}`);
      }
    }
  }
  return out;
}

export { parseSalary };