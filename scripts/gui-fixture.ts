/**
 * GUI test fixture generator: extracts the real DB state into data/gui-fixture.json
 * for the standalone panel harness (test/gui/harness.html). Secrets are redacted;
 * job descriptions are truncated to keep the file lean.
 *
 * Run: node scripts/gui-fixture.ts
 */
import { openDb } from "../src/db/db.ts";
import { existsSync, writeFileSync, statSync } from "node:fs";
import { jobStats, libraryStats, listJobs, listApplications, dueFollowups, allPreferences } from "../src/lib/store.ts";

const SECRET = /password|secret|token|apikey|api_key|authorization/i;

function redact(v: unknown, key = ""): unknown {
  if (key && SECRET.test(key)) return "(redacted)";
  if (Array.isArray(v)) return v.map((x) => redact(x));
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) o[k] = redact(val, k);
    return o;
  }
  return v;
}

const db = openDb("data/autojob.db");

// --- panel payload (mirrors server.ts RPC "panel") ---
const panel = {
  stats: jobStats(db),
  library: libraryStats(db),
  jobs: listJobs(db, { limit: 5000 }),
  applications: listApplications(db, { limit: 100 }),
  followups: dueFollowups(db),
  prefs: redact(allPreferences(db)),
  updated: new Date().toISOString(),
};

// --- job details (mirrors RPC "job_detail"), descriptions truncated ---
const jobRows = db.prepare("SELECT * FROM jobs").all() as Array<Record<string, unknown>>;
const jobDetails: Record<string, Record<string, unknown>> = {};
for (const row of jobRows) {
  const j = { ...row };
  if (j.description) j.description = String(j.description).slice(0, 1500);
  jobDetails[String(j.id)] = j;
}

// --- application details (mirrors RPC "app_detail") ---
const appRows = db.prepare("SELECT id FROM applications").all() as Array<{ id: string }>;
const appDetails: Record<string, Record<string, unknown>> = {};
for (const { id } of appRows) {
  const row = db
    .prepare(
      `SELECT a.id, a.job_id, a.base_variant, a.tex_path, a.pdf_path, a.status, a.submitted_at, a.notes, a.form_qa, a.created_at,
              j.title, j.company, j.location, j.url, j.source, j.remote, j.salary_min, j.salary_max, j.currency,
              j.description, j.posted_at, j.status AS job_status, j.score, j.score_reason, j.skip_reason
       FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!row) continue;
  const approval = db.prepare("SELECT code, used FROM approvals WHERE application_id = ?").get(id) as
    | { code: string; used: number }
    | undefined;
  const desc = row.description ? String(row.description).slice(0, 2500) : null;
  appDetails[id] = {
    detail: {
      app: {
        id: row.id,
        job_id: row.job_id,
        base_variant: row.base_variant,
        status: row.status,
        submitted_at: row.submitted_at,
        notes: row.notes,
        form_qa: row.form_qa,
        created_at: row.created_at,
        tex_path: row.tex_path,
        pdf_path: row.pdf_path,
      },
      job: {
        id: row.job_id,
        title: row.title,
        company: row.company,
        location: row.location,
        url: row.url,
        source: row.source,
        remote: row.remote,
        salary_min: row.salary_min,
        salary_max: row.salary_max,
        currency: row.currency,
        description: desc,
        posted_at: row.posted_at,
        status: row.job_status,
        score: row.score,
        score_reason: row.score_reason,
        skip_reason: row.skip_reason,
      },
      approval: approval ? { code: approval.code, used: Boolean(approval.used) } : null,
      resume: {
        texPath: row.tex_path ?? null,
        pdfPath: row.pdf_path ?? null,
        texExists: row.tex_path ? existsSync(String(row.tex_path)) : false,
        pdfExists: row.pdf_path ? existsSync(String(row.pdf_path)) : false,
      },
    },
  };
}

const fixture = { panel, jobDetails, appDetails, generatedAt: new Date().toISOString() };
writeFileSync("data/gui-fixture.json", JSON.stringify(fixture));
console.log(
  `fixture: ${panel.jobs.length} jobs, ${panel.applications.length} applications, ${panel.followups.length} followups, ` +
    `${Object.keys(appDetails).length} app details, ${(statSync("data/gui-fixture.json").size / 1024).toFixed(0)} KiB`,
);