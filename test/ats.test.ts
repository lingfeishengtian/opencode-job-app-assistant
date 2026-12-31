import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { boardToCompany, parseKSalary, mapGreenhouseJob, mapLeverPosting, mapAshbyJob } from "../src/lib/sources/ats.ts";

describe("boardToCompany", () => {
  test("capitalizes first letter", () => {
    assert.equal(boardToCompany("curai"), "Curai");
    assert.equal(boardToCompany("OpenAI"), "OpenAI");
  });
});

describe("parseKSalary", () => {
  test("parses $150K - $280K", () => {
    const s = parseKSalary("$150K - $280K");
    assert.equal(s.min, 150000);
    assert.equal(s.max, 280000);
    assert.equal(s.currency, "USD");
  });
  test("parses £92K - £126K", () => {
    const s = parseKSalary("£92K - £126K");
    assert.equal(s.min, 92000);
    assert.equal(s.max, 126000);
    assert.equal(s.currency, "GBP");
  });
  test("parses plain dollar range", () => {
    const s = parseKSalary("$140,000 - $160,000");
    assert.equal(s.min, 140000);
    assert.equal(s.max, 160000);
    assert.equal(s.currency, "USD");
  });
  test("null/empty returns nulls", () => {
    assert.equal(parseKSalary(null).min, null);
    assert.equal(parseKSalary("").currency, null);
  });
  test("ignores stray small numbers", () => {
    const s = parseKSalary("Level 3: $150K");
    assert.equal(s.min, 150000);
  });
});

describe("mapGreenhouseJob", () => {
  test("maps a real-shaped record", () => {
    const job = mapGreenhouseJob("datadog", {
      id: 7194969,
      title: "Software Engineer",
      absolute_url: "https://careers.datadoghq.com/detail/7194969/?gh_jid=7194969",
      location: { name: "Remote, US" },
      content: "<p>Build <strong>things</strong>.</p>",
      updated_at: "2026-12-20T10:00:00Z",
    });
    assert.ok(job);
    assert.equal(job!.source, "greenhouse");
    assert.equal(job!.company, "Datadog");
    assert.equal(job!.title, "Software Engineer");
    assert.equal(job!.location, "Remote, US");
    assert.equal(job!.remote, true);
    assert.equal(job!.description, "Build things.");
    assert.equal(job!.externalId, "7194969");
  });
  test("missing url rejected", () => {
    assert.equal(mapGreenhouseJob("x", { title: "Dev" }), null);
  });
  test("non-remote location", () => {
    const job = mapGreenhouseJob("stripe", {
      id: 1,
      title: "Engineer",
      absolute_url: "https://jobs.stripe.com/1",
      location: { name: "South San Francisco, CA" },
    });
    assert.equal(job!.remote, false);
    assert.equal(job!.location, "South San Francisco, CA");
  });
});

describe("mapLeverPosting", () => {
  test("maps a real-shaped posting", () => {
    const job = mapLeverPosting("curai", {
      id: "abc-123",
      text: "Software Engineer, Full-Stack",
      categories: { location: "Remote", allLocations: ["Remote"], department: "Engineering" },
      workplaceType: "remote",
      descriptionPlain: "Work across the stack.",
      hostedUrl: "https://jobs.lever.co/curai/abc-123",
      applyUrl: "https://jobs.lever.co/curai/abc-123/apply",
      createdAt: 1766000000000,
    });
    assert.ok(job);
    assert.equal(job!.source, "lever");
    assert.equal(job!.company, "Curai");
    assert.equal(job!.title, "Software Engineer, Full-Stack");
    assert.equal(job!.location, "Remote");
    assert.equal(job!.remote, true);
    assert.equal(job!.description, "Work across the stack.");
    assert.equal(job!.url, "https://jobs.lever.co/curai/abc-123");
    assert.ok(job!.postedAt);
  });
  test("missing urls rejected", () => {
    assert.equal(mapLeverPosting("x", { text: "Dev" }), null);
  });
});

describe("mapAshbyJob", () => {
  test("maps a real-shaped job with compensation", () => {
    const job = mapAshbyJob("tremendous", {
      id: "j1",
      title: "Software Engineer",
      location: "United States",
      workplaceType: "Remote",
      isRemote: true,
      descriptionPlain: "Ship payouts infrastructure.",
      jobUrl: "https://jobs.ashbyhq.com/tremendous/j1",
      applyUrl: "https://api.ashbyhq.com/application-form/j1",
      publishedAt: "2026-12-20T00:00:00Z",
      compensation: { scrapeableCompensationSalarySummary: "$150K - $280K" },
    });
    assert.ok(job);
    assert.equal(job!.source, "ashby");
    assert.equal(job!.company, "Tremendous");
    assert.equal(job!.remote, true);
    assert.equal(job!.salaryMin, 150000);
    assert.equal(job!.salaryMax, 280000);
    assert.equal(job!.currency, "USD");
    assert.equal(job!.url, "https://jobs.ashbyhq.com/tremendous/j1");
  });
  test("hybrid job not marked remote by workplaceType", () => {
    const job = mapAshbyJob("tenex", {
      id: "j2",
      title: "AI/ML Engineer",
      location: "San Jose, CA",
      workplaceType: "Hybrid",
      jobUrl: "https://jobs.ashbyhq.com/tenex/j2",
    });
    assert.equal(job!.remote, false);
  });
  test("missing url rejected", () => {
    assert.equal(mapAshbyJob("x", { title: "Dev" }), null);
  });
});