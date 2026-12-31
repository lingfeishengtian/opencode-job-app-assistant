import { normalizeText, hash8 } from "./util.ts";

/**
 * LaTeX resume parser: extracts the structured content library from a resume .tex
 * built on the Sourabh Bajaj-style template (\resumeItem, \resumeSubheading,
 * \resumeProjectHeading). Commented-out content is ignored.
 */

export type ItemKind =
  | "summary"
  | "experience"
  | "project"
  | "education"
  | "skill"
  | "bullet"
  | "contact";

export interface ParsedItem {
  id: string;
  kind: ItemKind;
  variant: string; // "send" | "general" | "custom"
  sourceFile: string;
  title: string | null;
  subtitle: string | null;
  dates: string | null;
  location: string | null;
  content: string | null;
  data: Record<string, unknown> | null;
}

export interface ParsedResume {
  variant: string;
  sourceFile: string;
  preamble: string; // everything before \begin{document}
  items: ParsedItem[];
}

/**
 * Append approved DB-sourced items (e.g. proposed-and-approved bullets) that are
 * not already present in the parsed set, matched by normalized content. This lets
 * tailor selections reference library ids that only exist in the database.
 */
export function mergeApprovedItems(
  items: ParsedItem[],
  dbItems: Array<Pick<ParsedItem, "id" | "kind" | "variant" | "content">>,
  sourceFile: string,
): ParsedItem[] {
  const seen = new Set(items.map((i) => normalizeText(i.content ?? "")).filter(Boolean));
  const additions: ParsedItem[] = [];
  for (const d of dbItems) {
    const key = normalizeText(d.content ?? "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    additions.push({
      id: d.id,
      kind: d.kind,
      variant: d.variant,
      sourceFile,
      title: null,
      subtitle: null,
      dates: null,
      location: null,
      content: d.content,
      data: null,
    });
  }
  return additions.length ? [...items, ...additions] : items;
}

const MACRO_ARG_COUNTS: Record<string, number[]> = {
  resumeSubheading: [4, 3, 2],
  resumeProjectHeading: [2],
  resumeItem: [1],
  textbf: [2],
};

/** Remove TeX comments (unescaped % to end of line), preserving line structure. */
export function stripComments(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      out += text.slice(i, i + 2);
      i++;
      continue;
    }
    if (ch === "%") {
      while (i < text.length && text[i] !== "\n") i++;
      if (i < text.length) out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

/** Given the index of an opening "{", return the index of its matching "}". -1 if unbalanced. */
function matchBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

interface MacroMatch {
  macro: string;
  args: string[];
  start: number; // index of the backslash
  end: number; // index just past the last argument
}

/** Find the next recognized macro (with parseable args) at or after `from`. */
function findNextMacro(text: string, from: number): MacroMatch | null {
  for (let i = from; i < text.length; i++) {
    if (text[i] !== "\\") continue;
    const m = /^\\([a-zA-Z]+)/.exec(text.slice(i));
    if (!m) {
      i++;
      continue;
    }
    const counts = MACRO_ARG_COUNTS[m[1]];
    if (!counts) {
      i += m[0].length - 1;
      continue;
    }
    for (const count of counts) {
      const args: string[] = [];
      let j = i + m[0].length;
      let ok = true;
      for (let a = 0; a < count; a++) {
        while (j < text.length && /\s/.test(text[j])) j++;
        if (text[j] !== "{") {
          ok = false;
          break;
        }
        const close = matchBrace(text, j);
        if (close === -1) {
          ok = false;
          break;
        }
        args.push(text.slice(j + 1, close));
        j = close + 1;
      }
      if (ok) return { macro: m[1], args, start: i, end: j };
    }
    i += m[0].length - 1;
  }
  return null;
}

interface Section {
  title: string;
  content: string;
}

function splitSections(body: string): Section[] {
  const marks: Array<{ title: string; start: number; contentStart: number }> = [];
  const re = /\\section\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(body, open);
    if (close === -1) continue;
    marks.push({ title: body.slice(open + 1, close), start: m.index, contentStart: close + 1 });
  }
  const out: Section[] = [];
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1].start : body.length;
    out.push({ title: marks[i].title, content: body.slice(marks[i].contentStart, end) });
  }
  return out;
}

function sectionKind(title: string): ItemKind | null {
  const t = title.trim().toLowerCase();
  if (t === "professional summary" || t === "summary") return "summary";
  if (t === "experience" || t === "work experience") return "experience";
  if (t === "projects") return "project";
  if (t === "education") return "education";
  if (t === "skills" || t === "technical skills") return "skill";
  return null;
}

const DATE_RE = /(--|–|—|Present|20\d{2}|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i;
const LOCATION_RE = /[A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+)*,\s*[A-Z]{2}/;

function makeId(base: string, used: Set<string>): string {
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  used.add(id);
  return id;
}

function classifySubheadingArgs(args: string[]): {
  title: string;
  subtitle: string | null;
  dates: string | null;
  location: string | null;
} {
  const title = args[0]?.trim() ?? "";
  let dates: string | null = null;
  let location: string | null = null;
  const rest: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const a = args[i]?.trim() ?? "";
    if (!a) continue;
    if (!dates && DATE_RE.test(a)) {
      dates = a;
      continue;
    }
    if (!location && LOCATION_RE.test(a)) {
      location = a;
      continue;
    }
    rest.push(a);
  }
  return { title, subtitle: rest.length ? rest.join(" | ") : null, dates, location };
}

function parseContact(body: string, variant: string, sourceFile: string): ParsedItem | null {
  const center = /\\begin\{center\}([\s\S]*?)\\end\{center\}/.exec(body);
  if (!center) return null;
  const raw = center[1].trim();
  const name = /\\scshape\s*([^}\\]+)/.exec(raw)?.[1]?.trim() ?? null;
  const email = /mailto:([^}]+)/.exec(raw)?.[1] ?? null;
  const phone = /\d{3}-\d{3}-\d{4}/.exec(raw)?.[0] ?? null;
  const links = [...raw.matchAll(/\\href\{(https?:\/\/[^}]+)\}/g)].map((m) => m[1]);
  let location: string | null = null;
  for (const part of raw.split(/\$\|\$/)) {
    const p = part.trim();
    if (!p || p.includes("mailto") || /\d{3}-\d{3}-\d{4}/.test(p) || p.startsWith("\\href")) continue;
    const m = LOCATION_RE.exec(p);
    if (m) {
      location = m[0];
      break;
    }
  }
  return {
    id: `${variant}:contact`,
    kind: "contact",
    variant,
    sourceFile,
    title: name,
    subtitle: null,
    dates: null,
    location,
    content: null,
    data: { name, email, phone, links, raw },
  };
}

/**
 * Parse a resume .tex file into library items.
 * Groups (experience/project/education) carry `data.args` (verbatim macro args)
 * and `data.bulletIds` (ordered bullet item ids).
 */
export function parseResume(texText: string, variant: string, sourceFile: string): ParsedResume {
  const stripped = stripComments(texText);
  const docStart = stripped.indexOf("\\begin{document}");
  const docEnd = stripped.indexOf("\\end{document}");
  const preamble = docStart === -1 ? stripped : stripped.slice(0, docStart);
  const bodyStart = docStart === -1 ? 0 : docStart + "\\begin{document}".length;
  const body = docEnd === -1 ? stripped.slice(bodyStart) : stripped.slice(bodyStart, docEnd);

  const items: ParsedItem[] = [];
  const used = new Set<string>();

  const contact = parseContact(body, variant, sourceFile);
  if (contact) items.push(contact);

  for (const section of splitSections(body)) {
    const kind = sectionKind(section.title);
    if (!kind) continue;
    parseSection(section, kind, variant, sourceFile, items, used);
  }

  return { variant, sourceFile, preamble, items };
}

function parseSection(
  section: Section,
  kind: ItemKind,
  variant: string,
  sourceFile: string,
  items: ParsedItem[],
  used: Set<string>,
): void {
  const content = section.content;
  let pos = 0;
  let currentGroup: ParsedItem | null = null;
  let textAcc = "";

  const flushText = (): void => {
    if (kind !== "summary") {
      textAcc = "";
      return;
    }
    const cleaned = normalizeText(
      textAcc
        .replace(/\\small/g, "")
        .replace(/\\par/g, "")
        .replace(/[{}]/g, ""),
    );
    textAcc = "";
    if (cleaned) {
      items.push({
        id: makeId(`${variant}:summary:${hash8(cleaned)}`, used),
        kind: "summary",
        variant,
        sourceFile,
        title: null,
        subtitle: null,
        dates: null,
        location: null,
        content: cleaned,
        data: null,
      });
    }
  };

  while (pos < content.length) {
    const found = findNextMacro(content, pos);
    if (!found) {
      textAcc += content.slice(pos);
      break;
    }
    textAcc += content.slice(pos, found.start);
    pos = found.end;

    switch (found.macro) {
      case "resumeSubheading": {
        flushText();
        const cls = classifySubheadingArgs(found.args);
        const groupKind: ItemKind = kind === "education" ? "education" : "experience";
        const group: ParsedItem = {
          id: makeId(`${variant}:g:${hash8(found.args.join("\u0001"))}`, used),
          kind: groupKind,
          variant,
          sourceFile,
          title: cls.title || null,
          subtitle: cls.subtitle,
          dates: cls.dates,
          location: cls.location,
          content: null,
          data: { args: found.args, bulletIds: [] },
        };
        items.push(group);
        currentGroup = group;
        break;
      }
      case "resumeProjectHeading": {
        flushText();
        const [headingRaw, datesRaw] = found.args;
        const name = /\\textbf\{([^}]*)\}/.exec(headingRaw)?.[1]?.trim() ?? normalizeText(headingRaw);
        const tech = [...headingRaw.matchAll(/\\emph\{([^}]*)\}/g)].flatMap((m) =>
          m[1]
            .split(/\s*,\s*/)
            .map((t) => t.trim())
            .filter(Boolean),
        );
        const group: ParsedItem = {
          id: makeId(`${variant}:g:${hash8(found.args.join("\u0001"))}`, used),
          kind: "project",
          variant,
          sourceFile,
          title: name || null,
          subtitle: tech.length ? tech.join(", ") : null,
          dates: datesRaw?.trim() || null,
          location: null,
          content: null,
          data: { args: found.args, bulletIds: [], name, tech },
        };
        items.push(group);
        currentGroup = group;
        break;
      }
      case "resumeItem": {
        const raw = found.args[0];
        const bullet: ParsedItem = {
          id: makeId(`${variant}:b:${hash8(normalizeText(raw))}`, used),
          kind: "bullet",
          variant,
          sourceFile,
          title: null,
          subtitle: null,
          dates: null,
          location: null,
          content: raw.trim(),
          data: null,
        };
        items.push(bullet);
        if (currentGroup) {
          const ids = currentGroup.data?.bulletIds as string[] | undefined;
          if (ids) ids.push(bullet.id);
        }
        break;
      }
      case "textbf": {
        // Skill lines: \textbf{Label}{: items}
        const [labelRaw, restRaw] = found.args;
        const label = labelRaw.trim();
        const content = restRaw.replace(/^\s*:\s*/, "").trim();
        if (!label || !content) break;
        items.push({
          id: makeId(`${variant}:s:${hash8(`${label}:${content}`)}`, used),
          kind: "skill",
          variant,
          sourceFile,
          title: label,
          subtitle: null,
          dates: null,
          location: null,
          content,
          data: { label },
        });
        break;
      }
      default:
        break;
    }
  }
  flushText();
}

/** Map resume source filenames to variants. */
export function variantFromFile(fileName: string): string {
  return /general/i.test(fileName) ? "general" : "send";
}