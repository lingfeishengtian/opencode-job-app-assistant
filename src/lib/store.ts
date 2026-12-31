import type { DatabaseSync } from "node:sqlite";
import type { ParsedItem } from "./latex.ts";
import { normalizeText } from "./util.ts";
import type { NormalizedJob } from "./sources/remote.ts";
import { dedupeKey } from "./sources/remote.ts";
import { randomUUID } from "node:crypto";
import { scanJobFields, sanitizeDescription } from "./sanitize.ts";

// ---------- Library ----------

/** Import parsed items (source-derived => approved). Re-importing replaces by id. */
export function importLibrary(db: DatabaseSync, items: ParsedItem[]): number {
  const stmt = db.prepare(`
    INSERT INTO library_items (id, kind, variant, source_file, title, subtitle, dates, location, content, data, approved)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      subtitle = excluded.subtitle,
      dates = excluded.dates,
      location = excluded.location,
      content = excluded.content,
      data = excluded.data
  `);
  for (const item of items) {
    stmt.run(
      item.id,
      item.kind,
      item.variant,
      item.sourceFile,
      item.title,
      item.subtitle,
      item.dates,
      item.location,
      item.content,
      item.data ? JSON.stringify(item.data) : null,
    );
  }
  return items.length;
}

export interface LibraryFilter {
  variant?: string;
  kind?: string;
  approved?: boolean;
  limit?: number;
}

export function listLibrary(db: DatabaseSync, filter: LibraryFilter = {}): Array<Record<string, unknown>> {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filter.variant) {
    where.push("variant = ?");
    params.push(filter.variant);
  }
  if (filter.kind) {
    where.push("kind = ?");
    params.push(filter.kind);
  }
  if (filter.approved !== undefined) {
    where.push("approved = ?");
    params.push(filter.approved ? 1 : 0);
  }
  const limit = filter.limit ?? 500;
  const rows = db
    .prepare(`SELECT * FROM library_items ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY variant, kind, rowid LIMIT ?`)
    .all(...params, limit);
  return rows as Array<Record<string, unknown>>;
}

export function setApproved(db: DatabaseSync, id: string, approved: boolean): boolean {
  const res = db.prepare("UPDATE library_items SET approved = ? WHERE id = ?").run(approved ? 1 : 0, id);
  return res.changes > 0;
}

/** Add an agent-proposed item (approved=0 — the user must approve it). */
export function proposeItem(db: DatabaseSync, item: Omit<ParsedItem, "id"> & { id?: string }): string {
  const id = item.id ?? `${item.variant}:${item.kind[0]}:prop:${normalizeText(item.content ?? item.title ?? "").slice(0, 32)}:${Date.now().toString(36)}`;
  db.prepare(`
    INSERT INTO library_items (id, kind, variant, source_file, title, subtitle, dates, location, content, data, approved)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `).run(
    id,
    item.kind,
    item.variant,
    item.sourceFile,
    item.title ?? null,
    item.subtitle ?? null,
    item.dates ?? null,
    item.location ?? null,
    item.content ?? null,
    item.data ? JSON.stringify(item.data) : null,
  );
  return id;
}

/** Normalized contents of all approved bullets — the truth-guard set. */
export function approvedBulletSet(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare("SELECT content FROM library_items WHERE kind = 'bullet' AND approved = 1 AND content IS NOT NULL")
    .all() as Array<{ content: string }>;
  return new Set(rows.map((r) => normalizeText(r.content)));
}

export function libraryStats(db: DatabaseSync): Record<string, number> {
  const rows = db
    .prepare("SELECT kind, variant, approved, COUNT(*) as n FROM library_items GROUP BY kind, variant, approved")
    .all() as Array<{ kind: string; variant: string; approved: number; n: number }>;
  const stats: Record<string, number> = {};
  for (const r of rows) stats[`${r.variant}/${r.kind}/approved=${r.approved}`] = r.n;
  return stats;
}

// ---------- Preferences ----------

export function getPreference(db: DatabaseSync, key: string): unknown {
  const row = db.prepare("SELECT value FROM preferences WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? JSON.parse(row.value) : null;
}

export function setPreference(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare(`
    INSERT INTO preferences (key, value, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(key, JSON.stringify(value));
}

export function allPreferences(db: DatabaseSync): Record<string, unknown> {
  const rows = db.prepare("SELECT key, value FROM preferences").all() as Array<{ key: string; value: string }>;
  const out: Record<string, unknown> = {};
  for (const r of rows) out[r.key] = JSON.parse(r.value);
  return out;
}

// ---------- Jobs ----------

export function insertJobs(db: DatabaseSync, jobs: NormalizedJob[]): { inserted: number; refreshed: number; flagged: number } {
  const upd = db.prepare(`
    UPDATE jobs SET description = ?, location = ?, salary_min = ?, salary_max = ?, currency = ?, posted_at = ?
    WHERE dedupe_key = ?
  `);
  const ins = db.prepare(`
    INSERT INTO jobs (id, source, external_id, dedupe_key, title, company, location, remote, salary_min, salary_max, currency, url, description, posted_at, status, skip_reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedupe_key) DO NOTHING
  `);
  const downgrade = db.prepare(`
    UPDATE jobs SET status = 'skipped', skip_reason = ?
    WHERE dedupe_key = ? AND status IN ('discovered','shortlisted')
  `);
  let inserted = 0;
  let refreshed = 0;
  let flagged = 0;
  for (const j of jobs) {
    const key = dedupeKey(j);
    // Prompt-injection defense: sanitize invisible characters, then scan the
    // untrusted text. Suspicious jobs are stored as 'skipped' and never scored.
    const desc = sanitizeDescription(j.description);
    const scan = scanJobFields(j.title, desc, j.location);
    const u = upd.run(desc, j.location, j.salaryMin, j.salaryMax, j.currency, j.postedAt, key);
    if (u.changes === 0) {
      ins.run(
        randomUUID(),
        j.source,
        j.externalId,
        key,
        j.title,
        j.company,
        j.location,
        j.remote ? 1 : 0,
        j.salaryMin,
        j.salaryMax,
        j.currency,
        j.url,
        desc,
        j.postedAt,
        scan.suspicious ? "skipped" : "discovered",
        scan.reason,
      );
      if (scan.suspicious) flagged++;
      inserted++;
    } else {
      if (scan.suspicious) {
        downgrade.run(scan.reason, key);
        flagged++;
      }
      refreshed++;
    }
  }
  return { inserted, refreshed, flagged };
}

export interface JobFilter {
  status?: string;
  limit?: number;
  search?: string;
}

export function listJobs(db: DatabaseSync, filter: JobFilter = {}): Array<Record<string, unknown>> {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filter.status) {
    where.push("status = ?");
    params.push(filter.status);
  }
  if (filter.search) {
    where.push("(title LIKE ? OR company LIKE ?)");
    params.push(`%${filter.search}%`, `%${filter.search}%`);
  }
  const limit = filter.limit ?? 25;
  const rows = db
    .prepare(`SELECT id, source, title, company, location, remote, salary_min, salary_max, currency, url, posted_at, discovered_at, status, score, score_reason FROM jobs ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY discovered_at DESC, rowid DESC LIMIT ?`)
    .all(...params, limit);
  return rows as Array<Record<string, unknown>>;
}

export function setJobStatus(db: DatabaseSync, id: string, status: string): boolean {
  const res = db.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(status, id);
  return res.changes > 0;
}

export function scoreJob(db: DatabaseSync, id: string, score: number, reason: string): boolean {
  const res = db.prepare("UPDATE jobs SET score = ?, score_reason = ? WHERE id = ?").run(score, reason, id);
  return res.changes > 0;
}

export function jobStats(db: DatabaseSync): Record<string, number> {
  const rows = db.prepare("SELECT status, COUNT(*) as n FROM jobs GROUP BY status").all() as Array<{ status: string; n: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) out[r.status] = r.n;
  return out;
}

// ---------- Applications (tracking) ----------

export type ApplicationStatus =
  | "prepared"
  | "filled"
  | "approved"
  | "submitted"
  | "interview"
  | "offer"
  | "rejected"
  | "ghosted"
  | "manual_needed";

/** Create (or return the existing) application record for a job. Idempotent per job. */
export function createApplication(
  db: DatabaseSync,
  jobId: string,
  baseVariant: string,
  texPath?: string | null,
  pdfPath?: string | null,
): { id: string; created: boolean } | null {
  const job = db.prepare("SELECT id FROM jobs WHERE id = ?").get(jobId);
  if (!job) return null;
  const existing = db.prepare("SELECT id FROM applications WHERE job_id = ?").get(jobId) as { id: string } | undefined;
  if (existing) return { id: existing.id, created: false };
  const id = randomUUID();
  db.prepare(`
    INSERT INTO applications (id, job_id, base_variant, tex_path, pdf_path, status)
    VALUES (?, ?, ?, ?, ?, 'prepared')
  `).run(id, jobId, baseVariant, texPath ?? null, pdfPath ?? null);
  return { id, created: true };
}

export interface ApplicationPatch {
  status?: ApplicationStatus;
  notes?: string;
  texPath?: string | null;
  pdfPath?: string | null;
  submittedAt?: string | null;
  /** JSON string: array of {q, a} — the form's questions/fields and answers filled. */
  formQa?: string | null;
}

export function updateApplication(db: DatabaseSync, id: string, patch: ApplicationPatch): boolean {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];
  if (patch.status !== undefined) {
    sets.push("status = ?");
    params.push(patch.status);
  }
  if (patch.notes !== undefined) {
    sets.push("notes = ?");
    params.push(patch.notes);
  }
  if (patch.texPath !== undefined) {
    sets.push("tex_path = ?");
    params.push(patch.texPath);
  }
  if (patch.pdfPath !== undefined) {
    sets.push("pdf_path = ?");
    params.push(patch.pdfPath);
  }
  if (patch.submittedAt !== undefined) {
    sets.push("submitted_at = ?");
    params.push(patch.submittedAt);
  }
  if (patch.formQa !== undefined) {
    sets.push("form_qa = ?");
    params.push(patch.formQa);
  }
  if (!sets.length) return false;
  params.push(id);
  const res = db.prepare(`UPDATE applications SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  return res.changes > 0;
}

export function listApplications(db: DatabaseSync, filter: { status?: string; limit?: number } = {}): Array<Record<string, unknown>> {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filter.status) {
    where.push("a.status = ?");
    params.push(filter.status);
  }
  const limit = filter.limit ?? 25;
  const rows = db
    .prepare(`
      SELECT a.id, a.job_id, a.status, a.base_variant, a.tex_path, a.pdf_path, a.submitted_at, a.notes, a.created_at,
             j.title, j.company, j.url, j.location, j.score
      FROM applications a JOIN jobs j ON j.id = a.job_id
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY a.created_at DESC LIMIT ?
    `)
    .all(...params, limit);
  return rows as Array<Record<string, unknown>>;
}

/** Applications submitted more than `days` ago that still await a response. */
export function dueFollowups(db: DatabaseSync, days = 7): Array<Record<string, unknown>> {
  const rows = db
    .prepare(`
      SELECT a.id, a.job_id, a.submitted_at, a.notes,
             j.title, j.company, j.url
      FROM applications a JOIN jobs j ON j.id = a.job_id
      WHERE a.status = 'submitted'
        AND a.submitted_at IS NOT NULL
        AND a.submitted_at <= datetime('now', ?)
      ORDER BY a.submitted_at ASC
    `)
    .all(`-${days} days`);
  return rows as Array<Record<string, unknown>>;
}