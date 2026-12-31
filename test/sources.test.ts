import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { dedupeKey, parseSalary } from "../src/lib/sources/remote.ts";
import { stripHtml } from "../src/lib/util.ts";

describe("dedupeKey", () => {
  test("stable for same company/title/location regardless of case/whitespace", () => {
    const a = dedupeKey({ company: "Acme Inc", title: "Frontend Engineer", location: "Remote" });
    const b = dedupeKey({ company: "acme inc", title: "frontend engineer", location: " remote " });
    assert.equal(a, b);
  });

  test("different for different jobs", () => {
    const a = dedupeKey({ company: "Acme", title: "Engineer", location: "NY" });
    const b = dedupeKey({ company: "Beta", title: "Engineer", location: "NY" });
    assert.notEqual(a, b);
  });
});

describe("parseSalary", () => {
  test("range with currency", () => {
    const r = parseSalary("$50,000 - $70,000 yearly");
    assert.deepEqual(r, { min: 50000, max: 70000, currency: "USD" });
  });
  test("hourly range annualizes at 2080h", () => {
    const r = parseSalary("$25-$35 hourly");
    assert.deepEqual(r, { min: 52000, max: 72800, currency: "USD" });
  });
  test("glassdoor-style hourly with decimals", () => {
    const r = parseSalary("$110.00 - $130.00 Per Hour (Employer provided)");
    assert.deepEqual(r, { min: 228800, max: 270400, currency: "USD" });
  });
  test("K notation multiplies by 1000", () => {
    const r = parseSalary("$140K - $160K (Employer provided)");
    assert.deepEqual(r, { min: 140000, max: 160000, currency: "USD" });
  });
  test("single K number", () => {
    const r = parseSalary("$100K");
    assert.deepEqual(r, { min: 100000, max: 100000, currency: "USD" });
  });
  test("single number", () => {
    const r = parseSalary("£40,000");
    assert.deepEqual(r, { min: 40000, max: 40000, currency: "GBP" });
  });
  test("empty/null", () => {
    assert.deepEqual(parseSalary(null), { min: null, max: null, currency: null });
    assert.deepEqual(parseSalary("negotiable"), { min: null, max: null, currency: null });
  });
});

describe("stripHtml", () => {
  test("strips tags and decodes entities", () => {
    assert.equal(stripHtml("<p>Build &amp; <strong>ship</strong></p>"), "Build & ship");
  });
  test("handles escaped-HTML feeds (decode resurrects tags, strip again)", () => {
    assert.equal(stripHtml("&lt;p&gt;Hi &lt;strong&gt;there&lt;/strong&gt;&lt;/p&gt;"), "Hi there");
  });
  test("collapses whitespace", () => {
    assert.equal(stripHtml("a\n   b\t c"), "a b c");
  });
});