import { Plugin } from "@opencode/plugin";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { openDb } from "../../src/db/db.ts";
import { parseResume, mergeApprovedItems } from "../../src/lib/latex.ts";
import { renderTex, type TailorSelection } from "../../src/lib/assemble.ts";
import { compileTex } from "../../src/lib/compile.ts";
import { runGates, gateSummary } from "../../src/lib/gates.ts";
import { hash8, normalizeText, resumeFileBase, resumeSourceFile } from "../../src/lib/util.ts";
import {
  importLibrary,
  listLibrary,
  proposeItem,
  setApproved,
  approvedBulletSet,
  libraryStats,
  allPreferences,
  setPreference,
  getPreference,
  insertJobs,
  listJobs,
  setJobStatus,
  scoreJob,
  jobStats,
  createApplication,
  updateApplication,
  listApplications,
  dueFollowups,
  type ApplicationStatus,
} from "../../src/lib/store.ts";
import { fetchSource, type SourceName } from "../../src/lib/sources/remote.ts";
import { syncAtsBoards, DEFAULT_ATS_BOARDS, type AtsBoards } from "../../src/lib/sources/ats.ts";
import { applyJobFilter, type FilterPrefs } from "../../src/lib/filter.ts";
import { applyAutoScores, type ScoreOpts } from "../../src/lib/score.ts";
import { scanJobs } from "../../src/lib/sanitize.ts";
import { Autjob } from "./rpc.ts";

/**
 * AutoJobApper server plugin: tools for the agent + RPC for the Desktop panel.
 *
 * The agent (qwen4) is the brain: it selects library items, scores jobs, and
 * fills application forms. This plugin provides deterministic operations over
 * the SQLite engine: content library, preferences, job sources, tracking, and
 * the assemble -> compile -> gates resume pipeline.
 *
 * IMPORTANT: never self-approve library proposals or submit applications —
 * both are user decisions made explicitly in chat.
 */
export default Plugin.define({
  id: "autjob",
  async setup(ctx) {
    // Prefer an explicit projectDir option (set when registered globally with an
    // absolute path); fall back to the loaded location's directory.
    const opts = (ctx.options ?? {}) as { projectDir?: string };
    const projectDir = opts.projectDir ?? ctx.location.directory;
    const dbPath = join(projectDir, "data", "autojob.db");
    const db = openDb(dbPath);
    const documentsDir = join(projectDir, "documents");
    const resumeSrc = join(projectDir, "resume-src");

    // Auto-import the content library from resume-src/*.tex if empty.
    const stats = libraryStats(db);
    if (Object.keys(stats).length === 0 && existsSync(resumeSrc)) {
      for (const file of readdirSync(resumeSrc).filter((f) => f.endsWith(".tex"))) {
        const variant = /general/i.test(file) ? "general" : "send";
        const parsed = parseResume(readFileSync(join(resumeSrc, file), "utf8"), variant, file);
        importLibrary(db, parsed.items);
      }
    }

    function libraryItemsById(base: "send" | "general") {
      const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
      const file = resumeSourceFile(prefs, base);
      const parsed = parseResume(readFileSync(join(resumeSrc, file), "utf8"), base, file);
      // Approved DB-only bullets (proposed-and-approved content) become selectable.
      const dbBullets = listLibrary(db, { variant: base, approved: true })
        .filter((r) => r.kind === "bullet")
        .map((r) => ({ id: String(r.id), kind: "bullet" as const, variant: base, content: (r.content as string | null) ?? null }));
      parsed.items = mergeApprovedItems(parsed.items, dbBullets, file);
      return { parsed, byId: new Map(parsed.items.map((i) => [i.id, i])) };
    }

    /** Gate expectations come from the stored profile — personal contact data is never hardcoded. */
  function gateContact(db: ReturnType<typeof openDb>) {
    const prof = (getPreference(db, "candidate_profile") ?? {}) as Record<string, unknown>;
    return {
      requireEmail: prof.email ? String(prof.email) : undefined,
      requirePhone: prof.phone ? String(prof.phone) : undefined,
      requireName: prof.name ? String(prof.name) : undefined,
    };
  }

  async function tailorAndGate(selection: TailorSelection): Promise<string> {
      const { parsed, byId } = libraryItemsById(selection.base);
      const tex = renderTex(parsed, byId, selection);
      const dirName = `tailor-${hash8(normalizeText(JSON.stringify(selection)))}`;
      const dir = join(documentsDir, dirName);
      mkdirSync(dir, { recursive: true });
      const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
      const texPath = join(dir, `${resumeFileBase(prefs)}.tex`);
      writeFileSync(texPath, tex);
      const compiled = await compileTex(texPath);
      if (!compiled.ok) {
        return `Compile FAILED (exit ${compiled.exitCode}):\n${compiled.output.slice(-1500)}\ntex: ${texPath}`;
      }
      const results = await runGates({
        texPath,
        pdfPath: compiled.pdfPath,
        logPath: compiled.logPath,
        opts: {
          approvedBullets: approvedBulletSet(db),
          ...gateContact(db),
          basePreamble: parsed.preamble,
        },
      });
      const summary = gateSummary(results);
      const lines = results.map((r) => `[${r.pass ? "PASS" : r.severity === "error" ? "FAIL" : "WARN"}] ${r.gate}: ${r.detail}`);
      return [
        `tex: ${texPath}`,
        `pdf: ${compiled.pdfPath}`,
        ...lines,
        summary.pass
          ? "READY FOR REVIEW — show the PDF to the user before any application. Then track it with autjob_job_track."
          : "GATES FAILED — fix before use.",
      ].join("\n");
    }

    // RPC for the Desktop GUI panel
    await ctx.rpc.register(Autjob, {
      panel: async () => {
        return {
          stats: jobStats(db),
          library: libraryStats(db),
          jobs: listJobs(db, { limit: 5000 }),
          applications: listApplications(db, { limit: 100 }),
          followups: dueFollowups(db),
          prefs: allPreferences(db),
          updated: new Date().toISOString(),
        };
      },
      sync_sources: async (input) => {
        const i = input as { search?: string; limit?: number; includeAts?: boolean };
        const out: string[] = [];
        for (const s of ["remotive", "arbeitnow", "remoteok", "weworkremotely", "himalayas"] as SourceName[]) {
          try {
            const jobs = await fetchSource(s, i.search ?? "software engineer", i.limit ?? 25);
            const { inserted, refreshed } = insertJobs(db, jobs);
            out.push(`${s}: ${jobs.length} fetched, ${inserted} new, ${refreshed} refreshed`);
          } catch (err) {
            out.push(`${s}: FAILED - ${(err as Error).message}`);
          }
        }
        if (i.includeAts !== false) {
          const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
          const boards = (prefs.atsBoards as AtsBoards | undefined) ?? DEFAULT_ATS_BOARDS;
          const atsLines = await syncAtsBoards((jobs) => insertJobs(db, jobs), boards, i.search ?? "software engineer", Math.max(i.limit ?? 25, 50));
          out.push(...atsLines);
        }
        return { result: out.join("\n") };
      },
      job_detail: async (input) => {
        const { jobId } = input as { jobId: string };
        const row = db
          .prepare(
            `SELECT id, source, title, company, location, remote, salary_min, salary_max, currency, url, description, posted_at, status, score, score_reason, skip_reason
             FROM jobs WHERE id = ?`,
          )
          .get(jobId);
        return { job: (row ?? {}) as Record<string, unknown> };
      },
      job_action: async (input) => {
        const { jobId, action } = input as { jobId: string; action: string };
        const status = action === "shortlist" ? "shortlisted" : action === "skip" ? "skipped" : "discovered";
        const ok = setJobStatus(db, jobId, status);
        return { result: ok ? `${jobId} -> ${status}` : `Not found: ${jobId}` };
      },
      app_detail: async (input) => {
        const { appId } = input as { appId: string };
        const row = db
          .prepare(
            `SELECT a.id, a.job_id, a.base_variant, a.tex_path, a.pdf_path, a.status, a.submitted_at, a.notes, a.form_qa, a.created_at,
                    j.title, j.company, j.location, j.url, j.source, j.remote, j.salary_min, j.salary_max, j.currency,
                    j.description, j.posted_at, j.status AS job_status, j.score, j.score_reason, j.skip_reason
             FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = ?`,
          )
          .get(appId) as Record<string, unknown> | undefined;
        if (!row) return { detail: {} as Record<string, unknown> };
        const approval = db.prepare("SELECT code, used FROM approvals WHERE application_id = ?").get(appId) as
          | { code: string; used: number }
          | undefined;
        const abs = (p: unknown): string | null => {
          if (!p) return null;
          const s = String(p);
          return s.startsWith("/") ? s : join(projectDir, s);
        };
        const texPath = abs(row.tex_path);
        const pdfPath = abs(row.pdf_path);
        return {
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
              description: row.description,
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
              texExists: texPath ? existsSync(texPath) : false,
              pdfExists: pdfPath ? existsSync(pdfPath) : false,
            },
          } as Record<string, unknown>,
        };
      },
      profile_update: async (input) => {
        const { profile } = input as { profile: Record<string, unknown> };
        if (!profile || typeof profile !== "object") return { result: "Invalid profile payload" };
        const current = (getPreference(db, "candidate_profile") as Record<string, unknown> | null) ?? {};
        const merged = { ...current, ...profile, updatedAt: new Date().toISOString().slice(0, 10) };
        setPreference(db, "candidate_profile", merged);
        return { result: "candidate_profile updated" };
      },
    });

    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "autjob",
        description:
          "AutoJobApper: job search, content-library resume tailoring (deterministic LaTeX + gates), application tracking. The agent selects from the approved content library; it never free-writes resume prose.",
      });

      editor.add({
        name: "library_show",
        description:
          "List approved/proposed content-library items (bullets, projects, experience entries, skills, summary) extracted from the user's LaTeX resumes. Returns ids used by autjob_tailor selections.",
        input: {
          type: "object",
          properties: {
            variant: { type: "string", enum: ["send", "general"], description: "Filter by resume variant" },
            kind: { type: "string", enum: ["summary", "experience", "project", "education", "skill", "bullet", "contact"] },
            approved: { type: "boolean", description: "Filter by approval state" },
            limit: { type: "integer" },
          },
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { variant?: string; kind?: string; approved?: boolean; limit?: number };
          const rows = listLibrary(db, i);
          const lines = rows.map((r) => {
            const data = r.data ? JSON.parse(r.data as string) : null;
            const bullets = data?.bulletIds ? ` bullets=[${(data.bulletIds as string[]).join(", ")}]` : "";
            const content = r.content ? ` | ${String(r.content).slice(0, 90)}` : "";
            return `${r.approved ? "[approved]" : "[PROPOSED-NEEDS-USER-APPROVAL]"} ${r.id} | ${r.kind} | ${r.title ?? ""}${r.dates ? ` | ${r.dates}` : ""}${content}${bullets}`;
          });
          return { content: lines.join("\n") + `\n\n${rows.length} items\nstats: ${JSON.stringify(libraryStats(db))}` };
        },
      });

      editor.add({
        name: "library_propose",
        description:
          "Propose a NEW library item (e.g. a new bullet drafted from the user's profile). It is stored UNAPPROVED — tell the user it needs their approval; never self-approve.",
        input: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["bullet", "skill", "summary"] },
            variant: { type: "string", enum: ["send", "general"] },
            content: { type: "string", description: "The LaTeX-safe text of the item" },
          },
          required: ["kind", "variant", "content"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { kind: "bullet" | "skill" | "summary"; variant: string; content: string };
          const id = proposeItem(db, {
            kind: i.kind,
            variant: i.variant,
            sourceFile: "agent-proposed",
            title: null,
            subtitle: null,
            dates: null,
            location: null,
            content: i.content,
            data: null,
          });
          return { content: `Proposed item ${id} (UNAPPROVED). Ask the user to approve it before using it in a tailored resume.` };
        },
      });

      editor.add({
        name: "library_approve",
        description:
          "Approve or revoke a proposed library item. ONLY use this when the user has explicitly approved the item in chat (e.g. 'yes, approve that bullet'). Never self-approve agent proposals.",
        input: {
          type: "object",
          properties: {
            id: { type: "string" },
            approved: { type: "boolean" },
          },
          required: ["id", "approved"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { id: string; approved: boolean };
          const ok = setApproved(db, i.id, i.approved);
          return { content: ok ? `${i.approved ? "Approved" : "Revoked"} ${i.id}` : `Not found: ${i.id}` };
        },
      });

      editor.add({
        name: "prefs_show",
        description: "Show the user's stored job-search preferences (titles, locations, remote, salary, blacklist, company watchlist).",
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async () => ({ content: JSON.stringify(allPreferences(db), null, 2) || "{}" }),
      });

      editor.add({
        name: "prefs_update",
        description:
          "Merge fields into stored preferences. Use when the user states preferences in natural language (e.g. 'remote only, minimum 120k, exclude agencies').",
        input: {
          type: "object",
          properties: {
            patch: { type: "object", description: "Fields to merge, e.g. {remoteOnly: true, minSalary: 120000, blacklist: [...], watchCompanies: [...]}" },
          },
          required: ["patch"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { patch: Record<string, unknown> };
          const current = (getPreference(db, "preferences") as Record<string, unknown> | null) ?? {};
          const merged = { ...current, ...i.patch };
          setPreference(db, "preferences", merged);
          return { content: `Preferences updated: ${JSON.stringify(merged)}` };
        },
      });

      editor.add({
        name: "sources_sync",
        description:
          "Fetch job listings from keyless feeds (remotive, arbeitnow, remoteok, weworkremotely, himalayas) and ATS boards (greenhouse, lever, ashby) and store them (deduped). Use before scoring/shortlisting.",
        input: {
          type: "object",
          properties: {
            source: {
              type: "string",
              enum: ["remotive", "arbeitnow", "remoteok", "weworkremotely", "himalayas", "ats", "all"],
              description: "'ats' syncs configured ATS boards; 'all' syncs feeds + ATS.",
            },
            search: { type: "string", description: "Search terms, e.g. 'typescript frontend'" },
            limit: { type: "integer" },
          },
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const i = input as { source?: string; search?: string; limit?: number };
          const remoteSources: SourceName[] = ["remotive", "arbeitnow", "remoteok", "weworkremotely", "himalayas"];
          const wantRemote = i.source === "all" || !i.source || remoteSources.includes(i.source as SourceName);
          const wantAts = i.source === "all" || i.source === "ats";
          const out: string[] = [];
          if (wantRemote) {
            const sources = i.source === "all" || !i.source ? remoteSources : [i.source as SourceName];
            for (const s of sources) {
              try {
                const jobs = await fetchSource(s, i.search ?? "software engineer", i.limit ?? 25, context.signal);
                const { inserted, refreshed } = insertJobs(db, jobs);
                out.push(`${s}: ${jobs.length} fetched, ${inserted} new, ${refreshed} existing (refreshed)`);
              } catch (err) {
                out.push(`${s}: FAILED - ${(err as Error).message}`);
              }
            }
          }
          if (wantAts) {
            const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
            const boards = (prefs.atsBoards as AtsBoards | undefined) ?? DEFAULT_ATS_BOARDS;
            const atsLines = await syncAtsBoards((jobs) => insertJobs(db, jobs), boards, i.search ?? "software engineer", Math.max(i.limit ?? 25, 50));
            out.push(...atsLines);
          }
          return { content: out.join("\n") };
        },
      });

      editor.add({
        name: "jobs_list",
        description: "List stored jobs (id, title, company, location, status, score). Use ids with jobs_shortlist / jobs_score / autjob_job_track.",
        input: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["discovered", "shortlisted", "skipped", "applied"] },
            search: { type: "string" },
            limit: { type: "integer" },
          },
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { status?: string; search?: string; limit?: number };
          const rows = listJobs(db, i);
          const lines = rows.map(
            (r) => `${r.id} | ${r.status} | score=${r.score ?? "-"} | ${r.title} @ ${r.company} (${r.location ?? "n/a"}) | ${r.url}`,
          );
          return { content: lines.join("\n") + `\n\n${rows.length} jobs; stats: ${JSON.stringify(jobStats(db))}` };
        },
      });

      editor.add({
        name: "jobs_filter",
        description:
          "Deterministically filter discovered jobs against stored preferences (allowed cities, remote/US, minimum salary, title-level skips). Marks non-matches skipped with reasons; keeps matches for scoring. Use dryRun to preview.",
        input: {
          type: "object",
          properties: { dryRun: { type: "boolean" } },
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { dryRun?: boolean };
          const prefs = (((allPreferences(db) as Record<string, unknown>).preferences ?? {}) as FilterPrefs);
          const result = applyJobFilter(db, prefs, i.dryRun ?? false);
          return {
            content: `${i.dryRun ? "[dry-run] " : ""}scanned ${result.total} discovered jobs: ${result.skipped} skipped, ${result.kept} kept. reasons: ${JSON.stringify(result.byReason)}`,
          };
        },
      });

      editor.add({
        name: "jobs_shortlist",
        description: "Mark a job shortlisted or skipped.",
        input: {
          type: "object",
          properties: {
            id: { type: "string" },
            status: { type: "string", enum: ["shortlisted", "skipped", "discovered"] },
          },
          required: ["id", "status"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { id: string; status: string };
          return { content: setJobStatus(db, i.id, i.status) ? `${i.id} -> ${i.status}` : `Not found: ${i.id}` };
        },
      });

      editor.add({
        name: "jobs_score",
        description:
          "Store your (the agent's) 1-10 fit score for a job against the user's profile, with a short reason. Score by comparing the posting to the content library and preferences.",
        input: {
          type: "object",
          properties: {
            id: { type: "string" },
            score: { type: "integer", minimum: 1, maximum: 10 },
            reason: { type: "string" },
          },
          required: ["id", "score", "reason"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { id: string; score: number; reason: string };
          return { content: scoreJob(db, i.id, i.score, i.reason) ? `Scored ${i.id}: ${i.score}/10` : `Not found: ${i.id}` };
        },
      });

      editor.add({
        name: "jobs_score_auto",
        description:
          "Deterministic 1-10 pre-score of discovered/shortlisted jobs (rubric: Rust counts as preferred stack; sponsorship is NOT a factor; security-clearance/internship = hard blocker cap 2; description contradicting the 'remote' tag = red flag; years/salary/stack/AI bands). Fills only jobs without an agent score unless force=true; agent judgment (jobs_score) stays authoritative.",
        input: {
          type: "object",
          properties: {
            force: { type: "boolean", description: "Rescore jobs that already have a score (overwrites agent scores)." },
            id: { type: "string", description: "Restrict to one job id." },
            top: { type: "integer", description: "Only print the top N results (all are stored)." },
          },
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { force?: boolean; id?: string; top?: number };
          const prefs = ((getPreference(db, "preferences") ?? {}) as Record<string, unknown>);
          const opts: ScoreOpts = {
            minSalary: prefs.minSalary as number | undefined,
            locations: prefs.locations as string[] | undefined,
            experienceYears: prefs.experienceYears as number | undefined,
          };
          const results = applyAutoScores(db, opts, { force: i.force, ids: i.id ? [i.id] : undefined });
          const shown = i.top ? results.slice(0, i.top) : results;
          const lines = shown.map((r) => `${r.score} | ${r.id} | ${r.title} @ ${r.company ?? "?"} (${r.location ?? "n/a"}) | ${r.reasons.join("; ")}`);
          return { content: lines.join("\n") + `\n\nscored ${results.length} jobs${i.force ? " (forced)" : ""}` };
        },
      });

      editor.add({
        name: "jobs_scan",
        description:
          "Prompt-injection scan of stored job titles/descriptions (deterministic patterns: instruction hijacks, role reassignment, command execution, hidden zero-width text, base64 blobs, HTML/JS payloads). Report-only by default; skip=true marks hits as skipped. Import already scans new jobs automatically.",
        input: {
          type: "object",
          properties: { skip: { type: "boolean", description: "Mark flagged jobs status=skipped." } },
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { skip?: boolean };
          const hits = scanJobs(db, { skip: i.skip });
          if (!hits.length) return { content: "no injection patterns found in stored jobs" };
          const lines = hits.map((h) => `${h.id} | ${h.title} @ ${h.company ?? "?"} | patterns: ${h.patterns.join(", ")}${h.markedSkipped ? " [marked skipped]" : ""}`);
          return { content: lines.join("\n") + `\n\n${hits.length} flagged${i.skip ? " (marked skipped)" : " (report only)"}` };
        },
      });

      editor.add({
        name: "autjob_tailor",
        description:
          "Deterministically assemble a tailored resume from approved library items, compile with Tectonic, and run all gates (page count <= 1, no overflow, truth guard, caps, layout, structure, ATS, clichés). Selection format: {base: 'send'|'general', includeSummary: bool, experiences: [{entryId, bulletIds}], projects: [{entryId, bulletIds}], education: [{entryId, bulletIds}], skills: [skillId]}. Entry/bullet ids come from autjob_library_show. NEVER include items the user has not approved.",
        input: {
          type: "object",
          properties: {
            selection: {
              type: "object",
              properties: {
                base: { type: "string", enum: ["send", "general"] },
                includeSummary: { type: "boolean" },
                experiences: { type: "array", items: { type: "object", properties: { entryId: { type: "string" }, bulletIds: { type: "array", items: { type: "string" } } }, required: ["entryId", "bulletIds"] } },
                projects: { type: "array", items: { type: "object", properties: { entryId: { type: "string" }, bulletIds: { type: "array", items: { type: "string" } } }, required: ["entryId", "bulletIds"] } },
                education: { type: "array", items: { type: "object", properties: { entryId: { type: "string" }, bulletIds: { type: "array", items: { type: "string" } } }, required: ["entryId", "bulletIds"] } },
                skills: { type: "array", items: { type: "string" } },
              },
              required: ["base", "includeSummary", "experiences", "projects", "education", "skills"],
            },
          },
          required: ["selection"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { selection: TailorSelection };
          try {
            return { content: await tailorAndGate(i.selection) };
          } catch (err) {
            return { content: `Tailoring failed: ${(err as Error).message}` };
          }
        },
      });

      editor.add({
        name: "autjob_job_track",
        description:
          "Track an application: creates the application record for a job (or updates the existing one). Statuses: prepared, filled, approved, submitted, interview, offer, rejected, ghosted, manual_needed. Set status='submitted' together with submittedAt (ISO date) when the user approved and sent it; append follow-up touches to notes. Also flips the job status to 'applied' when submitted.",
        input: {
          type: "object",
          properties: {
            jobId: { type: "string" },
            status: { type: "string", enum: ["prepared", "filled", "approved", "submitted", "interview", "offer", "rejected", "ghosted", "manual_needed"] },
            notes: { type: "string" },
            texPath: { type: "string" },
            pdfPath: { type: "string" },
            submittedAt: { type: "string", description: "ISO date, e.g. 2026-12-28" },
            baseVariant: { type: "string", enum: ["send", "general"] },
            formQa: {
              type: "array",
              description: "The form's questions/fields and the answers filled (persisted to applications.form_qa; shown in the panel's application detail).",
              items: {
                type: "object",
                properties: { q: { type: "string" }, a: { type: "string" } },
                required: ["q", "a"],
                additionalProperties: false,
              },
            },
          },
          required: ["jobId"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as {
            jobId: string;
            status?: ApplicationStatus;
            notes?: string;
            texPath?: string;
            pdfPath?: string;
            submittedAt?: string;
            baseVariant?: "send" | "general";
            formQa?: Array<{ q: string; a: string }>;
          };
          const result = createApplication(db, i.jobId, i.baseVariant ?? "send", i.texPath, i.pdfPath);
          if (!result) return { content: `Job not found: ${i.jobId}` };
          const updates: Parameters<typeof updateApplication>[2] = {};
          if (i.status) updates.status = i.status;
          if (i.notes) updates.notes = i.notes;
          if (i.texPath) updates.texPath = i.texPath;
          if (i.pdfPath) updates.pdfPath = i.pdfPath;
          if (i.submittedAt) updates.submittedAt = i.submittedAt;
          if (i.formQa?.length) updates.formQa = JSON.stringify(i.formQa);
          if (Object.keys(updates).length) updateApplication(db, result.id, updates);
          if (i.status === "submitted") setJobStatus(db, i.jobId, "applied");
          const apps = listApplications(db, { limit: 100 }).find((a) => a.id === result.id);
          return {
            content: `${result.created ? "Created" : "Updated"} application ${result.id} for ${apps?.title ?? "?"} @ ${apps?.company ?? "?"} — status: ${apps?.status ?? "prepared"}`,
          };
        },
      });

      editor.add({
        name: "applications_list",
        description: "List tracked applications with job details and status.",
        input: {
          type: "object",
          properties: {
            status: { type: "string" },
            limit: { type: "integer" },
          },
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { status?: string; limit?: number };
          const rows = listApplications(db, i);
          const lines = rows.map(
            (r) => `${r.status} | ${r.title} @ ${r.company} (${r.location ?? "n/a"}) | submitted: ${r.submitted_at ?? "-"} | ${r.url}`,
          );
          return { content: lines.join("\n") + `\n\n${rows.length} applications` };
        },
      });

      editor.add({
        name: "job_followups",
        description:
          "List applications submitted more than N days ago that still await a response — these need a follow-up touch. After following up, append the touch to the application's notes via autjob_job_track.",
        input: {
          type: "object",
          properties: {
            days: { type: "integer", description: "Days since submission (default 7)" },
          },
          additionalProperties: false,
        },
        execute: async (input) => {
          const i = input as { days?: number };
          const rows = dueFollowups(db, i.days ?? 7);
          if (!rows.length) return { content: "No follow-ups due." };
          const lines = rows.map(
            (r) => `${r.title} @ ${r.company} — submitted ${r.submitted_at} | ${r.url}${r.notes ? ` | notes: ${r.notes}` : ""}`,
          );
          return { content: `Due follow-ups (${rows.length}):\n${lines.join("\n")}` };
        },
      });
    });

    return () => db.close();
  },
});