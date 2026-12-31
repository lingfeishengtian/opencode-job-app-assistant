import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/db/db.ts";
import { parseResume } from "../src/lib/latex.ts";
import { readFileSync } from "node:fs";
import {
  importLibrary,
  listLibrary,
  proposeItem,
  setApproved,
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
} from "../src/lib/store.ts";

let dir: string;
let db: DatabaseSync;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "autojob-test-"));
  db = openDb(join(dir, "test.db"));
});

after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("library store", () => {
  test("imports parsed items as approved", () => {
    const tex = readFileSync(join(process.cwd(), "test/fixtures/ResumeSample.tex"), "utf8");
    const parsed = parseResume(tex, "send", "ResumeSample.tex");
    const n = importLibrary(db, parsed.items);
    assert.equal(n, parsed.items.length);
    const stats = libraryStats(db);
    assert.ok(Object.keys(stats).some((k) => k.startsWith("send/bullet/approved=1")));
  });

  test("re-import is idempotent (upsert by id)", () => {
    const tex = readFileSync(join(process.cwd(), "test/fixtures/ResumeSample.tex"), "utf8");
    const parsed = parseResume(tex, "send", "ResumeSample.tex");
    importLibrary(db, parsed.items);
    const rows = listLibrary(db, { variant: "send" });
    const ids = rows.map((r) => r.id as string);
    assert.equal(new Set(ids).size, ids.length, "duplicate ids imported");
  });

  test("filters work", () => {
    const bullets = listLibrary(db, { variant: "send", kind: "bullet" });
    assert.ok(bullets.length >= 19);
    const approvedOnly = listLibrary(db, { approved: true });
    assert.ok(approvedOnly.length > 0);
  });

  test("proposed items start unapproved and can be approved", () => {
    const id = proposeItem(db, {
      kind: "bullet",
      variant: "send",
      sourceFile: "agent-proposed",
      title: null,
      subtitle: null,
      dates: null,
      location: null,
      content: "Test proposed bullet with unique marker XYZZYX",
      data: null,
    });
    const rows = listLibrary(db, { approved: false });
    assert.ok(rows.some((r) => r.id === id));
    assert.equal(setApproved(db, id, true), true);
    const set = approvedBulletSet(db);
    assert.ok(set.has("Test proposed bullet with unique marker XYZZYX"));
    assert.equal(setApproved(db, "missing-id", true), false);
  });

  test("approvedBulletSet contains normalized send bullets", () => {
    const set = approvedBulletSet(db);
    assert.ok([...set].some((b) => b.includes("payment portal")));
  });
});

describe("preferences store", () => {
  test("set/get/merge", () => {
    setPreference(db, "prefs", { remoteOnly: true });
    assert.deepEqual(getPreference(db, "prefs"), { remoteOnly: true });
    setPreference(db, "prefs", { remoteOnly: true, minSalary: 120000 });
    assert.deepEqual(getPreference(db, "prefs"), { remoteOnly: true, minSalary: 120000 });
    assert.ok("preferences" in allPreferences(db) || "prefs" in allPreferences(db));
  });
  test("missing key returns null", () => {
    assert.equal(getPreference(db, "nope"), null);
  });
});

describe("jobs store", () => {
  const job = {
    source: "remotive",
    externalId: "1",
    title: "Frontend Engineer",
    company: "Acme",
    location: "Remote",
    remote: true,
    url: "https://example.com/1",
    description: "Build things",
    postedAt: "2026-01-01",
    salaryMin: 100000,
    salaryMax: 140000,
    currency: "USD",
  };

  test("insert dedupes by company+title+location and refreshes existing", () => {
    const first = insertJobs(db, [job]);
    assert.equal(first.inserted, 1);
    const second = insertJobs(db, [{ ...job, description: "Updated description" }]);
    assert.equal(second.inserted, 0);
    assert.equal(second.refreshed, 1);
    const rows = listJobs(db, {});
    const match = rows.filter((r) => r.title === "Frontend Engineer");
    assert.equal(match.length, 1);
  });

  test("status + score updates", () => {
    const rows = listJobs(db, { search: "Frontend" });
    const id = rows[0].id as string;
    assert.equal(setJobStatus(db, id, "shortlisted"), true);
    assert.equal(scoreJob(db, id, 8, "Strong TypeScript match"), true);
    const after = listJobs(db, { status: "shortlisted" });
    assert.equal(after.length, 1);
    assert.equal(after[0].score, 8);
    assert.deepEqual(jobStats(db), { shortlisted: 1 });
    assert.equal(setJobStatus(db, "missing", "skipped"), false);
  });
});

describe("application tracking", () => {
  function jobId(): string {
    return (listJobs(db, { search: "Frontend" })[0].id as string);
  }

  test("createApplication is idempotent per job", () => {
    const first = createApplication(db, jobId(), "send");
    assert.ok(first);
    assert.equal(first!.created, true);
    const second = createApplication(db, jobId(), "send");
    assert.equal(second!.created, false);
    assert.equal(second!.id, first!.id);
    assert.equal(createApplication(db, "no-such-job", "send"), null);
  });

  test("updateApplication sets status, notes, submittedAt", () => {
    const { id } = createApplication(db, jobId(), "send")!;
    assert.equal(updateApplication(db, id, { status: "submitted", submittedAt: "2026-12-20 10:00:00", notes: "Sent via Greenhouse" }), true);
    assert.equal(updateApplication(db, "missing", { status: "submitted" }), false);
    assert.equal(updateApplication(db, id, {}), false);
  });

  test("listApplications joins job details", () => {
    const rows = listApplications(db, {});
    assert.ok(rows.length >= 1);
    const row = rows.find((r) => r.title === "Frontend Engineer");
    assert.ok(row);
    assert.equal(row!.company, "Acme");
    assert.ok(row!.url);
  });

  test("dueFollowups finds stale submissions only", () => {
    const { id } = createApplication(db, jobId(), "send")!;
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
    updateApplication(db, id, { status: "submitted", submittedAt: tenDaysAgo });
    // A second, distinct job for the fresh-submission check (applications are idempotent per job)
    insertJobs(db, [
      {
        source: "remotive",
        externalId: "2",
        title: "Backend Engineer",
        company: "Beta",
        location: "Remote",
        remote: true,
        url: "https://example.com/2",
        description: "Backend things",
        postedAt: "2026-01-02",
        salaryMin: null,
        salaryMax: null,
        currency: null,
      },
    ]);
    const freshJob = (listJobs(db, { search: "Backend" })[0].id as string);
    const { id: id2 } = createApplication(db, freshJob, "send")!;
    updateApplication(db, id2, { status: "submitted", submittedAt: new Date().toISOString().slice(0, 19).replace("T", " ") });
    const due = dueFollowups(db, 7);
    assert.ok(due.some((r) => r.id === id), "10-day-old submission should be due");
    assert.ok(!due.some((r) => r.id === id2), "fresh submission should not be due");
  });
});