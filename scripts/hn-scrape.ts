// Scrape the current HN "Who is hiring?" thread via Algolia and emit import JSON.
// Usage: node scripts/hn-scrape.ts [--out data/scrape-hn-<date>.json] [--pages N]
import { writeFileSync } from "node:fs";

const arg = (name: string, dflt?: string) => {
  const i = process.argv.indexOf("--" + name);
  return i > -1 ? process.argv[i + 1] : dflt;
};
const outPath = arg("out", `data/scrape-hn-${new Date().toISOString().slice(0, 10)}.json`);
const maxPages = parseInt(arg("pages", "5"), 10);

const TECH = [
  "React", "TypeScript", "JavaScript", "Python", "Rust", "Go", "Golang", "Java", "C++", "C#", "Ruby", "PHP", "Swift", "Kotlin",
  "Node", "Next.js", "Vue", "Angular", "Svelte", "Django", "Flask", "FastAPI", "Rails", "Spring", ".NET",
  "AWS", "GCP", "Azure", "Docker", "Kubernetes", "Terraform", "Postgres", "PostgreSQL", "MySQL", "MongoDB", "Redis", "GraphQL", "gRPC",
  "TensorFlow", "PyTorch", "LangChain", "LLM", "CI/CD", "SQL", "Kafka", "Elasticsearch",
];

const stripHtml = (s: string) =>
  s
    .replace(/<p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&#x27;|&quot;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\s+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();

const ROLE_RE = /software engineer|software developer|full[- ]stack (engineer|developer)|backend engineer|front[- ]end engineer|frontend engineer|platform engineer|infrastructure engineer|site reliability|sre\b|machine learning engineer|data engineer|\bswe\b|programmer/i;
const REMOTE_RE = /remote|distributed|work from home|wfh/i;
const US_RE = /\bUS\b|united states|u\.s\.|america/i;

function parseComment(text: string, url: string, postedAt: string) {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 40) return null;
  if (!ROLE_RE.test(t)) return null;
  const remote = REMOTE_RE.test(t);
  const us = US_RE.test(t);
  if (!remote && !us) return null;

  // company: leading token(s) before a hiring verb, or [Brackets]
  let company = "";
  const bracket = t.match(/^\[([^\]]{2,50})\]/);
  if (bracket) company = bracket[1].trim();
  else {
    const m = t.match(/^([A-Z][A-Za-z0-9&.'\- ]{1,40}?)\s+(?:is|are)\s+(?:currently\s+)?hiring/);
    if (m) company = m[1].trim();
    else {
      const m2 = t.match(/^([A-Z][A-Za-z0-9&.'\- ]{1,40}?)\s+(?:is|are)\s+looking for/);
      if (m2) company = m2[1].trim();
    }
  }
  if (!company) company = t.split(/[,.;:]/)[0].trim().slice(0, 40);

  // title: "hiring for a X" / "hiring X" / "seeking X"
  let title = "";
  const tm =
    t.match(/(?:hiring|looking for|seeking|wanted?|needs?)\s+(?:for\s+)?(?:a|an|the)?\s*([A-Za-z][A-Za-z0-9 +\/\-]{3,60}?)(?:\s*(?:\(|\)|,|\.|;|to work|in |based|remote|$))/i);
  if (tm) title = tm[1].trim();
  if (!title) title = t.slice(0, 60);

  // salary: first $ range
  const sm = t.match(/\$\s?\d{2,3}(?:[,.]\d{3})?(?:\s*(?:-|–|to)\s*\$?\s?\d{2,3}(?:[,.]\d{3})?)?\s*(?:k|K|per hour|\/hr|\/hour)?(?:\s*(?:-|–|to)\s*\$?\d{2,3}k)?/);
  const salary = sm ? sm[0].trim() : null;

  // location: rough city/state mention
  const lm = t.match(/((?:San Francisco|New York(?: City)?|NYC|Brooklyn|Austin|Dallas|Fort Worth|Chicago|Seattle|Boston|Denver|Atlanta|Miami|Los Angeles|Remote|Anywhere|Texas|California|New York)\s*(?:,\s*[A-Z]{2})?)/);
  const location = lm ? lm[1].trim() : (remote ? "Remote" : "US");

  const tech = TECH.filter((k) => new RegExp("\\b" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(t));

  return {
    source: "hackernews",
    title: title.slice(0, 90),
    company: company.slice(0, 60),
    location: location.slice(0, 60),
    remote,
    url,
    salary,
    postedAt,
    snippet: t.slice(0, 300),
    tech: tech.slice(0, 10),
  };
}

async function main() {
  // 1) find the most recent "Who is hiring" story
  const sres = await fetch(
    "https://hn.algolia.com/api/v1/search_by_date?query=" + encodeURIComponent('"Who is hiring"') + "&tags=story&hitsPerPage=10"
  );
  if (!sres.ok) throw new Error("story search " + sres.status);
  const sj = (await sres.json()) as {
    hits: Array<{ objectID: string; title: string; created_at: string; points: number; num_comments: number }>;
  };
  const stories = sj.hits.filter((h) => /who is hiring/i.test(h.title));
  if (!stories.length) throw new Error("no Who-is-hiring story found");
  // the real monthly thread has hundreds of comments; meta/announce threads have few
  const story = stories.sort((a, b) => (b.num_comments || 0) - (a.num_comments || 0))[0];
  console.log(`story: ${story.title} (${story.objectID}, ${story.created_at})`);

  // 2) paginate comments
  const jobs: ReturnType<typeof parseComment>[] = [];
  let page = 0;
  let nbPages = 1;
  while (page < Math.min(maxPages, nbPages)) {
    const cres = await fetch(
      `https://hn.algolia.com/api/v1/search_by_date?tags=comment,story_${story.objectID}&hitsPerPage=100&page=${page}`
    );
    if (!cres.ok) throw new Error("comments " + cres.status);
    const cj = (await cres.json()) as {
      hits: Array<{ objectID: string; comment_text: string; created_at: string; author: string }>;
      nbPages: number;
    };
    nbPages = cj.nbPages;
    for (const h of cj.hits) {
      const parsed = parseComment(stripHtml(h.comment_text), `https://news.ycombinator.com/item?id=${h.objectID}`, h.created_at);
      if (parsed) jobs.push(parsed);
    }
    page++;
    console.log(`page ${page}/${nbPages}: ${cj.hits.length} comments, kept ${jobs.length}`);
  }

  writeFileSync(outPath, JSON.stringify({ jobs }, null, 1));
  console.log(`wrote ${outPath}: ${jobs.length} jobs`);
  const byRemote = jobs.filter((j) => j.remote).length;
  console.log(`remote-flagged: ${byRemote}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});