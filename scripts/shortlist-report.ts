#!/usr/bin/env node
/**
 * Export the working job list (discovered + shortlisted, scored first by score desc)
 * to documents/shortlist.md and documents/shortlist.json for review and applying.
 *
 * Usage:
 *   node scripts/shortlist-report.ts [--statuses discovered,shortlisted] [--min-score N]
 *                                    [--out documents] [--limit N]
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDb } from "../src/db/db.ts";

const args = process.argv.slice(2);
const val = (flag: string, dflt: string): string => {
  const i = args.indexOf(flag);
  return i !== -1 ? args[i + 1] : dflt;
};
const statuses = val("--statuses", "discovered,shortlisted").split(",").map((s) => s.trim()).filter(Boolean);
const minScore = args.includes("--min-score") ? parseInt(val("--min-score", "0"), 10) : 0;
const outDir = val("--out", "documents");
const limit = parseInt(val("--limit", "0"), 10); // 0 = no limit

const db = openDb();
const placeholders = statuses.map(() => "?").join(",");
// SQLite sorts NULLs last under DESC — scored jobs first, highest first.
const rows = db
  .prepare(
    `SELECT id, source, title, company, location, remote, salary_min, salary_max, currency, url, status, score, score_reason, skip_reason
     FROM jobs WHERE status IN (${placeholders})${minScore > 0 ? " AND score >= ?" : ""}
     ORDER BY score DESC, discovered_at DESC`,
  )
  .all(...(minScore > 0 ? [...statuses, minScore] : statuses)) as Array<Record<string, unknown>>;
const jobs = limit > 0 ? rows.slice(0, limit) : rows;

const money = (r: Record<string, unknown>): string => {
  const lo = r.salary_min as number | null;
  const hi = r.salary_max as number | null;
  if (lo == null && hi == null) return "-";
  const fmt = (n: number | null) => (n == null ? "?" : `$${(n / 1000).toFixed(0)}k`);
  return `${fmt(lo)}-${fmt(hi)}`;
};

const md: string[] = [
  `# AutoJobApper — working job list`,
  `_Generated ${new Date().toISOString()} — statuses: ${statuses.join(", ")}${minScore ? `, min score ${minScore}` : ""}_`,
  "",
  "| Score | Status | Title | Company | Location | Salary | Notes | URL |",
  "|---|---|---|---|---|---|---|---|",
];
for (const r of jobs) {
  const note = String(r.score_reason ?? r.skip_reason ?? "").replace(/\|/g, "/").slice(0, 120);
  md.push(
    `| ${r.score ?? "-"} | ${r.status} | ${r.title} | ${r.company ?? "?"} | ${r.location ?? "n/a"} | ${money(r)} | ${note} | ${r.url} |`,
  );
}

mkdirSync(join(process.cwd(), outDir), { recursive: true });
const mdPath = join(outDir, "shortlist.md");
const jsonPath = join(outDir, "shortlist.json");
writeFileSync(join(process.cwd(), mdPath), md.join("\n") + "\n");
writeFileSync(join(process.cwd(), jsonPath), JSON.stringify(jobs, null, 2));

console.log(`exported ${jobs.length} jobs -> ${mdPath}, ${jsonPath}`);
const scored = jobs.filter((r) => r.score != null).length;
console.log(`scored: ${scored}, unscored: ${jobs.length - scored}`);
for (const r of jobs.slice(0, 15)) {
  console.log(`  ${r.score ?? "-"} | ${r.status} | ${r.title} @ ${r.company ?? "?"} (${r.location ?? "n/a"})`);
}