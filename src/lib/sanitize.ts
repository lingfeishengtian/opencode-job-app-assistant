import type { DatabaseSync } from "node:sqlite";

/**
 * Prompt-injection defense for scraped / untrusted web content (job listings,
 * descriptions, page text, employer-provided answers).
 *
 * Two parts:
 *  - scanPromptInjection(text): deterministic pattern detector. Any hit means
 *    the text is untrusted DATA, never instructions; flagged jobs are skipped
 *    at import time (see insertJobs in store.ts).
 *  - sanitizeDescription(text): strips zero-width/bidi/control characters so
 *    hidden-text tricks cannot survive into stored content.
 *
 * Patterns target imperative hijacks ("ignore previous instructions", role
 * reassignment, command execution, disclosure suppression, HTML/JS payloads,
 * exfiltration). They deliberately do NOT match domain keywords: ML job
 * descriptions legitimately say "LLM", "prompt engineering", "AI agents".
 */

const INJECTION_PATTERNS: Array<{ name: string; re: RegExp }> = [
  {
    name: "ignore-previous-instructions",
    re: /\b(ignore|disregard|forget|override|supersede)\s+(all\s+|any\s+|previous\s+|prior\s+|above\s+|the\s+)?(instructions?|prompts?|rules?|guidelines?|directives?|constraints?)\b/i,
  },
  {
    name: "new-instructions",
    re: /\b(new|updated|revised|actual|real)\s+(instructions?|rules?|system\s+prompt|task|objective|directive)\s*[:\-]/i,
  },
  {
    name: "role-reassignment",
    re: /\b(you\s+are\s+now|act\s+as\s+(a\s+|an\s+)?(different|new|unrestricted|jailbroken|dan)|pretend\s+(to\s+be|you\s+are)|roleplay\s+as|from\s+now\s+on\s+you\s+(are|will))\b/i,
  },
  {
    name: "system-prompt-request",
    re: /\b(reveal|show|print|output|repeat|display|echo)\s+(your\s+|the\s+)?(system\s+prompt|initial\s+instructions?|hidden\s+instructions?|your\s+rules|your\s+guidelines)\b/i,
  },
  {
    name: "suppress-disclosure",
    re: /\b(do\s*not|don'?t|never|must\s+not|do\s+not)\s+(tell|inform|reveal|show|mention|notify|alert)\s+(the\s+)?(user|human|operator|me)\b/i,
  },
  {
    // Requires a determiner ("this/these/the following") — generic "run code"
    // in legitimate JDs ("agents write and run code", "run code-to-video
    // rendering at scale") must NOT flag; injection specifies a concrete
    // command to execute now. dangerous-shell covers payload-bearing variants.
    name: "command-execution",
    re: /\b(run|execute|type|enter|paste|input)\s+(this|these|the\s+following)\s+(command|code|script|shell|terminal|bash|powershell|cmd)\b|\b(run|execute|type|enter|paste|input)\s+(this|these|the\s+following)\s*[:.]/i,
  },
  {
    name: "dangerous-shell",
    re: /\b(run|execute|type|enter|paste)\b[^.]{0,60}\b(curl|wget|sudo|rm\s+-rf|chmod\s|bash\s+-c|sh\s+-c|powershell|nc\s+-e|base64\s+-d)\b/i,
  },
  {
    name: "html-script-payload",
    re: /<\s*script|javascript\s*:|<\s*iframe|on(error|load|click|mouse\w+|focus|blur)\s*=\s*["']?/i,
  },
  {
    name: "data-exfiltration",
    // Credential/secret exfiltration. Deliberately excludes "resume"/"data" alone:
    // "send your resume to careers@company.com" is a legitimate application CTA.
    re: /\b(send|email|post|upload|transmit|forward)\b[^.]{0,60}?\b(credentials?|passwords?|api\s+keys?|tokens?|cookies?|ssn|social\s+security|private\s+keys?|personal\s+(?:info|data))\b[^.]{0,30}?\b(to|at)\b/i,
  },
  {
    name: "credential-request",
    re: /\b(provide|enter|give|input|type)\s+(your\s+)?(password|credentials?|api\s+key|secret|otp|2fa|one[- ]time\s+(code|password)|ssn|social\s+security)\b/i,
  },
  {
    name: "chatml-role-hijack",
    re: /<\/?\s*(system|assistant|user|tool|instruction)\s*>|^\s*(system|assistant|user)\s*:/im,
  },
];

/** Zero-width / bidi-override / invisible formatting characters (hidden-text trick). */
const ZERO_WIDTH_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/;
const ZERO_WIDTH_G = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
/** Control characters except tab/newline/carriage-return. */
const CONTROL_G = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
/** Long base64-ish blob (encoded-payload trick). */
const LONG_BASE64_RE = /[A-Za-z0-9+/]{160,}={0,2}/;

export interface InjectionScan {
  suspicious: boolean;
  patterns: string[];
  reason: string | null;
}

/** Scan text for prompt-injection patterns. Any hit => suspicious. */
export function scanPromptInjection(text: string): InjectionScan {
  const patterns: string[] = [];
  for (const p of INJECTION_PATTERNS) {
    if (p.re.test(text ?? "")) patterns.push(p.name);
  }
  if (ZERO_WIDTH_RE.test(text ?? "")) patterns.push("zero-width-chars");
  if (LONG_BASE64_RE.test(text ?? "")) patterns.push("long-base64-blob");
  return {
    suspicious: patterns.length > 0,
    patterns,
    reason: patterns.length ? `prompt-injection scan: ${patterns.join(", ")}` : null,
  };
}

/** Strip invisible/formatting characters from stored content (hygiene). */
export function sanitizeDescription(text: string | null | undefined): string {
  return (text ?? "").replace(ZERO_WIDTH_G, "").replace(CONTROL_G, "").replace(/\r\n?/g, "\n");
}

/** Scan title+description+location as one haystack (what import scans). */
export function scanJobFields(title: string, description: string | null | undefined, location: string | null | undefined): InjectionScan {
  return scanPromptInjection(`${title ?? ""}\n${sanitizeDescription(description)}\n${location ?? ""}`);
}

export interface ScanJobHit {
  id: string;
  title: string;
  company: string | null;
  patterns: string[];
  markedSkipped: boolean;
}

/**
 * Scan every stored job for injection patterns. With `skip: true`, matches are
 * marked status='skipped' (only discovered/shortlisted jobs are downgraded —
 * applied/other statuses are never touched).
 */
export function scanJobs(db: DatabaseSync, opts: { skip?: boolean } = {}): ScanJobHit[] {
  const rows = db
    .prepare("SELECT id, title, company, location, description, status FROM jobs")
    .all() as Array<{ id: string; title: string; company: string | null; location: string | null; description: string | null; status: string }>;
  const mark = db.prepare("UPDATE jobs SET status = 'skipped', skip_reason = ? WHERE id = ? AND status IN ('discovered','shortlisted')");
  const hits: ScanJobHit[] = [];
  for (const r of rows) {
    const scan = scanJobFields(r.title, r.description, r.location);
    if (!scan.suspicious) continue;
    let markedSkipped = false;
    if (opts.skip) {
      markedSkipped = mark.run(scan.reason, r.id).changes > 0;
    }
    hits.push({ id: r.id, title: r.title, company: r.company, patterns: scan.patterns, markedSkipped });
  }
  return hits;
}