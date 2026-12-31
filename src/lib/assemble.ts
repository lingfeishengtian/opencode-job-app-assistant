import type { ParsedItem, ParsedResume } from "./latex.ts";

/**
 * Deterministic LaTeX resume assembler.
 *
 * Renders a tailored resume.tex from the base template preamble + a selection of
 * approved library items. Same selection => byte-identical output. The agent never
 * free-writes resume prose here; it only selects items (and approved new bullets
 * that live in the library like any other item).
 */

export interface EntrySelection {
  entryId: string;
  bulletIds: string[];
}

export interface TailorSelection {
  base: "send" | "general";
  includeSummary: boolean;
  experiences: EntrySelection[];
  projects: EntrySelection[];
  education: EntrySelection[];
  skills: string[];
}

function requireItem(byId: Map<string, ParsedItem>, id: string, what: string): ParsedItem {
  const item = byId.get(id);
  if (!item) throw new Error(`Unknown ${what} id: ${id}`);
  return item;
}

function renderEntry(
  byId: Map<string, ParsedItem>,
  sel: EntrySelection,
  headingMacro: "resumeSubheading" | "resumeProjectHeading",
  indent: string,
): string[] {
  const group = requireItem(byId, sel.entryId, "entry");
  const args = (group.data?.args as string[] | undefined) ?? [];
  if (args.length < 2) throw new Error(`Entry ${sel.entryId} has no stored macro args`);
  const lines: string[] = [];
  lines.push(`${indent}\\${headingMacro}`);
  if (headingMacro === "resumeProjectHeading") {
    lines.push(`${indent}    {${args[0]}}{${args[1] ?? ""}}`);
  } else {
    lines.push(`${indent}    {${args[0]}}{${args[1] ?? ""}}`);
    lines.push(`${indent}    {${args[2] ?? ""}}{${args[3] ?? ""}}`);
  }
  lines.push(`${indent}    \\resumeItemListStart`);
  for (const bulletId of sel.bulletIds) {
    const bullet = requireItem(byId, bulletId, "bullet");
    if (bullet.kind !== "bullet") throw new Error(`${bulletId} is not a bullet`);
    lines.push(`${indent}      \\resumeItem{${bullet.content}}`);
  }
  lines.push(`${indent}    \\resumeItemListEnd`);
  return lines;
}

export function renderTex(base: ParsedResume, byId: Map<string, ParsedItem>, sel: TailorSelection): string {
  if (sel.base !== base.variant) {
    throw new Error(`Selection base "${sel.base}" does not match parsed base "${base.variant}"`);
  }
  const lines: string[] = [];
  lines.push(base.preamble.trimEnd());
  lines.push("");
  lines.push("\\begin{document}");
  lines.push("");

  // Header (verbatim from base contact block)
  const contact = byId.get(`${sel.base}:contact`);
  const rawHeader = contact?.data?.raw as string | undefined;
  if (rawHeader) {
    lines.push("\\begin{center}");
    lines.push(rawHeader);
    lines.push("\\end{center}");
    lines.push("");
  }

  // Summary
  if (sel.includeSummary) {
    const summary = base.items.find((i) => i.kind === "summary");
    if (summary?.content) {
      lines.push("\\section{Professional Summary}");
      lines.push(`  {\\small ${summary.content}\\par}`);
      lines.push("");
    }
  }

  // Experience
  if (sel.experiences.length) {
    lines.push("\\section{Experience}");
    lines.push("  \\resumeSubHeadingListStart");
    for (const e of sel.experiences) lines.push(...renderEntry(byId, e, "resumeSubheading", "    "));
    lines.push("  \\resumeSubHeadingListEnd");
    lines.push("");
  }

  // Projects
  if (sel.projects.length) {
    lines.push("\\section{Projects}");
    lines.push("  \\resumeSubHeadingListStart");
    for (const p of sel.projects) lines.push(...renderEntry(byId, p, "resumeProjectHeading", "    "));
    lines.push("  \\resumeSubHeadingListEnd");
    lines.push("");
  }

  // Education
  if (sel.education.length) {
    lines.push("\\section{Education}");
    lines.push("  \\resumeSubHeadingListStart");
    for (const e of sel.education) lines.push(...renderEntry(byId, e, "resumeSubheading", "    "));
    lines.push("  \\resumeSubHeadingListEnd");
    lines.push("");
  }

  // Skills
  if (sel.skills.length) {
    lines.push("\\section{Skills}");
    lines.push(" \\begin{itemize}[leftmargin=0.15in, label={}]");
    lines.push("    \\small{\\item{");
    for (const skillId of sel.skills) {
      const skill = requireItem(byId, skillId, "skill");
      const label = skill.data?.label as string | undefined;
      if (!label) throw new Error(`Skill ${skillId} has no label`);
      lines.push(`     \\textbf{${label}}{: ${skill.content}} \\\\`);
    }
    lines.push("    }}");
    lines.push(" \\end{itemize}");
    lines.push("");
  }

  lines.push("\\end{document}");
  lines.push("");
  return lines.join("\n");
}