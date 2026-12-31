import { createHash } from "node:crypto";
import { normalizeText, stripHtml } from "../util.ts";
import { fetchRemoteOK, fetchWWR, fetchHimalayas } from "./keyless.ts";

/**
 * Keyless remote-job feeds (no API keys required).
 * Remotive + Arbeitnow, normalized to one shape and deduped.
 */

export interface NormalizedJob {
  source: string;
  externalId: string;
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  url: string;
  description: string;
  postedAt: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string | null;
}

export function dedupeKey(j: { company: string | null; title: string; location: string | null }): string {
  const raw = `${normalizeText(j.company ?? "").toLowerCase()}|${normalizeText(j.title).toLowerCase()}|${normalizeText(j.location ?? "").toLowerCase()}`;
  return createHash("sha1").update(raw).digest("hex");
}

/** Parse salary strings like "$50,000 - $70,000 yearly" or "$25-$35 hourly". */
export function parseSalary(raw: string | null | undefined): { min: number | null; max: number | null; currency: string | null } {
  if (!raw) return { min: null, max: null, currency: null };
  const currency = /\$/.test(raw) ? "USD" : /£/.test(raw) ? "GBP" : /€/.test(raw) ? "EUR" : null;
  // Hourly rates are annualized at 2080 h (full-time) so the salary floor compares apples to apples.
  const hourly = /per\s*hour|hourly|\/\s*hr\b|\ban?\s*hour\b/i.test(raw);
  const nums = [...raw.matchAll(/([\d,]+(?:\.\d+)?)\s*([kK])?/g)]
    .map((m) => {
      let n = parseFloat(m[1].replace(/,/g, ""));
      if (Number.isNaN(n)) return null;
      if (m[2]) n *= 1000; // "$140K" notation
      if (hourly) n *= 2080;
      return Math.round(n);
    })
    .filter((n): n is number => n !== null);
  if (nums.length === 0) return { min: null, max: null, currency };
  if (nums.length === 1) return { min: nums[0], max: nums[0], currency };
  return { min: Math.min(nums[0], nums[1]), max: Math.max(nums[0], nums[1]), currency };
}

const HEADERS = { "User-Agent": "AutoJobApper/0.1 (job search)", Accept: "application/json" };

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: signal ?? AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

export async function fetchRemotive(search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const url = `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(search)}&limit=${limit}`;
  const data = (await getJson(url, signal)) as { jobs?: Array<Record<string, unknown>> };
  const jobs = data.jobs ?? [];
  return jobs.map((j) => {
    const salary = parseSalary(typeof j.salary === "string" ? j.salary : null);
    return {
      source: "remotive",
      externalId: String(j.id ?? ""),
      title: String(j.title ?? "").trim(),
      company: String(j.company_name ?? "").trim(),
      location: j.candidate_required_location ? String(j.candidate_required_location) : null,
      remote: true,
      url: String(j.url ?? ""),
      description: stripHtml(String(j.description ?? "")),
      postedAt: j.publication_date ? String(j.publication_date) : null,
      salaryMin: salary.min,
      salaryMax: salary.max,
      currency: salary.currency,
    };
  }).filter((j) => j.title && j.url);
}

export async function fetchArbeitnow(search: string, page = 1, signal?: AbortSignal): Promise<NormalizedJob[]> {
  const url = `https://www.arbeitnow.com/api/job-board-api?search=${encodeURIComponent(search)}&page=${page}`;
  const data = (await getJson(url, signal)) as { data?: Array<Record<string, unknown>> };
  const jobs = data.data ?? [];
  return jobs.map((j) => {
    const salary = parseSalary(null);
    return {
      source: "arbeitnow",
      externalId: String(j.slug ?? ""),
      title: String(j.title ?? "").trim(),
      company: String(j.company_name ?? "").trim(),
      location: j.location ? String(j.location) : null,
      remote: Boolean(j.remote),
      url: String(j.url ?? ""),
      description: stripHtml(String(j.description ?? "")),
      postedAt: j.created_at ? String(j.created_at) : null,
      salaryMin: salary.min,
      salaryMax: salary.max,
      currency: salary.currency,
    };
  }).filter((j) => j.title && j.url);
}

export type SourceName = "remotive" | "arbeitnow" | "remoteok" | "weworkremotely" | "himalayas";

export async function fetchSource(name: SourceName, search: string, limit = 25, signal?: AbortSignal): Promise<NormalizedJob[]> {
  switch (name) {
    case "remotive":
      return fetchRemotive(search, limit, signal);
    case "arbeitnow":
      return fetchArbeitnow(search, 1, signal);
    case "remoteok":
      return fetchRemoteOK(search, limit, signal);
    case "weworkremotely":
      return fetchWWR(search, limit, signal);
    case "himalayas":
      return fetchHimalayas(search, limit, signal);
    default:
      throw new Error(`unknown source: ${name}`);
  }
}

export { normalizeText };