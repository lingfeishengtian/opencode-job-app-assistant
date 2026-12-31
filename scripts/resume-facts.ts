#!/usr/bin/env node
/**
 * resume-facts.ts — parse the resume .tex into structured JSON facts.
 *
 * Why: form-fill Step 0 needs a COMPLETE fact map (degrees WITH GPA/honors, every
 * bullet, every skill) — heading-level extraction missed "GPA: 3.9; Summa Cum
 * Laude" because it lives in a bullet under Education. This script makes the full
 * extraction deterministic and reusable (tailor selections, Workday rows, ATS forms).
 *
 * Usage:
 *   node scripts/resume-facts.ts [--tex resume-src/send.tex] [--out data/resume-facts.json]
 *
 * Parses: header (name/contact/links), summary, experience, projects (name/tech/awards),
 * education (school/degree/dates/details incl. GPA), skills (label -> values).
 * Full-line LaTeX comments (%) are stripped; bullets are brace-matched (multi-line safe).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const val = (flag: string, dflt: string): string => {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] ? args[i + 1] : dflt;
};
const texPath = val("--tex", "resume-src/send.tex");
const outPath = val("--out", "data/resume-facts.json");

// ---------- helpers ----------

function stripComments(src: string): string {
  return src
    .split("\n")
    .map((line) => (/^\s*%/.test(line) ? "" : line))
    .join("\n");
}

function unescape(s: string): string {
  return s
    .replace(/\\textsuperscript\{(\d+)\}/g, "$1")
    .replace(/\\emph\{([^}]*)\}/g, "$1")
    .replace(/\\textbf\{([^}]*)\}/g, "$1")
    .replace(/\\underline\{([^}]*)\}/g, "$1")
    .replace(/\$\\sim\$/g, "~")
    .replace(/\\\$/g, "$")
    .replace(/\\&/g, "&")
    .replace(/\\%/g, "%")
    .replace(/\\_/g, "_")
    .replace(/\\'/g, "'")
    .replace(/\$\|\$/g, "|")
    .replace(/\\\\/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Read a {...} group starting exactly at src[start] === "{"; brace-depth matching, multi-line safe. */
function readBraced(src: string, start: number): { content: string; end: number } {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return { content: src.slice(start + 1, i), end: i };
    }
  }
  throw new Error(`unbalanced braces at offset ${start}`);
}

/** After `from`, collect the next `count` braced groups (skipping whitespace between). */
function readGroups(src: string, from: number, count: number): { groups: string[]; end: number } {
  const groups: string[] = [];
  let i = from;
  for (let n = 0; n < count; n++) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] !== "{") break;
    const { content, end } = readBraced(src, i);
    groups.push(content);
    i = end + 1;
  }
  return { groups, end: i };
}

/** Collect \resumeItem{...} bullets between listStart and listEnd within `section`. */
function bullets(src: string, listStart: number, listEnd: number): string[] {
  const out: string[] = [];
  let i = listStart;
  while (i < listEnd) {
    // search ONLY up to listEnd — a match beyond it belongs to the next entry
    const m = /\\resumeItem\{/.exec(src.slice(i, listEnd));
    if (!m) break;
    const at = i + m.index + "\\resumeItem".length;
    const { content, end } = readBraced(src, at);
    out.push(unescape(content));
    i = end + 1;
  }
  return out;
}

function sectionSlice(src: string, title: string): { text: string; start: number; end: number } | null {
  const re = new RegExp(`\\\\section\\{${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\}`);
  const m = re.exec(src);
  if (!m) return null;
  const start = m.index + m[0].length;
  const next = /\\section\{/.exec(src.slice(start));
  return { text: src.slice(start, start + (next ? next.index : src.length - start)), start, end: start + (next ? next.index : src.length - start) };
}

// ---------- parse ----------

const raw = readFileSync(texPath, "utf8");
const src = stripComments(raw);
const facts: Record<string, unknown> = {
  generatedAt: new Date().toISOString(),
  source: texPath,
};

// Header: name + contact segments
const nameMatch = /\\textbf\{\\Huge \\scshape ([^}]+)\}/.exec(src);
if (nameMatch) facts.name = unescape(nameMatch[1]);
const center = /\\begin\{center\}([\s\S]*?)\\end\{center\}/.exec(src);
if (center) {
  const contact: Record<string, string> = {};
  for (const seg of center[1].split("$|$")) {
    const t = seg.trim();
    if (!t) continue;
    const mailto = /\\href\{mailto:([^}]+)\}/.exec(t);
    if (mailto) { contact.email = mailto[1]; continue; }
    const href = /\\href\{([^}]+)\}/.exec(t);
    if (href) {
      const url = href[1];
      if (/github\.com/i.test(url)) contact.github = url;
      else if (/linkedin\.com/i.test(url)) contact.linkedin = url;
      else contact.website = url;
      continue;
    }
    if (/^\+?[\d()-]{9,}$/.test(t.replace(/\\small/, "").trim())) { contact.phone = t.replace(/\\small/, "").trim(); continue; }
    // location: last non-empty line of the segment (first segment carries the name line + \vspace)
    const lines = t.split("\n").map((l) => l.replace(/\\small/, "").trim()).filter(Boolean);
    const loc = lines[lines.length - 1] || "";
    if (loc && !/^\d+$/.test(loc)) contact.location = loc;
  }
  facts.contact = contact;
}

// Summary
const summarySec = sectionSlice(src, "Professional Summary");
if (summarySec) {
  const m = /\{\\small ([\s\S]*?)\\par\}/.exec(summarySec.text);
  if (m) facts.summary = unescape(m[1]);
}

// Experience: \resumeSubheading {title}{dates} {company}{location} + bullets
function parseSubheadingEntries(sectionText: string, base: number): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = [];
  let i = 0;
  while (true) {
    const m = /\\resumeSubheading\b/.exec(sectionText.slice(i));
    if (!m) break;
    const at = i + m.index + "\\resumeSubheading".length;
    const { groups, end } = readGroups(sectionText, at, 4);
    if (groups.length < 2) { i = end; continue; }
    const listStartM = /\\resumeItemListStart/.exec(sectionText.slice(end));
    let bulletsOut: string[] = [];
    let afterList = end;
    if (listStartM) {
      const listEndM = /\\resumeItemListEnd/.exec(sectionText.slice(end + listStartM.index));
      if (listEndM) {
        bulletsOut = bullets(sectionText, end + listStartM.index + "\\resumeItemListStart".length, end + listStartM.index + listEndM.index);
        afterList = end + listStartM.index + listEndM.index + "\\resumeItemListEnd".length;
      }
    }
    entries.push({ groups: groups.map(unescape), bullets: bulletsOut });
    i = afterList;
  }
  return entries;
}

const expSec = sectionSlice(src, "Experience");
if (expSec) {
  facts.experience = parseSubheadingEntries(expSec.text, expSec.start).map((e) => {
    const [title, dates, company, location] = e.groups as string[];
    return { title, dates, company, location, bullets: e.bullets };
  });
}

// Projects: \resumeProjectHeading {content}{dates} + bullets; content splits on | into name/tech/awards
const projSec = sectionSlice(src, "Projects");
if (projSec) {
  const projects: Record<string, unknown>[] = [];
  let i = 0;
  while (true) {
    const m = /\\resumeProjectHeading\b/.exec(projSec.text.slice(i));
    if (!m) break;
    const at = i + m.index + "\\resumeProjectHeading".length;
    const { groups, end } = readGroups(projSec.text, at, 2);
    if (groups.length < 2) { i = end; continue; }
    const segments = groups[0].split("$|$").map((s) => unescape(s));
    const name = segments[0] || "";
    const awards: string[] = [];
    const tech: string[] = [];
    for (const seg of segments.slice(1)) {
      if (/place|award|prize|honorable|finalist/i.test(seg)) awards.push(seg);
      else tech.push(...seg.split(/\s*,\s*/).filter(Boolean));
    }
    const listStartM = /\\resumeItemListStart/.exec(projSec.text.slice(end));
    let bulletsOut: string[] = [];
    let afterList = end;
    if (listStartM) {
      const listEndM = /\\resumeItemListEnd/.exec(projSec.text.slice(end + listStartM.index));
      if (listEndM) {
        bulletsOut = bullets(projSec.text, end + listStartM.index + "\\resumeItemListStart".length, end + listStartM.index + listEndM.index);
        afterList = end + listStartM.index + listEndM.index + "\\resumeItemListEnd".length;
      }
    }
    projects.push({ name, tech, awards, dates: unescape(groups[1]), bullets: bulletsOut });
    i = afterList;
  }
  facts.projects = projects;
}

// Education: \resumeSubheading {school | location}{dates} {degree}{extra} + details (GPA/honors)
const eduSec = sectionSlice(src, "Education");
if (eduSec) {
  facts.education = parseSubheadingEntries(eduSec.text, eduSec.start).map((e) => {
    const [schoolLoc, dates, degree, extra] = e.groups as string[];
    const [school, location] = (schoolLoc || "").split("|").map((s) => s.trim());
    return { school, location, dates, degree, extra: extra || "", details: e.bullets };
  });
}

// Skills: \textbf{Label}{: v1, v2, ...}
const skillSec = sectionSlice(src, "Skills");
if (skillSec) {
  const skills: Record<string, string[]> = {};
  const re = /\\textbf\{([^}]*)\}\{:\s*([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(skillSec.text))) {
    skills[unescape(m[1])] = m[2].split(/\s*,\s*/).filter(Boolean);
  }
  facts.skills = skills;
}

// ---------- write + report ----------

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(facts, null, 2) + "\n");

const f = facts as {
  name?: string; contact?: Record<string, string>; summary?: string;
  experience?: { title: string; company: string; bullets: string[] }[];
  projects?: { name: string; tech: string[]; bullets: string[] }[];
  education?: { school: string; degree: string; details: string[] }[];
  skills?: Record<string, string[]>;
};
console.log(`wrote ${outPath}`);
console.log(`name: ${f.name || "?"} | contact: ${JSON.stringify(f.contact || {})}`);
console.log(`experience: ${(f.experience || []).length} entries — ${(f.experience || []).map((e) => `${e.company} (${e.bullets.length} bullets)`).join(", ")}`);
console.log(`projects: ${(f.projects || []).length} — ${(f.projects || []).map((p) => p.name).join(", ")}`);
console.log(`education: ${(f.education || []).length} — ${(f.education || []).map((e) => `${e.school}: ${e.degree} [${e.details.join("; ")}]`).join(", ")}`);
console.log(`skills: ${Object.entries(f.skills || {}).map(([k, v]) => `${k} (${v.length})`).join(", ")}`);
// Sanity checks a human would want:
const gpa = (f.education || []).some((e) => e.details.some((d) => /GPA/i.test(d)));
console.log(`check: GPA captured in education details: ${gpa ? "YES" : "NO — investigate"}`);
