import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { parseLogIssues, parsePdfinfoPages, detectCliches, keywordCoverage, parsePdfFill } from "../src/lib/gates.ts";
import { parseResume } from "../src/lib/latex.ts";

describe("parseLogIssues", () => {
  test("detects LaTeX errors and overfull boxes", () => {
    const log = [
      "This is Tectonic,",
      "! LaTeX Error: Missing \\begin{document}.",
      "Overfull \\hbox (15.5pt too wide) in paragraph at lines 10--12",
      "Overfull \\hbox (3.2pt too wide) in paragraph at lines 20--22",
      "Underfull \\vbox (badness 10000) in paragraph at lines 30--31",
    ].join("\n");
    const result = parseLogIssues(log);
    assert.equal(result.errors.length, 1);
    assert.ok(result.errors[0].includes("Missing"));
    assert.deepEqual(result.overfullPt, [15.5, 3.2]);
  });

  test("clean log yields nothing", () => {
    const result = parseLogIssues("Output written on resume.pdf (1 page, 20000 bytes).");
    assert.equal(result.errors.length, 0);
    assert.equal(result.overfullPt.length, 0);
  });

  test("detects undefined references", () => {
    const log = "LaTeX Warning: Reference 'sec:foo' on page 1 undefined on input line 5.";
    assert.deepEqual(parseLogIssues(log).undefinedRefs, ["sec:foo"]);
  });
});

describe("parsePdfinfoPages", () => {
  test("parses page count", () => {
    assert.equal(parsePdfinfoPages("Title:  x\nPages:  1\nPage size:  612 x 792 pts\n"), 1);
    assert.equal(parsePdfinfoPages("Pages:  2\n"), 2);
    assert.equal(parsePdfinfoPages("garbage"), null);
  });
});

describe("detectCliches", () => {
  test("finds cliché phrases case-insensitively", () => {
    const hits = detectCliches("Passionate about fast-paced teams; I will leverage my skills.");
    assert.ok(hits.includes("passionate about"));
    assert.ok(hits.includes("fast-paced"));
    assert.ok(hits.includes("leverage"));
  });

  test("clean text yields none", () => {
    assert.deepEqual(detectCliches("Built a payment portal processing $30K daily."), []);
  });
});

describe("keywordCoverage", () => {
  test("computes coverage and missing terms", () => {
    const resume = "TypeScript React developer built REST APIs with PostgreSQL.";
    const job = "We need a TypeScript React engineer with REST APIs, Kubernetes, and Kafka experience.";
    const { coverage, missing } = keywordCoverage(resume, job);
    assert.ok(coverage > 0 && coverage < 1);
    assert.ok(missing.includes("kubernetes"));
    assert.ok(missing.includes("kafka"));
  });
});

describe("caps data from parseResume", () => {
  test("synthetic 9-bullet entry exposes bulletIds length for cap checks", () => {
    const tex = [
      "\\documentclass{article}",
      "\\begin{document}",
      "\\begin{center}\\textbf{\\Huge \\scshape Test Person}\\\\\\end{center}",
      "\\section{Experience}",
      "\\resumeSubHeadingListStart",
      "\\resumeSubheading{Engineer}{2020 -- Present}{Acme}{Austin, TX}",
      "\\resumeItemListStart",
      ...Array.from({ length: 9 }, (_, i) => `\\resumeItem{Bullet number ${i}}`),
      "\\resumeItemListEnd",
      "\\resumeSubHeadingListEnd",
      "\\end{document}",
    ].join("\n");
    const parsed = parseResume(tex, "custom", "synthetic.tex");
    const group = parsed.items.find((i) => i.kind === "experience");
    assert.ok(group);
    assert.equal((group!.data!.bulletIds as string[]).length, 9); // > cap of 8 => gate would fail
  });
});

describe("parsePdfFill", () => {
  const bbox = (words: string, height = "792.000000") =>
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"><html><body><page width="612.000000" height="${height}">${words}</page></body></html>`;

  test("finds page height and lowest word", () => {
    const r = parsePdfFill(bbox('<word xMin="56" yMin="70" xMax="120" yMax="82">Sample</word><word xMin="56" yMin="700" xMax="300" yMax="712">Skills</word>'));
    assert.ok(r);
    assert.equal(r!.pageHeight, 792);
    assert.equal(r!.contentBottom, 712);
  });
  test("fill ratio math: 712/792 = 89.9%", () => {
    const r = parsePdfFill(bbox('<word xMin="0" yMin="700" xMax="100" yMax="712">x</word>'));
    assert.ok(r);
    assert.ok(Math.abs(r!.contentBottom / r!.pageHeight - 0.899) < 0.001);
  });
  test("sparse page: low fill", () => {
    const r = parsePdfFill(bbox('<word xMin="0" yMin="100" xMax="100" yMax="500">x</word>'));
    assert.ok(r);
    assert.ok(r!.contentBottom / r!.pageHeight < 0.7);
  });
  test("no words => contentBottom 0", () => {
    const r = parsePdfFill(bbox(""));
    assert.ok(r);
    assert.equal(r!.contentBottom, 0);
  });
  test("unparseable => null", () => {
    assert.equal(parsePdfFill("not xml"), null);
    assert.equal(parsePdfFill('<page width="612" height="0"></page>'), null);
  });
});