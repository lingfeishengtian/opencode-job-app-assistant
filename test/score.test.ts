import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { scoreJobFit, parseYearsRequired, type ScoreRow, type ScoreOpts } from "../src/lib/score.ts";

const opts: ScoreOpts = {
  minSalary: 98800,
  locations: ["Dallas, TX", "Houston, TX", "Austin, TX"],
  experienceYears: 2,
};

function job(over: Partial<ScoreRow> = {}): ScoreRow {
  return { title: "Software Engineer", location: "US", remote: 1, salary_min: null, salary_max: null, description: null, ...over };
}

describe("scoreJobFit: baseline", () => {
  test("scores within 1-10", () => {
    const r = scoreJobFit(job(), opts);
    assert.ok(r.score >= 1 && r.score <= 10, `score ${r.score} out of range`);
  });
});

describe("scoreJobFit: locked rubric corrections", () => {
  test("rust counts as preferred stack (boost)", () => {
    const withRust = scoreJobFit(job({ description: "Build services in Rust and TypeScript." }), opts);
    const without = scoreJobFit(job({ description: "Build services in Java." }), opts);
    assert.ok(withRust.score > without.score, `rust ${withRust.score} should beat java ${without.score}`);
    assert.ok(withRust.reasons.some((x) => x.includes("Rust")));
  });
  test("sponsorship is NOT a factor", () => {
    const a = scoreJobFit(job({ description: "Remote role. No sponsorship available." }), opts);
    const b = scoreJobFit(job({ description: "Remote role." }), opts);
    assert.equal(a.score, b.score);
  });
  test("security clearance required = hard blocker (cap 2)", () => {
    const r = scoreJobFit(
      job({
        description: "Active Secret clearance required. Remote US. 2+ years experience. React/TypeScript. $150k-$200k.",
        salary_min: 150000,
        salary_max: 200000,
      }),
      opts,
    );
    assert.ok(r.score <= 2, `clearance job scored ${r.score}, expected <= 2`);
    assert.ok(r.reasons.some((x) => x.includes("BLOCKER")));
  });
  test("internship capped at 2", () => {
    const r = scoreJobFit(job({ title: "Software Engineering Intern", description: "Summer internship. Remote." }), opts);
    assert.ok(r.score <= 2);
  });
  test("description contradicting 'remote' (onsite) is a red flag", () => {
    const clean = scoreJobFit(job({ description: "Fully remote US team." }), opts);
    const onsite = scoreJobFit(job({ description: "This role is onsite in our Dallas office." }), opts);
    assert.ok(onsite.score < clean.score, `onsite ${onsite.score} should be below clean ${clean.score}`);
    assert.ok(onsite.reasons.some((x) => x.includes("RED FLAG")));
  });
  test("hybrid despite remote tag lowers score", () => {
    const clean = scoreJobFit(job({ description: "Fully remote." }), opts);
    const hybrid = scoreJobFit(job({ description: "Hybrid role." }), opts);
    assert.ok(hybrid.score < clean.score);
  });
  test("'must be based in <city>' lowers score for remote-tagged jobs", () => {
    const r = scoreJobFit(job({ description: "Must be based in Dallas, TX." }), opts);
    assert.ok(r.reasons.some((x) => x.includes("specific work base")));
  });
  test("'must be based in the US' does NOT penalize remote-US", () => {
    const r = scoreJobFit(job({ description: "Must be based in the US." }), opts);
    assert.ok(!r.reasons.some((x) => x.includes("specific work base")));
  });
});

describe("scoreJobFit: bands", () => {
  test("5+ years required scores below 2+ years", () => {
    const low = scoreJobFit(job({ description: "Requires 5+ years of experience." }), opts);
    const high = scoreJobFit(job({ description: "Requires 2+ years of experience." }), opts);
    assert.ok(low.score < high.score);
    assert.ok(low.reasons.some((x) => x.includes("requires 5+ yrs")));
  });
  test("salary above floor boosts vs straddle vs below", () => {
    const above = scoreJobFit(job({ salary_min: 130000, salary_max: 170000 }), opts);
    const straddle = scoreJobFit(job({ salary_min: 80000, salary_max: 120000 }), opts);
    const below = scoreJobFit(job({ salary_min: 60000, salary_max: 90000 }), opts);
    assert.ok(above.score > straddle.score);
    assert.ok(straddle.score > below.score);
  });
  test("non-core-SWE title capped at 3", () => {
    const r = scoreJobFit(job({ title: "Developer Advocate", description: "Remote US. AI tooling. $150k+." }), opts);
    assert.ok(r.score <= 3);
    assert.ok(r.reasons.some((x) => x.includes("not a core SWE role")));
  });
  test("'AI Trainer' data-annotation gig capped at 3", () => {
    const r = scoreJobFit(job({ title: "Software Engineer - AI Trainer", description: "Remote. Train AI models with code exercises." }), opts);
    assert.ok(r.score <= 3);
    assert.ok(r.reasons.some((x) => x.includes("not a core SWE role")));
  });
  test("AI emphasis adds a reason", () => {
    const r = scoreJobFit(job({ description: "Build AI agents and LLM features." }), opts);
    assert.ok(r.reasons.some((x) => x.includes("AI")));
  });
  test("core stack match (>=2) boosts", () => {
    const r = scoreJobFit(job({ description: "React + TypeScript + Node.js full-stack role." }), opts);
    assert.ok(r.reasons.some((x) => x.includes("core stack match")));
  });
  test("senior title penalized", () => {
    const r = scoreJobFit(job({ title: "Senior Software Engineer", description: "Remote." }), opts);
    assert.ok(r.reasons.some((x) => x.includes("senior-level title")));
  });
  test("junior/new-grad band boosts", () => {
    const r = scoreJobFit(job({ title: "Software Engineer II (New Grad)", description: "Remote." }), opts);
    assert.ok(r.reasons.some((x) => x.includes("early-career band")));
  });
  test("non-remote outside allowed cities penalized", () => {
    const r = scoreJobFit(job({ remote: 0, location: "Chicago, IL", description: "Onsite role." }), opts);
    assert.ok(r.reasons.some((x) => x.includes("outside allowed cities")));
  });
});

describe("parseYearsRequired", () => {
  test("range takes the lower bound", () => {
    assert.equal(parseYearsRequired("We require 3-5 years of experience."), 3);
  });
  test("N+ years", () => {
    assert.equal(parseYearsRequired("Looking for 2+ years of experience."), 2);
  });
  test("en dash range", () => {
    assert.equal(parseYearsRequired("Need 2–4 years of experience."), 2);
  });
  test("benefit text does not match", () => {
    assert.equal(parseYearsRequired("PTO accrues after 1 year of service; 401k matching offered."), null);
  });
  test("no requirement text => null", () => {
    assert.equal(parseYearsRequired("Remote React developer role at a fast startup."), null);
  });
  test("takes the max across mentions", () => {
    assert.equal(parseYearsRequired("2+ years required. Senior members need 5+ years."), 5);
  });
  test("spelled-out 'three or more years' counts", () => {
    assert.equal(parseYearsRequired("You will need three or more years of software engineering experience."), 3);
  });
  test("spelled-out 'four or more years' counts (takes max)", () => {
    assert.equal(parseYearsRequired("Three or more years of experience building production apps. Four or more years developing in Python."), 4);
  });
  test("benefit text with spelled-out years does not match", () => {
    assert.equal(parseYearsRequired("Sabbatical available after five years of service."), null);
  });
});