import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseResume, stripComments, variantFromFile, mergeApprovedItems } from "../src/lib/latex.ts";

const SRC = join(process.cwd(), "test/fixtures");
const sendTex = readFileSync(join(SRC, "ResumeSample.tex"), "utf8");
const generalTex = readFileSync(join(SRC, "ResumeGeneralSample.tex"), "utf8");

describe("stripComments", () => {
  test("removes unescaped % to end of line", () => {
    assert.equal(stripComments("hello % world\nnext"), "hello \nnext");
  });
  test("keeps escaped \\%", () => {
    assert.equal(stripComments("100 \\% sure % comment"), "100 \\% sure ");
  });
  test("preserves line structure", () => {
    assert.equal(stripComments("a\n% b\nc").split("\n").length, 3);
  });
});

describe("parseResume: send variant", () => {
  const parsed = parseResume(sendTex, "send", "ResumeSample.tex");
  const bullets = parsed.items.filter((i) => i.kind === "bullet");
  const exp = parsed.items.filter((i) => i.kind === "experience");
  const proj = parsed.items.filter((i) => i.kind === "project");
  const edu = parsed.items.filter((i) => i.kind === "education");
  const skills = parsed.items.filter((i) => i.kind === "skill");
  const summary = parsed.items.filter((i) => i.kind === "summary");
  const contact = parsed.items.filter((i) => i.kind === "contact");

  test("bullet counts: 10 experience + 11 projects + 1 education = 22", () => {
    assert.equal(bullets.length, 22);
  });

  test("entry counts", () => {
    assert.equal(exp.length, 2); // SampleCo, Security Analyst
    assert.equal(proj.length, 5); // Stockalationships, Fovus, TAMUHack, Filen, PC2 Contest Automation
    assert.equal(edu.length, 1); // TAMU BS
  });

  test("commented-out content is excluded", () => {
    const all = bullets.map((b) => b.content ?? "").join("\n");
    assert.ok(!all.includes("Cloudflare Workers"), "commented SampleCo bullet leaked in");
    assert.ok(!all.includes("Kubernetes, Helm"), "commented permissions bullet leaked in");
    assert.ok(!all.includes("Master of Engineering"), "commented education leaked in");
    assert.equal(skills.length, 4, "commented skill lines leaked in");
  });

  test("skills extracted with labels", () => {
    assert.equal(skills.length, 4);
    const labels = skills.map((s) => s.data?.label);
    assert.deepEqual(labels, ["Languages", "Programming Languages", "Frameworks \\& Libraries", "AI Tools \\& Frameworks"]);
  });

  test("summary extracted", () => {
    assert.equal(summary.length, 1);
    assert.ok(summary[0].content!.includes("Software engineer"));
    assert.ok(!summary[0].content!.includes("\\small"));
    assert.ok(!summary[0].content!.includes("\\par"));
  });

  test("contact extracted", () => {
    assert.equal(contact.length, 1);
    const d = contact[0].data as Record<string, unknown>;
    assert.equal(d.name, "Jane Q Sample");
    assert.equal(d.email, "jane.sample@example.com");
    assert.equal(d.phone, "555-010-4321");
    assert.equal(contact[0].location, "Springfield, TX");
    assert.ok((d.links as string[]).some((l) => l.includes("github.com/janesample")));
    assert.ok((d.links as string[]).some((l) => l.includes("linkedin.com/in/janesample")));
  });

  test("experience entries carry args, dates, location", () => {
    const role = exp.find((e) => (e.subtitle ?? "").includes("SampleCo") || (e.title ?? "").includes("SampleCo"));
    assert.ok(role);
    assert.equal(role!.dates, "Jun 2025 -- Present");
    assert.equal(role!.location, "Springfield, TX");
    assert.equal((role!.data!.bulletIds as string[]).length, 7);
    const sec = exp.find((e) => (e.title ?? "").includes("Security Analyst"));
    assert.ok(sec);
    assert.equal((sec!.data!.bulletIds as string[]).length, 3);
  });

  test("project entries carry name, tech, dates", () => {
    const stock = proj.find((p) => p.title === "Stockalationships");
    assert.ok(stock);
    assert.ok((stock!.data!.tech as string[]).includes("Rust"));
    assert.equal(stock!.dates, "Jul 2026 -- Present");
    assert.equal((stock!.data!.bulletIds as string[]).length, 3);
  });

  test("multi-line bullet captured as one item (Fovus)", () => {
    const fovus = proj.find((p) => p.title === "Fovus Challenge");
    assert.ok(fovus);
    const ids = fovus!.data!.bulletIds as string[];
    assert.equal(ids.length, 1);
    const bullet = bullets.find((b) => b.id === ids[0]);
    assert.ok(bullet);
    assert.ok(bullet!.content!.includes("Built a scalable, serverless"));
    assert.ok(bullet!.content!.includes("can automatically start/stop EC2 instances"));
  });

  test("ids are stable across parses", () => {
    const again = parseResume(sendTex, "send", "ResumeSample.tex");
    assert.deepEqual(
      parsed.items.map((i) => i.id),
      again.items.map((i) => i.id),
    );
  });

  test("preamble captured up to \\begin{document}", () => {
    assert.ok(parsed.preamble.includes("\\documentclass"));
    assert.ok(!parsed.preamble.includes("\\begin{document}"));
  });
});

describe("parseResume: general variant", () => {
  const parsed = parseResume(generalTex, "general", "ResumeGeneralSample.tex");
  const bullets = parsed.items.filter((i) => i.kind === "bullet");
  const proj = parsed.items.filter((i) => i.kind === "project");
  const skills = parsed.items.filter((i) => i.kind === "skill");

  test("bullet counts: 10 experience + 11 projects = 21", () => {
    assert.equal(bullets.length, 21);
  });

  test("5 projects including FilenFoto and CJE Dictionary", () => {
    assert.equal(proj.length, 5);
    assert.ok(proj.some((p) => p.title === "FilenFoto"));
    assert.ok(proj.some((p) => p.title === "CJE Dictionary"));
  });

  test("commented-out blocks excluded", () => {
    const all = parsed.items.map((i) => `${i.title ?? ""} ${i.content ?? ""}`).join("\n");
    assert.ok(!all.includes("SkyMobile"), "commented SkyMobile project leaked in");
    assert.ok(!all.includes("BianOS"), "commented BianOS project leaked in");
    assert.ok(!all.includes("E-Motion"), "commented E-Motion experience leaked in");
    assert.ok(!all.includes("Apache Beam"), "commented positions leaked in");
  });

  test("general has no summary section, 2 skill lines", () => {
    assert.equal(parsed.items.filter((i) => i.kind === "summary").length, 0);
    assert.equal(skills.length, 2);
  });

  test("multi-line bullets captured (Filen objective-C bullet)", () => {
    const filen = proj.find((p) => p.title === "Filen");
    assert.ok(filen);
    const ids = filen!.data!.bulletIds as string[];
    assert.equal(ids.length, 2);
    const b = bullets.find((x) => x.id === ids[0]);
    assert.ok(b!.content!.includes("Live Photos and Burst Photos"));
  });

  test("contact has no location for general variant", () => {
    const contact = parsed.items.find((i) => i.kind === "contact");
    assert.ok(contact);
    assert.equal(contact!.location, null);
    const d = contact!.data as Record<string, unknown>;
    assert.equal(d.email, "jane.sample@example.com");
  });
});

describe("variantFromFile", () => {
  test("maps filenames", () => {
    assert.equal(variantFromFile("ResumeSample.tex"), "send");
    assert.equal(variantFromFile("ResumeGeneralSample.tex"), "general");
  });
});
describe("mergeApprovedItems", () => {
  const base = [
    { id: "send:b:abc123", kind: "bullet" as const, variant: "send", content: "Existing bullet" },
  ];
  test("appends DB bullets not already present", () => {
    const out = mergeApprovedItems(base as never, [
      { id: "send:b:prop:new:xyz", kind: "bullet", variant: "send", content: "New approved bullet" },
    ], "test.tex");
    assert.equal(out.length, 2);
    assert.equal(out[1].id, "send:b:prop:new:xyz");
    assert.equal(out[1].content, "New approved bullet");
    assert.equal(out[1].kind, "bullet");
  });
  test("skips duplicates by normalized content", () => {
    const out = mergeApprovedItems(base as never, [
      { id: "send:b:dup:xyz", kind: "bullet", variant: "send", content: "  Existing   bullet  " },
      { id: "send:b:real:xyz", kind: "bullet", variant: "send", content: "Genuinely new" },
    ], "test.tex");
    assert.equal(out.length, 2);
    assert.equal(out[1].id, "send:b:real:xyz");
  });
  test("skips empty content", () => {
    const out = mergeApprovedItems(base as never, [
      { id: "send:b:empty:xyz", kind: "bullet", variant: "send", content: null },
    ], "test.tex");
    assert.equal(out.length, 1);
  });
  test("no additions returns original array reference", () => {
    const out = mergeApprovedItems(base as never, [], "test.tex");
    assert.equal(out, base);
  });
});
