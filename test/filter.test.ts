import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { jobMatches, type FilterPrefs, type JobRow } from "../src/lib/filter.ts";

const prefs: FilterPrefs = {
  remote: true,
  locations: ["Dallas, TX", "Austin, TX"],
  minSalary: 98800,
  salaryStrictlyGreater: true,
  skipTitlePatterns: ["senior", "staff", "principal", "lead", "director"],
  titleRequirePatterns: ["engineer", "developer", "software", "frontend", "full-stack", "web"],
};

function job(over: Partial<JobRow> = {}): JobRow {
  return { title: "Software Engineer", location: null, remote: 0, salary_min: null, salary_max: null, description: null, ...over };
}

describe("jobMatches: location", () => {
  test("Dallas passes", () => {
    assert.equal(jobMatches(job({ title: "Software Engineer", location: "Dallas, TX" }), prefs).match, true);
  });
  test("Austin passes (case-insensitive substring)", () => {
    assert.equal(jobMatches(job({ location: "austin, texas" }), prefs).match, true);
  });
  test("Amsterdam rejected", () => {
    const r = jobMatches(job({ location: "Amsterdam" }), prefs);
    assert.equal(r.match, false);
    assert.ok(r.reasons.some((x) => x.startsWith("location not allowed")));
  });
  test("unknown location with city prefs rejected", () => {
    assert.equal(jobMatches(job({ location: null }), prefs).match, false);
  });
});

describe("jobMatches: remote", () => {
  test("US remote passes", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "US" }), prefs).match, true);
  });
  test("Worldwide remote passes (open to US)", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "Worldwide" }), prefs).match, true);
  });
  test("Europe remote rejected", () => {
    const r = jobMatches(job({ remote: 1, location: "Europe" }), prefs);
    assert.equal(r.match, false);
    assert.ok(r.reasons.some((x) => x.includes("remote location not US")));
  });
  test("remote rejected when prefs.remote=false", () => {
    const r = jobMatches(job({ remote: 1, location: "US" }), { ...prefs, remote: false });
    assert.equal(r.match, false);
    assert.ok(r.reasons.includes("remote not allowed"));
  });
  test("Berlin remote rejected", () => {
    const r = jobMatches(job({ remote: 1, location: "Berlin" }), prefs);
    assert.equal(r.match, false);
    assert.ok(r.reasons.some((x) => x.includes("remote location not US")));
  });
  test("Hamburg remote rejected", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "Hamburg" }), prefs).match, false);
  });
  test("remote with extra text rejected", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "Remote @ Yunicorn" }), prefs).match, false);
  });
  test("empty remote location accepted (remote-board default)", () => {
    assert.equal(jobMatches(job({ remote: 1, location: null }), prefs).match, true);
  });
  test("Anywhere in the World accepted", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "Anywhere in the World" }), prefs).match, true);
  });
  test("multi-country list including US accepted", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "USA, Canada, USA timezones" }), prefs).match, true);
  });
  test("Canada Only rejected", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "Canada Only" }), prefs).match, false);
  });
  test("US-excluded list rejected", () => {
    const r = jobMatches(job({ remote: 1, location: "Worldwide except US" }), prefs);
    assert.equal(r.match, false);
  });
  test("'Remote in <US state>' accepted", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "Remote in Phoenix, AZ" }), prefs).match, true);
  });
  test("'Remote in <foreign city>' rejected", () => {
    assert.equal(jobMatches(job({ remote: 1, location: "Remote in Toronto, ON" }), prefs).match, false);
  });
});

describe("jobMatches: salary", () => {
  test("100k strictly greater than 98800 passes", () => {
    assert.equal(jobMatches(job({ salary_min: 100000, location: "Dallas, TX" }), prefs).match, true);
  });
  test("exactly 98800 rejected (strictly greater)", () => {
    assert.equal(jobMatches(job({ salary_min: 98800, location: "Dallas, TX" }), prefs).match, false);
  });
  test("range topping above threshold passes", () => {
    assert.equal(jobMatches(job({ salary_min: 90000, salary_max: 110000, location: "Dallas, TX" }), prefs).match, true);
  });
  test("range entirely below threshold rejected", () => {
    assert.equal(jobMatches(job({ salary_min: 80000, salary_max: 95000, location: "Dallas, TX" }), prefs).match, false);
  });
  test("unknown salary kept (score later)", () => {
    assert.equal(jobMatches(job({ location: "Dallas, TX" }), prefs).match, true);
  });
  test("only salary_max known and below threshold rejected", () => {
    const r = jobMatches(job({ salary_min: null, salary_max: 90000, location: "Dallas, TX" }), prefs);
    assert.equal(r.match, false);
    assert.ok(r.reasons.some((x) => x.startsWith("salary")));
  });
  test(">= semantics when not strictly greater", () => {
    const p = { ...prefs, salaryStrictlyGreater: false };
    assert.equal(jobMatches(job({ salary_min: 98800, location: "Dallas, TX" }), p).match, true);
  });
});

describe("jobMatches: title patterns", () => {
  test("Senior rejected", () => {
    const r = jobMatches(job({ title: "Senior Software Engineer", location: "Dallas, TX" }), prefs);
    assert.equal(r.match, false);
    assert.ok(r.reasons.includes('title: "senior"'));
  });
  test("word boundary: Leadership not matched by 'lead'", () => {
    assert.equal(jobMatches(job({ title: "Engineering Leadership Program", location: "Dallas, TX" }), prefs).match, true);
  });
  test("multiple reasons collected", () => {
    const r = jobMatches(job({ title: "Staff Engineer", location: "Amsterdam", salary_min: 50000 }), prefs);
    assert.equal(r.match, false);
    assert.ok(r.reasons.length >= 2);
  });
});

describe("jobMatches: Europe/UK description check", () => {
  test("non-US headquarters (India) rejected", () => {
    const r = jobMatches(
      job({
        title: "Machine Learning Engineer (L3)",
        location: "Anywhere in the World",
        remote: 1,
        description: "Headquarters: Remote - India Who we are At Twilio, we're shaping the future of communications.",
      }),
      prefs,
    );
    assert.equal(r.match, false);
    assert.ok(r.reasons.some((x) => x.includes("non-US base")));
  });
  test("US headquarters kept", () => {
    assert.equal(
      jobMatches(
        job({
          title: "Platform Security Engineer",
          location: "Anywhere in the World",
          remote: 1,
          description: "Headquarters: Remote - US About Glean: the Work AI platform.",
        }),
        prefs,
      ).match,
      true,
    );
  });
  test("European timezones requirement rejected", () => {
    const r = jobMatches(
      job({
        title: "Full-Stack Engineer",
        location: "Remote",
        remote: 1,
        description: "We require European timezones and our teams sit in London, Warsaw and Amsterdam.",
      }),
      prefs,
    );
    assert.equal(r.match, false);
    assert.ok(r.reasons.some((x) => x.includes("non-US base")));
  });
  test("German-format ad (m/w/d) rejected", () => {
    const r = jobMatches(
      job({ title: "Software Test Engineer", location: "Remote job", remote: 1, description: "Wir suchen einen Software Test Engineer (m/w/d) mit Mehrjährige Erfahrung." }),
      prefs,
    );
    assert.equal(r.match, false);
  });
  test("US-only language overrides Europe mentions", () => {
    const r = jobMatches(
      job({
        title: "Software Engineer",
        location: "Remote",
        remote: 1,
        description: "US candidates only. Must be based in the United States. We have an office in London for EU customers.",
      }),
      prefs,
    );
    assert.equal(r.match, true);
  });
});

describe("jobMatches: non-US place in title/location", () => {
  test("foreign city in title rejected even when location says Remote", () => {
    const r = jobMatches(
      job({ title: "Software Engineer, AI Data - London, United Kingdom", location: "Remote", remote: 1 }),
      prefs,
    );
    assert.equal(r.match, false);
    assert.ok(r.reasons.some((x) => x.includes("non-US place")));
  });
  test("foreign country in title rejected", () => {
    assert.equal(
      jobMatches(job({ title: "Software Engineer - Bangalore, India", location: "Remote", remote: 1 }), prefs).match,
      false,
    );
  });
  test("US city in title accepted", () => {
    assert.equal(
      jobMatches(job({ title: "Software Engineer, AI Data - Dallas, TX, USA", location: "Remote", remote: 1 }), prefs).match,
      true,
    );
  });
  test("mixed Canada/US listing accepted (US marker vetoes)", () => {
    assert.equal(
      jobMatches(job({ title: "Backend Engineer", location: "Remote, Canada; Remote, United States", remote: 1 }), prefs).match,
      true,
    );
  });
});

describe("jobMatches: title requirement", () => {
  test("Account Executive rejected (not an engineering title)", () => {
    const r = jobMatches(job({ title: "Account Executive - Enterprise", location: "Remote", remote: 1 }), prefs);
    assert.equal(r.match, false);
    assert.ok(r.reasons.includes("title not in required fields"));
  });
  test("Full-Stack Engineer remote kept", () => {
    assert.equal(jobMatches(job({ title: "Full-Stack Engineer - Ads Engine", location: "Remote", remote: 1 }), prefs).match, true);
  });
  test("Head of HR rejected", () => {
    assert.equal(jobMatches(job({ title: "Head of HR & Recruiting", location: "Remote", remote: 1 }), prefs).match, false);
  });
});