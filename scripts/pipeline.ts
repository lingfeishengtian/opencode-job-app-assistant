#!/usr/bin/env node
/**
 * One-shot triage pipeline: injection scan -> preference filter -> deterministic auto-score.
 *
 * Usage:
 *   node scripts/pipeline.ts [--skip-scan] [--skip-flagged] [--skip-filter] [--skip-score]
 *                            [--top N] [--out documents/triage-<date>.md]
 *
 * - Injection scan: flags stored jobs with prompt-injection patterns (report only
 *   unless --skip-flagged, which marks hits status=skipped).
 * - Filter: applies stored preferences to 'discovered' jobs (marks rejects skipped).
 * - Auto-score: deterministic 1-10 pre-score of jobs without an agent score.
 *
 * Agent judgment scores (jobs_score / `jobs score`) are never overwritten here.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDb, defaultDbPath } from "../src/db/db.ts";
import { getPreference, jobStats } from "../src/lib/store.ts";
import { scanJobs } from "../src/lib/sanitize.ts";
import { applyJobFilter } from "../src/lib/filter.ts";
import { applyAutoScores, type ScoreOpts } from "../src/lib/score.ts";

const args = process.argv.slice(2);
const has = (flag: string): boolean => args.includes(flag);
const val = (flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i !== -1 ? args[i + 1] : undefined;
};

const db = openDb();
console.log(`db: ${defaultDbPath()}`);
const md: string[] = [`# Triage report — ${new Date().toISOString()}`, ""];

// 1) Injection scan
let scanLine = "skipped";
if (!has("--skip-scan")) {
  const skip = has("--skip-flagged");
  const hits = scanJobs(db, { skip });
  scanLine = `${hits.length} flagged${skip ? " (marked skipped)" : " (report only)"}`;
  console.log(`\n[1/3] injection scan: ${scanLine}`);
  md.push(`## Injection scan`, "", scanLine, "");
  for (const h of hits) {
    const line = `- ${h.id} | ${h.title} @ ${h.company ?? "?"} | ${h.patterns.join(", ")}${h.markedSkipped ? " [marked skipped]" : ""}`;
    console.log(`  ${line}`);
    md.push(line);
  }
  if (hits.length) md.push("");
} else {
  console.log("\n[1/3] injection scan: skipped");
}

// 2) Preference filter
let filterLine = "skipped";
if (!has("--skip-filter")) {
  const prefs = ((getPreference(db, "preferences") ?? {}) as Record<string, unknown>);
  const r = applyJobFilter(db, prefs as never, false);
  filterLine = `scanned ${r.total} discovered: ${r.skipped} skipped, ${r.kept} kept`;
  console.log(`\n[2/3] filter: ${filterLine}`);
  if (Object.keys(r.byReason).length) console.log(`  reasons: ${JSON.stringify(r.byReason)}`);
  md.push(`## Preference filter`, "", filterLine, "");
  if (Object.keys(r.byReason).length) md.push(`Reasons: ${JSON.stringify(r.byReason)}`, "");
} else {
  console.log("\n[2/3] filter: skipped");
}

// 3) Deterministic auto-score (fills unscored only)
let scoredCount = 0;
const topLines: string[] = [];
if (!has("--skip-score")) {
  const prefs = ((getPreference(db, "preferences") ?? {}) as Record<string, unknown>);
  const opts: ScoreOpts = {
    minSalary: prefs.minSalary as number | undefined,
    locations: prefs.locations as string[] | undefined,
    experienceYears: prefs.experienceYears as number | undefined,
  };
  const results = applyAutoScores(db, opts, {});
  scoredCount = results.length;
  const top = parseInt(val("--top") ?? "10", 10);
  for (const r of results.slice(0, top)) {
    topLines.push(`| ${r.score} | ${r.title} @ ${r.company ?? "?"} | ${r.location ?? "n/a"} | ${r.reasons.join("; ").replace(/\|/g, "/")} |`);
  }
  console.log(`\n[3/3] auto-score: scored ${scoredCount} previously unscored job(s)`);
  for (const l of topLines) console.log(`  | ${l}`);
  md.push(`## Auto-score (top ${Math.min(top, results.length)} of ${scoredCount} newly scored)`, "", "| Score | Job | Location | Reasons |", "|---|---|---|---|", ...topLines, "");
} else {
  console.log("\n[3/3] auto-score: skipped");
}

console.log(`\nstats: ${JSON.stringify(jobStats(db))}`);
md.push(`## Stats`, "", "```json", JSON.stringify(jobStats(db), null, 2), "```", "");

const out = val("--out");
if (out) {
  const path = join(process.cwd(), out);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, md.join("\n"));
  console.log(`report written: ${path}`);
}