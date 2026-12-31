import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  matchesSearch,
  mapRemoteOKJob,
  parseWWRItems,
  mapWWRItem,
  mapHimalayasJob,
} from "../src/lib/sources/keyless.ts";

describe("matchesSearch", () => {
  test("empty search matches everything", () => {
    assert.equal(matchesSearch({ title: "Any Job" }, ""), true);
  });
  test("AND semantics: all terms must appear", () => {
    const job = { title: "Senior TypeScript Engineer", description: "React and Rust" };
    assert.equal(matchesSearch(job, "typescript react"), true);
    assert.equal(matchesSearch(job, "typescript python"), false);
  });
  test("case-insensitive, title+description haystack", () => {
    assert.equal(matchesSearch({ title: "Backend Dev", description: "Uses TYPESCRIPT daily" }, "typescript"), true);
  });
});

describe("mapRemoteOKJob", () => {
  test("maps a real job record", () => {
    const job = mapRemoteOKJob({
      id: "1139538",
      slug: "x",
      position: "Content Orchestrator",
      company: "Mission Inbox",
      location: "",
      url: "https://remoteok.com/remote-jobs/x-1139538",
      description: "<p>Do <strong>things</strong> &amp; ship.</p>",
      date: "2026-12-27T00:00:09+00:00",
      salary_min: 100000,
      salary_max: 140000,
      tags: ["dev"],
    });
    assert.ok(job);
    assert.equal(job!.source, "remoteok");
    assert.equal(job!.title, "Content Orchestrator");
    assert.equal(job!.company, "Mission Inbox");
    assert.equal(job!.remote, true);
    assert.equal(job!.location, null); // empty location -> null
    assert.equal(job!.description, "Do things & ship.");
    assert.equal(job!.salaryMin, 100000);
    assert.equal(job!.salaryMax, 140000);
    assert.equal(job!.currency, "USD");
  });
  test("legal notice (no position) is rejected", () => {
    assert.equal(mapRemoteOKJob({ legal: "API Terms of Service..." }), null);
  });
  test("missing url is rejected", () => {
    assert.equal(mapRemoteOKJob({ position: "Dev", company: "X" }), null);
  });
});

describe("WWR RSS parsing", () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item>
      <media:content url="https://x/logo.gif"/>
      <title>Storetasker: Senior Shopify Developer (Remote + Flexible)</title>
      <region>Anywhere in the World</region>
      <category>Full-Stack Programming</category>
      <description>&lt;p&gt;&lt;strong&gt;Headquarters:&lt;/strong&gt; Brooklyn, NY&lt;/p&gt;</description>
      <link>https://weworkremotely.com/jobs/1</link>
      <pubDate>Mon, 28 Dec 2026 10:00:00 +0000</pubDate>
    </item>
    <item>
      <title>Acme: Junior React Developer</title>
      <region>US</region>
      <description>&lt;p&gt;Build stuff&lt;/p&gt;</description>
      <link>https://weworkremotely.com/jobs/2</link>
      <pubDate>Tue, 29 Dec 2026 10:00:00 +0000</pubDate>
    </item>
  </channel></rss>`;

  test("parses items", () => {
    const items = parseWWRItems(xml);
    assert.equal(items.length, 2);
    assert.equal(items[0].region, "Anywhere in the World");
  });

  test("maps company from 'Company: Title' format", () => {
    const items = parseWWRItems(xml);
    const job = mapWWRItem(items[0]);
    assert.ok(job);
    assert.equal(job!.company, "Storetasker");
    assert.equal(job!.title, "Senior Shopify Developer (Remote + Flexible)");
    assert.equal(job!.location, "Anywhere in the World");
    assert.equal(job!.remote, true);
    assert.equal(job!.description, "Headquarters: Brooklyn, NY");
    assert.equal(job!.url, "https://weworkremotely.com/jobs/1");
  });
});

describe("mapHimalayasJob", () => {
  test("maps a US-eligible job", () => {
    const job = mapHimalayasJob({
      title: "Software Engineer",
      companyName: "Vicarius",
      locationRestrictions: ["United States", "Canada"],
      timezoneRestrictions: ["UTC-5"],
      seniority: ["Mid-level"],
      minSalary: 120000,
      maxSalary: 160000,
      currency: "USD",
      description: "<p>Build things</p>",
      pubDate: "2026-12-27",
      applicationLink: "https://apply.example.com/1",
      guid: "abc123",
    });
    assert.ok(job);
    assert.equal(job!.source, "himalayas");
    assert.equal(job!.location, "United States"); // US-eligible collapses to United States
    assert.equal(job!.remote, true);
    assert.equal(job!.salaryMin, 120000);
    assert.equal(job!.description, "Build things [Seniority: Mid-level]");
    assert.equal(job!.url, "https://apply.example.com/1");
  });
  test("non-US restrictions kept as list", () => {
    const job = mapHimalayasJob({
      title: "Account Executive – EMEA",
      companyName: "Vicarius",
      locationRestrictions: ["Albania", "Andorra", "France", "Germany", "Italy"],
      applicationLink: "https://apply.example.com/2",
      guid: "def456",
    });
    assert.ok(job);
    assert.ok(job!.location!.startsWith("Albania, Andorra, France"));
    assert.ok(job!.location!.includes("+2 more"));
  });
  test("missing application link rejected", () => {
    assert.equal(mapHimalayasJob({ title: "X", companyName: "Y" }), null);
  });
});