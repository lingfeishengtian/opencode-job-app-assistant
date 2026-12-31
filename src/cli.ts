#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { openDb, defaultDbPath } from "./db/db.ts";
import { parseResume, variantFromFile, mergeApprovedItems, type ParsedItem } from "./lib/latex.ts";
import {
  importLibrary,
  listLibrary,
  setApproved,
  proposeItem,
  approvedBulletSet,
  libraryStats,
  getPreference,
  setPreference,
  allPreferences,
  insertJobs,
  listJobs,
  setJobStatus,
  scoreJob,
  jobStats,
  createApplication,
  updateApplication,
  listApplications,
  dueFollowups,
} from "./lib/store.ts";
import { fetchSource, parseSalary, type SourceName, type NormalizedJob } from "./lib/sources/remote.ts";
import { syncAtsBoards, DEFAULT_ATS_BOARDS, type AtsBoards } from "./lib/sources/ats.ts";
import { applyJobFilter, type FilterPrefs } from "./lib/filter.ts";
import { applyAutoScores, type ScoreOpts } from "./lib/score.ts";
import { scanJobs } from "./lib/sanitize.ts";
import { compileTex } from "./lib/compile.ts";
import { runGates, gateSummary } from "./lib/gates.ts";
import { renderTex, type TailorSelection } from "./lib/assemble.ts";
import { hash8, normalizeText, resumeFileBase, resumeSourceFile } from "./lib/util.ts";

const ROOT = process.cwd();
const RESUME_SRC = join(ROOT, "resume-src");
const DOCUMENTS = join(ROOT, "documents");

function usage(): void {
  console.log(`AutoJobApper CLI

Commands:
  library import [--variant send|general|all]   Parse resume-src/*.tex into the content library
  library list [--variant v] [--kind k] [--approved] [--limit n]
  library stats
  library approve <id>            Approve a proposed item (user decision)
  library propose --kind bullet --variant send --text "..."   Add a gated (unapproved) bullet
  compile <file.tex>              Compile with Tectonic (--keep-logs)
  gates <file.tex> <file.pdf> <file.log> [--job-text <file>]  Run all resume gates
  sources sync [--source remotive|arbeitnow|remoteok|weworkremotely|himalayas|ats|all] [--search s] [--limit n]
  jobs list [--status s] [--search s] [--limit n]
  jobs filter [--dry-run]          Apply preference filters to discovered jobs
  jobs import <file.json>          Import extracted jobs (e.g. Indeed browser export)
  jobs shortlist <id> | jobs skip <id> | jobs score <id> <1-10> "<reason>"
  jobs score-auto [--force] [--id <id>]   Deterministic pre-score (agent scores stay authoritative)
  jobs scan [--skip]            Prompt-injection scan of stored jobs (--skip marks hits skipped)
  prefs show | prefs set <key> <json>
  tailor --base send|general --selection <json-file>   Deterministic assemble+compile+gates
`);
}

function argVal(rest: string[], name: string): string | undefined {
  const i = rest.indexOf(name);
  return i !== -1 ? rest[i + 1] : undefined;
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

function loadLibraryItems(db: ReturnType<typeof openDb>, variant: string): ReturnType<typeof parseResume> {
  const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
  const texPath = join(RESUME_SRC, resumeSourceFile(prefs, variant as "send" | "general"));
  const parsed = parseResume(readFileSync(texPath, "utf8"), variant, basename(texPath));
  // Approved DB-only bullets (proposed-and-approved content) become selectable.
  const dbBullets = listLibrary(db, { variant, approved: true })
    .filter((r) => r.kind === "bullet")
    .map((r) => ({ id: String(r.id), kind: "bullet" as const, variant, content: (r.content as string | null) ?? null }));
  parsed.items = mergeApprovedItems(parsed.items, dbBullets, basename(texPath));
  return parsed;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const twoWordCmds = new Set(["library", "jobs", "prefs", "sources", "apps"]);
  const sub = twoWordCmds.has(cmd ?? "") ? argv[1] : undefined;
  const rest = sub === undefined ? argv.slice(1) : argv.slice(2);
  const db = openDb();

  if (!cmd || cmd === "help") {
    usage();
    return;
  }

  switch (`${cmd}${sub ? " " + sub : ""}`) {
    case "library import": {
      const variantArg = argVal(rest, "--variant") ?? "all";
      const variants = variantArg === "all" ? ["send", "general"] : [variantArg];
      let total = 0;
      for (const v of variants) {
        const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
        const texPath = join(RESUME_SRC, resumeSourceFile(prefs, v as "send" | "general"));
        const parsed = parseResume(readFileSync(texPath, "utf8"), v, basename(texPath));
        total += importLibrary(db, parsed.items);
        console.log(`imported ${parsed.items.length} items from ${parsed.sourceFile} (variant=${v})`);
      }
      console.log(`total: ${total} items`);
      break;
    }
    case "library list": {
      const rows = listLibrary(db, {
        variant: argVal(rest, "--variant"),
        kind: argVal(rest, "--kind"),
        approved: rest.includes("--approved") ? true : undefined,
        limit: argVal(rest, "--limit") ? parseInt(argVal(rest, "--limit")!, 10) : undefined,
      });
      for (const r of rows) {
        const content = (r.content as string | null)?.slice(0, 70) ?? "";
        console.log(`${r.approved ? "[A]" : "[ ]"} ${r.id}  ${r.kind}  ${r.title ?? ""}  ${content}`);
      }
      console.log(`\n${rows.length} items`);
      break;
    }
    case "library stats": {
      console.log(JSON.stringify(libraryStats(db), null, 2));
      break;
    }
    case "library approve": {
      const id = rest[0];
      if (!id) throw new Error("usage: library approve <id>");
      console.log(setApproved(db, id, true) ? `approved ${id}` : `not found: ${id}`);
      break;
    }
    case "library propose": {
      const kind = argVal(rest, "--kind") ?? "bullet";
      const variant = argVal(rest, "--variant") ?? "send";
      const text = argVal(rest, "--text");
      if (!text) throw new Error("usage: library propose --kind bullet --variant send --text \"...\"");
      const id = proposeItem(db, {
        kind: kind as ParsedItem["kind"],
        variant,
        sourceFile: "proposed",
        title: null,
        subtitle: null,
        dates: null,
        location: null,
        content: text,
        data: null,
      });
      console.log(`proposed (needs approval): ${id}`);
      break;
    }
    case "compile": {
      const tex = rest[0];
      if (!tex) throw new Error("usage: compile <file.tex>");
      const result = await compileTex(resolve(tex));
      console.log(result.ok ? `compiled -> ${result.pdfPath}` : `FAILED (exit ${result.exitCode})\n${result.output.slice(-2000)}`);
      if (!result.ok) process.exitCode = 1;
      break;
    }
    case "gates": {
      const [tex, pdf, log] = rest.slice(0, 3);
      if (!tex || !pdf || !log) throw new Error("usage: gates <file.tex> <file.pdf> <file.log> [--job-text <file>]");
      const jobFile = argVal(rest, "--job-text");
      const results = await runGates({
        texPath: resolve(tex),
        pdfPath: resolve(pdf),
        logPath: resolve(log),
        opts: {
          approvedBullets: approvedBulletSet(db),
          jobText: jobFile ? readFileSync(resolve(jobFile), "utf8") : undefined,
          ...gateContact(db),
        },
      });
      for (const r of results) {
        const mark = r.pass ? "PASS" : r.severity === "error" ? "FAIL" : "WARN";
        console.log(`[${mark}] ${r.gate}: ${r.detail}`);
      }
      const summary = gateSummary(results);
      console.log(`\n${summary.pass ? "ALL GATES PASS" : "GATES FAILED"} (${summary.errors} errors, ${summary.warnings} warnings)`);
      if (!summary.pass) process.exitCode = 1;
      break;
    }
    case "sources sync": {
      const sourceArg = argVal(rest, "--source") ?? "all";
      const search = argVal(rest, "--search") ?? "software engineer";
      const limit = parseInt(argVal(rest, "--limit") ?? "25", 10);
      const remoteSources: SourceName[] = ["remotive", "arbeitnow", "remoteok", "weworkremotely", "himalayas"];
      let totalInserted = 0;
      let totalFlagged = 0;
      const wantRemote = sourceArg === "all" || remoteSources.includes(sourceArg as SourceName);
      const wantAts = sourceArg === "all" || sourceArg === "ats";
      if (wantRemote) {
        const sources = sourceArg === "all" ? remoteSources : [sourceArg as SourceName];
        for (const s of sources) {
          try {
            const jobs = await fetchSource(s, search, limit);
            const { inserted, refreshed, flagged } = insertJobs(db, jobs);
            totalInserted += inserted;
            totalFlagged += flagged;
            console.log(`${s}: ${jobs.length} fetched, ${inserted} new, ${refreshed} existing (refreshed)${flagged ? `, ${flagged} FLAGGED (injection scan)` : ""}`);
          } catch (err) {
            console.error(`${s}: FAILED - ${(err as Error).message}`);
          }
        }
      }
      if (wantAts) {
        const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
        const boards = (prefs.atsBoards as AtsBoards | undefined) ?? DEFAULT_ATS_BOARDS;
        const lines = await syncAtsBoards((jobs) => {
          const r = insertJobs(db, jobs);
          totalInserted += r.inserted;
          totalFlagged += r.flagged;
          return r;
        }, boards, search, Math.max(limit, 50));
        for (const line of lines) console.log(line);
      }
      console.log(`total new: ${totalInserted}${totalFlagged ? `; ${totalFlagged} flagged by injection scan (stored skipped)` : ""}`);
      break;
    }
    case "jobs list": {
      const rows = listJobs(db, {
        status: argVal(rest, "--status"),
        search: argVal(rest, "--search"),
        limit: argVal(rest, "--limit") ? parseInt(argVal(rest, "--limit")!, 10) : undefined,
      });
      for (const r of rows) {
        console.log(`${r.status} | ${r.score ?? "-"} | ${r.title} @ ${r.company} (${r.location ?? "n/a"}) | ${r.url}`);
      }
      console.log(`\n${rows.length} jobs; stats: ${JSON.stringify(jobStats(db))}`);
      break;
    }
    case "jobs filter": {
      const prefs = ((getPreference(db, "preferences") ?? {}) as FilterPrefs);
      const dry = rest.includes("--dry-run");
      const result = applyJobFilter(db, prefs, dry);
      console.log(`${dry ? "[dry-run] " : ""}scanned ${result.total} discovered jobs: ${result.skipped} skipped, ${result.kept} kept`);
      if (Object.keys(result.byReason).length) console.log("skip reasons:", JSON.stringify(result.byReason, null, 2));
      break;
    }
    case "jobs import": {
      const file = rest[0];
      if (!file) throw new Error("usage: jobs import <file.json>");
      const raw = JSON.parse(readFileSync(resolve(file), "utf8")) as
        | { jobs?: Array<Record<string, unknown>> }
        | Array<Record<string, unknown>>;
      const arr = Array.isArray(raw) ? raw : (raw.jobs ?? []);
      const jobs: NormalizedJob[] = arr
        .map((j) => {
          const salary = parseSalary(typeof j.salary === "string" ? j.salary : null);
          const loc = j.location ? String(j.location) : null;
          return {
            source: j.source ? String(j.source) : "indeed",
            externalId: String(j.jk ?? j.url ?? ""),
            title: String(j.title ?? "").trim(),
            company: String(j.company ?? "").trim(),
            location: loc,
            remote: Boolean(j.remote) || /\bremote\b/i.test(loc ?? ""),
            url: String(j.url ?? ""),
            description: String(j.snippet ?? j.description ?? ""),
            postedAt: j.postedAt ? String(j.postedAt) : null,
            salaryMin: salary.min,
            salaryMax: salary.max,
            currency: salary.currency,
          };
        })
        .filter((j) => j.title && j.url);
      const { inserted, refreshed, flagged } = insertJobs(db, jobs);
      console.log(`imported ${jobs.length}: ${inserted} new, ${refreshed} refreshed${flagged ? `, ${flagged} FLAGGED (injection scan -> skipped)` : ""}`);
      break;
    }
    case "jobs shortlist": {
      const id = rest[0];
      if (!id) throw new Error("usage: jobs shortlist <id>");
      console.log(setJobStatus(db, id, "shortlisted") ? "shortlisted" : "not found");
      break;
    }
    case "jobs skip": {
      const id = rest[0];
      if (!id) throw new Error("usage: jobs skip <id>");
      console.log(setJobStatus(db, id, "skipped") ? "skipped" : "not found");
      break;
    }
    case "jobs score": {
      const [id, scoreStr, ...reasonParts] = rest;
      if (!id || !scoreStr) throw new Error("usage: jobs score <id> <1-10> \"<reason>\"");
      console.log(scoreJob(db, id, parseInt(scoreStr, 10), reasonParts.join(" ")) ? "scored" : "not found");
      break;
    }
    case "jobs score-auto": {
      const prefs = ((getPreference(db, "preferences") ?? {}) as Record<string, unknown>);
      const opts: ScoreOpts = {
        minSalary: prefs.minSalary as number | undefined,
        locations: prefs.locations as string[] | undefined,
        experienceYears: prefs.experienceYears as number | undefined,
      };
      const id = argVal(rest, "--id");
      const results = applyAutoScores(db, opts, { force: rest.includes("--force"), ids: id ? [id] : undefined });
      for (const r of results) {
        console.log(`${r.score} | ${r.title} @ ${r.company ?? "?"} (${r.location ?? "n/a"}) | ${r.reasons.join("; ")}`);
      }
      console.log(`\nscored ${results.length} jobs (agent scores stay authoritative; use --force to rescore)`);
      break;
    }
    case "jobs scan": {
      const skip = rest.includes("--skip");
      const hits = scanJobs(db, { skip });
      for (const h of hits) {
        console.log(`${h.id} | ${h.title} @ ${h.company ?? "?"} | patterns: ${h.patterns.join(", ")}${h.markedSkipped ? " [marked skipped]" : ""}`);
      }
      if (!hits.length) console.log("no injection patterns found in stored jobs");
      console.log(`\n${hits.length} flagged${skip ? " (marked skipped)" : " (report only; use --skip to mark skipped)"}`);
      break;
    }
    case "apps list": {
      const rows = listApplications(db, {
        status: argVal(rest, "--status"),
        limit: argVal(rest, "--limit") ? parseInt(argVal(rest, "--limit")!, 10) : undefined,
      });
      for (const r of rows) {
        console.log(`${r.status} | ${r.title} @ ${r.company} | submitted: ${r.submitted_at ?? "-"} | ${r.url}`);
      }
      console.log(`\n${rows.length} applications`);
      break;
    }
    case "apps track": {
      const jobId = rest[0];
      if (!jobId) throw new Error("usage: apps track <jobId> [--status s] [--notes n] [--submitted ISO] [--tex p] [--pdf p]");
      const result = createApplication(db, jobId, argVal(rest, "--base") ?? "send", argVal(rest, "--tex"), argVal(rest, "--pdf"));
      if (!result) throw new Error(`job not found: ${jobId}`);
      const patch: Parameters<typeof updateApplication>[2] = {};
      const status = argVal(rest, "--status");
      const notes = argVal(rest, "--notes");
      const submitted = argVal(rest, "--submitted");
      if (status) patch.status = status as never;
      if (notes) patch.notes = notes;
      if (submitted) patch.submittedAt = submitted;
      if (Object.keys(patch).length) updateApplication(db, result.id, patch);
      if (status === "submitted") setJobStatus(db, jobId, "applied");
      console.log(`${result.created ? "Created" : "Updated"} application ${result.id}`);
      break;
    }
    case "apps followups": {
      const days = parseInt(argVal(rest, "--days") ?? "7", 10);
      const rows = dueFollowups(db, days);
      if (!rows.length) {
        console.log("No follow-ups due.");
        break;
      }
      for (const r of rows) console.log(`${r.title} @ ${r.company} — submitted ${r.submitted_at} | ${r.url}`);
      console.log(`\n${rows.length} due`);
      break;
    }
    case "prefs show": {
      console.log(JSON.stringify(allPreferences(db), null, 2));
      break;
    }
    case "prefs set": {
      const [key, jsonVal] = rest;
      if (!key || !jsonVal) throw new Error("usage: prefs set <key> <json>");
      setPreference(db, key, JSON.parse(jsonVal));
      console.log(`set ${key}`);
      break;
    }
    case "tailor": {
      const selFile = argVal(rest, "--selection");
      const base = argVal(rest, "--base") ?? "send";
      if (!selFile) throw new Error("usage: tailor --base send|general --selection <json-file>");
      const selection: TailorSelection = JSON.parse(readFileSync(resolve(selFile), "utf8"));
      selection.base = (base as TailorSelection["base"]) ?? selection.base;
      const parsed = loadLibraryItems(db, selection.base);
      const byId = new Map(parsed.items.map((i) => [i.id, i]));
      const tex = renderTex(parsed, byId, selection);
      const dirName = `tailor-${hash8(normalizeText(JSON.stringify(selection)))}`;
      const dir = join(DOCUMENTS, dirName);
      mkdirSync(dir, { recursive: true });
      const prefs = (getPreference(db, "preferences") ?? {}) as Record<string, unknown>;
      const texPath = join(dir, `${resumeFileBase(prefs)}.tex`);
      writeFileSync(texPath, tex);
      console.log(`assembled -> ${texPath}`);
      const compiled = await compileTex(texPath);
      if (!compiled.ok) {
        console.error(`compile FAILED:\n${compiled.output.slice(-2000)}`);
        process.exitCode = 1;
        break;
      }
      console.log(`compiled -> ${compiled.pdfPath}`);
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
      for (const r of results) {
        const mark = r.pass ? "PASS" : r.severity === "error" ? "FAIL" : "WARN";
        console.log(`[${mark}] ${r.gate}: ${r.detail}`);
      }
      const summary = gateSummary(results);
      console.log(summary.pass ? "\nREADY FOR REVIEW" : "\nGATES FAILED");
      if (!summary.pass) process.exitCode = 1;
      break;
    }
    default:
      usage();
      process.exitCode = 1;
  }
  db.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});