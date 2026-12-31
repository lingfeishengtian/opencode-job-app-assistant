import { stripHtml } from "../util.ts";
import type { NormalizedJob } from "./remote.ts";

/**
 * Keyless job sources: RemoteOK, WeWork Remotely (RSS), Himalayas.
 * No API keys required. Feeds without server-side search are filtered client-side.
 */

const HEADERS = { "User-Agent": "AutoJobApper/0.1 (job search)", Accept: "application/json" };

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: signal ?? AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

async function getText(url: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { headers: HEADERS, signal: signal ?? AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
}

/** Client-side search: every whitespace-separated term must appear in title+description (AND semantics). */
export function matchesSearch(job: { title: string; description?: string | null }, search: string): boolean {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = `${job.title} ${job.description ?? ""}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

// ---------- RemoteOK ----------

export function mapRemoteOKJob(raw: Record<string, unknown>): NormalizedJob | null {
  const position = typeof raw.position === "string" ? raw.position.trim() : "";
  const url = typeof raw.url === "string" ? raw.url : "";
  if (!position || !url) return null; // first array element is a legal notice, not a job
  const hasSalary = typeof raw.salary_min === "number" || typeof raw.salary_max === "number";
  return {
    source: "remoteok",
    externalId: String(raw.id ?? raw.slug ?? url),
    title: position,
    company: typeof raw.company === "string" ? raw.company.trim() : "",
    location: typeof raw.location === "string" && raw.location.trim() ? raw.location.trim() : null,
    remote: true,
    url,
    description: stripHtml(String(raw.description ?? "")),
    postedAt: typeof raw.date === "string" ? raw.date : null,
    salaryMin: typeof raw.salary_min === "number" ? raw.salary_min : null,
    salaryMax: typeof raw.salary_max === "number" ? raw.salary_max : null,
    currency: hasSalary ? "USD" : null,
  };
}

export async function fetchRemoteOK(search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const data = (await getJson("https://remoteok.com/api", signal)) as unknown[];
  const jobs = data
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map(mapRemoteOKJob)
    .filter((j): j is NormalizedJob => !!j)
    .filter((j) => matchesSearch(j, search));
  return jobs.slice(0, limit);
}

// ---------- We Work Remotely (RSS) ----------

export interface WWRItem {
  title: string;
  region: string;
  description: string;
  link: string;
  pubDate: string;
}

/** Parse RSS <item> blocks. Titles are "Company: Job Title". */
export function parseWWRItems(xml: string): WWRItem[] {
  const items: WWRItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1];
    const get = (tag: string): string => {
      const mm = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
      return mm ? mm[1].trim() : "";
    };
    items.push({
      title: get("title"),
      region: get("region"),
      description: get("description"),
      link: get("link"),
      pubDate: get("pubDate"),
    });
  }
  return items;
}

export function mapWWRItem(item: WWRItem): NormalizedJob | null {
  if (!item.title || !item.link) return null;
  // "Storetasker: Senior Shopify Developer" -> company "Storetasker", title the rest
  const colon = item.title.indexOf(":");
  const company = colon > 0 ? item.title.slice(0, colon).trim() : "";
  const title = colon > 0 ? item.title.slice(colon + 1).trim() : item.title;
  return {
    source: "weworkremotely",
    externalId: item.link,
    title,
    company,
    location: item.region || null,
    remote: true,
    url: item.link,
    description: stripHtml(item.description),
    postedAt: item.pubDate || null,
    salaryMin: null,
    salaryMax: null,
    currency: null,
  };
}

export async function fetchWWR(search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const xml = await getText("https://weworkremotely.com/categories/remote-programming-jobs.rss", signal);
  const jobs = parseWWRItems(xml)
    .map(mapWWRItem)
    .filter((j): j is NormalizedJob => !!j)
    .filter((j) => matchesSearch(j, search));
  return jobs.slice(0, limit);
}

// ---------- Himalayas ----------

export function mapHimalayasJob(raw: Record<string, unknown>): NormalizedJob | null {
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return null;
  const restrictions = Array.isArray(raw.locationRestrictions) ? (raw.locationRestrictions as string[]) : [];
  const timezones = Array.isArray(raw.timezoneRestrictions) ? (raw.timezoneRestrictions as string[]) : [];
  const usEligible = restrictions.some((r) => /^(united states|us|usa|america)$/i.test(r));
  const location = usEligible
    ? "United States"
    : restrictions.length
      ? restrictions.slice(0, 3).join(", ") + (restrictions.length > 3 ? ` +${restrictions.length - 3} more` : "")
      : timezones.length
        ? timezones.slice(0, 2).join(", ")
        : null;
  const seniority = Array.isArray(raw.seniority) ? (raw.seniority as string[]).join(", ") : "";
  const url =
    (typeof raw.applicationLink === "string" && raw.applicationLink) ||
    (typeof raw.guid === "string" && raw.guid) ||
    "";
  if (!url) return null;
  return {
    source: "himalayas",
    externalId: typeof raw.guid === "string" ? raw.guid : url,
    title,
    company: typeof raw.companyName === "string" ? raw.companyName.trim() : "",
    location,
    remote: true,
    url,
    description: stripHtml(String(raw.description ?? "")) + (seniority ? ` [Seniority: ${seniority}]` : ""),
    postedAt: typeof raw.pubDate === "string" ? raw.pubDate : null,
    salaryMin: typeof raw.minSalary === "number" ? raw.minSalary : null,
    salaryMax: typeof raw.maxSalary === "number" ? raw.maxSalary : null,
    currency: typeof raw.currency === "string" ? raw.currency : null,
  };
}

export async function fetchHimalayas(search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const fetchLimit = Math.min(limit * 5, 100);
  const data = (await getJson(`https://himalayas.app/jobs/api?limit=${fetchLimit}`, signal)) as { jobs?: unknown[] };
  const jobs = (data.jobs ?? [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map(mapHimalayasJob)
    .filter((j): j is NormalizedJob => !!j)
    .filter((j) => matchesSearch(j, search));
  return jobs.slice(0, limit);
}