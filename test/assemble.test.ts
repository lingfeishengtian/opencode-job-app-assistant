import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseResume, type ParsedItem } from "../src/lib/latex.ts";
import { renderTex, type TailorSelection } from "../src/lib/assemble.ts";

const SRC = join(process.cwd(), "test/fixtures");
const sendTex = readFileSync(join(SRC, "ResumeSample.tex"), "utf8");

function setup() {
  const parsed = parseResume(sendTex, "send", "ResumeSample.tex");
  const byId = new Map(parsed.items.map((i) => [i.id, i]));
  return { parsed, byId };
}

function findEntry(byId: Map<string, ParsedItem>, kind: string, titlePart: string) {
  return [...byId.values()].find(
    (i) => i.kind === kind && ((i.title ?? "").includes(titlePart) || (i.subtitle ?? "").includes(titlePart)),
  );
}

describe("renderTex", () => {
  test("round-trips a selection: rendered tex re-parses to exactly the selected bullets", () => {
    const { parsed, byId } = setup();
    const role = findEntry(byId, "experience", "SampleCo")!;
    const stock = findEntry(byId, "project", "Stockalationships")!;
    const skills = [...byId.values()].filter((i) => i.kind === "skill");

    const selection: TailorSelection = {
      base: "send",
      includeSummary: true,
      experiences: [{ entryId: role.id, bulletIds: (role.data!.bulletIds as string[]).slice(0, 3) }],
      projects: [{ entryId: stock.id, bulletIds: stock.data!.bulletIds as string[] }],
      education: [],
      skills: skills.map((s) => s.id),
    };

    const tex = renderTex(parsed, byId, selection);
    const reparsed = parseResume(tex, "custom", "tailored.tex");
    const bullets = reparsed.items.filter((i) => i.kind === "bullet");

    // 3 role bullets + 3 stockalationships bullets = 6 (compare content hashes; re-parse uses the "custom" variant prefix)
    assert.equal(bullets.length, 6);
    const selected = [
      ...(role.data!.bulletIds as string[]).slice(0, 3),
      ...(stock.data!.bulletIds as string[]),
    ];
    assert.deepEqual(
      bullets.map((b) => b.id.split(":").pop()),
      selected.map((id) => id.split(":").pop()),
    );
  });

  test("section order is canonical: Summary, Experience, Projects, Skills", () => {
    const { parsed, byId } = setup();
    const role = findEntry(byId, "experience", "SampleCo")!;
    const edu = [...byId.values()].find((i) => i.kind === "education")!;
    const skills = [...byId.values()].filter((i) => i.kind === "skill");
    const selection: TailorSelection = {
      base: "send",
      includeSummary: true,
      experiences: [{ entryId: role.id, bulletIds: [] }],
      projects: [],
      education: [{ entryId: edu.id, bulletIds: edu.data!.bulletIds as string[] }],
      skills: skills.map((s) => s.id),
    };
    const tex = renderTex(parsed, byId, selection);
    const order = [...tex.matchAll(/\\section\{([^}]+)\}/g)].map((m) => m[1]);
    assert.deepEqual(order, ["Professional Summary", "Experience", "Education", "Skills"]);
  });

  test("preamble is preserved byte-for-byte and header included", () => {
    const { parsed, byId } = setup();
    const selection: TailorSelection = {
      base: "send",
      includeSummary: false,
      experiences: [],
      projects: [],
      education: [],
      skills: [],
    };
    const tex = renderTex(parsed, byId, selection);
    assert.ok(tex.startsWith(parsed.preamble.trimEnd()));
    assert.ok(tex.includes("\\begin{center}"));
    assert.ok(tex.includes("Jane Q Sample"));
    assert.ok(tex.includes("\\end{document}"));
  });

  test("summary wrapped in {\\small ...\\par}", () => {
    const { parsed, byId } = setup();
    const selection: TailorSelection = {
      base: "send",
      includeSummary: true,
      experiences: [],
      projects: [],
      education: [],
      skills: [],
    };
    const tex = renderTex(parsed, byId, selection);
    assert.ok(/\\section\{Professional Summary\}\s*\n\s*\{\\small .+\\par\}/.test(tex));
  });

  test("unknown entry id throws", () => {
    const { parsed, byId } = setup();
    const selection: TailorSelection = {
      base: "send",
      includeSummary: false,
      experiences: [{ entryId: "nope", bulletIds: [] }],
      projects: [],
      education: [],
      skills: [],
    };
    assert.throws(() => renderTex(parsed, byId, selection), /Unknown entry id: nope/);
  });

  test("unknown bullet id throws", () => {
    const { parsed, byId } = setup();
    const role = findEntry(byId, "experience", "SampleCo")!;
    const selection: TailorSelection = {
      base: "send",
      includeSummary: false,
      experiences: [{ entryId: role.id, bulletIds: ["fake-bullet"] }],
      projects: [],
      education: [],
      skills: [],
    };
    assert.throws(() => renderTex(parsed, byId, selection), /Unknown bullet id: fake-bullet/);
  });

  test("base mismatch throws", () => {
    const { parsed, byId } = setup();
    const selection: TailorSelection = {
      base: "general",
      includeSummary: false,
      experiences: [],
      projects: [],
      education: [],
      skills: [],
    };
    assert.throws(() => renderTex(parsed, byId, selection), /does not match parsed base/);
  });

  test("deterministic: same selection => identical output", () => {
    const { parsed, byId } = setup();
    const role = findEntry(byId, "experience", "SampleCo")!;
    const selection: TailorSelection = {
      base: "send",
      includeSummary: true,
      experiences: [{ entryId: role.id, bulletIds: role.data!.bulletIds as string[] }],
      projects: [],
      education: [],
      skills: [],
    };
    assert.equal(renderTex(parsed, byId, selection), renderTex(parsed, byId, selection));
  });
});