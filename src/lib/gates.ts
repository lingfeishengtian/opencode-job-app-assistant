import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizeText } from "./util.ts";
import { parseResume } from "./latex.ts";
import { pdfInfo, pdfText, pdfBBoxXml } from "./compile.ts";

/**
 * Deterministic resume gates. Every check is a pure function of inputs;
 * runGates orchestrates parsing + poppler tools.
 */

export interface GateOptions {
  maxPages?: number; // default 1 (hard)
  maxOverfullPt?: number; // default 10
  maxBulletsPerEntry?: number; // default 8
  maxProjects?: number; // default 5
  maxTotalBullets?: number; // default 30
  basePreamble?: string; // if given, generated preamble must match byte-for-byte
  requireName?: string;
  requireEmail?: string;
  requirePhone?: string;
  jobText?: string; // enables keyword coverage (warning)
  approvedBullets?: Set<string>; // normalized bullet contents (enables truth guard)
  cliches?: string[];
  minFillRatio?: number; // default 0.75 — page-fill gate threshold (warning)
}

export interface GateResult {
  gate: string;
  pass: boolean;
  severity: "error" | "warning";
  detail: string;
}

export const DEFAULT_CLICHES = [
  "passionate about",
  "fast-paced",
  "leverage",
  "think outside the box",
  "go-getter",
  "team player",
  "synergy",
  "hit the ground running",
  "detail-oriented",
  "proven track record",
  "thrilled",
  "excited about the opportunity",
  "results-driven",
  "self-starter",
];

const STOPWORDS = new Set(
  ("the a an and or of to in for with your you our we is are be able ability experience work working " +
    "years year strong good great using use used new including include including plus etc all any " +
    "who what how have has had this that they their them will would can could should must own " +
    "job role position company team teams candidate applicants application apply responsibilities " +
    "requirements qualifications preferred required skills skill knowledge understanding familiar " +
    "comfortable excellent excellent excellent opportunities opportunity environment career growth " +
    "benefits salary competitive equal employer eeoeEOE").split(" "),
);

export function parseLogIssues(logText: string): { errors: string[]; overfullPt: number[]; undefinedRefs: string[] } {
  const errors: string[] = [];
  const undefinedRefs: string[] = [];
  for (const line of logText.split("\n")) {
    if (/^!/ .test(line) || /^Fatal error/gm.test(line)) errors.push(line.trim());
    const ref = /LaTeX Warning: Reference '([^']+)' on page \d+ undefined/.exec(line);
    if (ref) undefinedRefs.push(ref[1]);
  }
  const overfullPt = [...logText.matchAll(/Overfull \\hbox \(([\d.]+)pt too wide\)/g)].map((m) => parseFloat(m[1]));
  return { errors, overfullPt, undefinedRefs };
}

export function parsePdfinfoPages(infoText: string): number | null {
  const m = /^Pages:\s+(\d+)/m.exec(infoText);
  return m ? parseInt(m[1], 10) : null;
}

export function detectCliches(text: string, cliches: string[] = DEFAULT_CLICHES): string[] {
  const lower = text.toLowerCase();
  return cliches.filter((c) => lower.includes(c.toLowerCase()));
}

/**
 * Parse `pdftotext -bbox` XHTML for page 1: returns page height and the bottom
 * edge of the lowest text (points, y measured from the top). Null if unparseable.
 */
export function parsePdfFill(xml: string): { pageHeight: number; contentBottom: number } | null {
  const page = /<page[^>]*\bheight="([\d.]+)"[^>]*>([\s\S]*?)<\/page>/.exec(xml);
  if (!page) return null;
  const pageHeight = parseFloat(page[1]);
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) return null;
  let contentBottom = 0;
  for (const m of page[2].matchAll(/<word[^>]*\byMax="([\d.]+)"/g)) {
    const y = parseFloat(m[1]);
    if (Number.isFinite(y)) contentBottom = Math.max(contentBottom, y);
  }
  return { pageHeight, contentBottom };
}

/** Fraction of notable job-posting terms present in the resume text (0..1) + missing list. */
export function keywordCoverage(resumeText: string, jobText: string, topN = 40): { coverage: number; missing: string[] } {
  const resumeLower = resumeText.toLowerCase();
  const tokens = [...new Set(
    jobText
      .toLowerCase()
      .split(/[^a-z0-9+#.-]+/)
      .filter((t) => t.length > 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t)),
  )];
  const sampled = tokens.slice(0, topN * 3);
  const found = sampled.filter((t) => resumeLower.includes(t));
  const missing = sampled.filter((t) => !resumeLower.includes(t)).slice(0, 12);
  const coverage = sampled.length ? found.length / sampled.length : 1;
  return { coverage, missing };
}

export interface GatesInput {
  texPath: string;
  pdfPath: string;
  logPath: string;
  opts?: GateOptions;
}

export async function runGates(input: GatesInput): Promise<GateResult[]> {
  const opts: GateOptions = input.opts ?? {};
  const maxPages = opts.maxPages ?? 1;
  const maxOverfullPt = opts.maxOverfullPt ?? 10;
  const maxBulletsPerEntry = opts.maxBulletsPerEntry ?? 8;
  const maxProjects = opts.maxProjects ?? 5;
  const maxTotalBullets = opts.maxTotalBullets ?? 30;

  const results: GateResult[] = [];
  const add = (gate: string, pass: boolean, severity: "error" | "warning", detail: string) =>
    results.push({ gate, pass, severity, detail });

  const texText = readFileSync(resolve(input.texPath), "utf8");
  const logText = readFileSync(resolve(input.logPath), "utf8");
  const parsed = parseResume(texText, "custom", input.texPath);
  const bullets = parsed.items.filter((i) => i.kind === "bullet");
  const groups = parsed.items.filter((i) => i.kind === "experience" || i.kind === "project" || i.kind === "education");
  const bulletText = bullets.map((b) => b.content ?? "").join("\n");

  // 1. Compile cleanliness
  const log = parseLogIssues(logText);
  add(
    "compile-clean",
    log.errors.length === 0,
    "error",
    log.errors.length ? `LaTeX errors: ${log.errors.slice(0, 3).join(" | ")}` : "no LaTeX errors in log",
  );

  // 2. Overfull boxes
  const maxOver = log.overfullPt.length ? Math.max(...log.overfullPt) : 0;
  add(
    "no-overflow",
    maxOver <= maxOverfullPt,
    "error",
    `max overfull hbox ${maxOver}pt (limit ${maxOverfullPt}pt)`,
  );

  // 3. Page count
  const info = await pdfInfo(input.pdfPath);
  const pages = parsePdfinfoPages(info);
  add(
    "page-count",
    pages !== null && pages <= maxPages,
    "error",
    pages === null ? "could not read page count" : `${pages} page(s) (limit ${maxPages})`,
  );

  // 4. Truth guard
  if (opts.approvedBullets) {
    const unapproved = bullets
      .map((b) => normalizeText(b.content ?? ""))
      .filter((c) => c && !opts.approvedBullets!.has(c));
    add(
      "truth-guard",
      unapproved.length === 0,
      "error",
      unapproved.length
        ? `${unapproved.length} bullet(s) not in approved library: ${unapproved.slice(0, 2).map((u) => u.slice(0, 60)).join(" | ")}`
        : `all ${bullets.length} bullets match approved library`,
    );
  }

  // 5. Caps
  const perEntry = groups
    .map((g) => ((g.data?.bulletIds as string[] | undefined)?.length ?? 0))
    .filter((n) => n > maxBulletsPerEntry);
  const projectCount = groups.filter((g) => g.kind === "project").length;
  const capProblems: string[] = [];
  if (perEntry.length) capProblems.push(`${perEntry.length} entr(y/ies) exceed ${maxBulletsPerEntry} bullets`);
  if (projectCount > maxProjects) capProblems.push(`${projectCount} projects > cap ${maxProjects}`);
  if (bullets.length > maxTotalBullets) capProblems.push(`${bullets.length} total bullets > cap ${maxTotalBullets}`);
  add("caps", capProblems.length === 0, "error", capProblems.length ? capProblems.join("; ") : "within caps");

  // 6. Layout integrity
  const bodyStart = texText.indexOf("\\begin{document}");
  const body = bodyStart === -1 ? texText : texText.slice(bodyStart);
  const shrink = /\\(scriptsize|tiny|footnotesize)\b/.test(body);
  const preambleOk = opts.basePreamble === undefined || texText.slice(0, bodyStart).trimEnd() === opts.basePreamble.trimEnd();
  add(
    "layout-integrity",
    !shrink && preambleOk,
    "error",
    shrink ? "body contains font-shrink hacks" : preambleOk ? "no shrink hacks; preamble matches base template" : "preamble differs from base template",
  );

  // 7. Required structure
  const hasWork = groups.some((g) => g.kind === "experience" || g.kind === "project");
  const hasSkills = parsed.items.some((i) => i.kind === "skill");
  const hasHeader = parsed.items.some((i) => i.kind === "contact");
  add(
    "structure",
    hasWork && hasSkills && hasHeader,
    "error",
    `header:${hasHeader ? "ok" : "missing"} work:${hasWork ? "ok" : "missing"} skills:${hasSkills ? "ok" : "missing"}`,
  );

  // 8. ATS-safety
  const atsUnicode = /\\pdfgentounicode=1/.test(texText);
  const text = await pdfText(input.pdfPath);
  const hasEmail = opts.requireEmail ? text.includes(opts.requireEmail) : text.includes("@");
  const hasPhone = opts.requirePhone ? text.includes(opts.requirePhone) : /\d{3}[-.\s]?\d{3}[-.\s]?\d{4}/.test(text);
  const hasName = opts.requireName
    ? opts.requireName.toLowerCase().split(/\s+/).every((w) => text.toLowerCase().includes(w))
    : true;
  add(
    "ats-safe",
    atsUnicode && hasEmail && hasPhone && hasName,
    "error",
    `gentounicode:${atsUnicode ? "ok" : "missing"} email:${hasEmail ? "ok" : "missing"} phone:${hasPhone ? "ok" : "missing"}${opts.requireName ? ` name:${hasName ? "ok" : "missing"}` : ""}`,
  );

  // 9. AI-cliché filter (warning)
  const cliches = detectCliches(bulletText, opts.cliches);
  add("cliches", cliches.length === 0, "warning", cliches.length ? `found: ${cliches.join(", ")}` : "no cliché phrases");

  // 10. Keyword coverage (warning, only when job text given)
  if (opts.jobText) {
    const { coverage, missing } = keywordCoverage(text, opts.jobText);
    add(
      "keyword-coverage",
      coverage >= 0.5,
      "warning",
      `${Math.round(coverage * 100)}% of notable posting terms present; missing e.g.: ${missing.slice(0, 6).join(", ") || "none"}`,
    );
  }

  // 11. Page fill (warning): content should reach near the bottom of the page,
  //     not leave a large empty region.
  const bboxXml = await pdfBBoxXml(input.pdfPath);
  const fill = bboxXml ? parsePdfFill(bboxXml) : null;
  if (fill) {
    const ratio = fill.contentBottom / fill.pageHeight;
    const minFill = opts.minFillRatio ?? 0.75;
    add(
      "page-fill",
      ratio >= minFill,
      "warning",
      ratio >= minFill
        ? `content reaches ${Math.round(ratio * 100)}% of page height`
        : `content reaches only ${Math.round(ratio * 100)}% of page height — add more approved content (target >= ${Math.round(minFill * 100)}%)`,
    );
  }

  return results;
}

export function gateSummary(results: GateResult[]): { pass: boolean; errors: number; warnings: number } {
  return {
    pass: results.every((r) => r.pass || r.severity === "warning"),
    errors: results.filter((r) => !r.pass && r.severity === "error").length,
    warnings: results.filter((r) => !r.pass && r.severity === "warning").length,
  };
}