import { createHash } from "node:crypto";

/** Collapse all whitespace runs and trim — the canonical form for content comparison/hashing. */
export function normalizeText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Short stable content hash. */
export function hash8(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 8);
}

/** Tailored-resume filename stem (no extension), configurable via preferences.resumeFileBase. */
export function resumeFileBase(prefs: Record<string, unknown> | null | undefined): string {
  return String((prefs?.resumeFileBase as string) ?? "resume");
}

/** Source resume filename inside resume-src, configurable via preferences (resumeSendFile / resumeGeneralFile). */
export function resumeSourceFile(prefs: Record<string, unknown> | null | undefined, variant: "send" | "general"): string {
  if (variant === "general") return String((prefs?.resumeGeneralFile as string) ?? "general.tex");
  return String((prefs?.resumeSendFile as string) ?? "send.tex");
}

/** Strip HTML tags and decode entities (handles escaped-HTML feeds: strip -> decode -> strip). */
export function stripHtml(s: string): string {
  const decode = (x: string): string =>
    x
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, " ");
  let out = s.replace(/<[^>]*>/g, " ");
  out = decode(out);
  out = out.replace(/<[^>]*>/g, " ");
  out = out.replace(/\s+/g, " ").trim();
  return out.replace(/ +([.,;:!?)])/g, "$1");
}