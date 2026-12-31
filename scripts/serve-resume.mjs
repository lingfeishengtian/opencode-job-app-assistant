/**
 * Dev helper: serve a tailored resume PDF for browser preview.
 * Usage: node scripts/serve-resume.mjs <path-to-pdf> [port]
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const file = process.argv[2];
const port = Number(process.argv[3] ?? 8731);
if (!file) {
  console.error("usage: node scripts/serve-resume.mjs <path-to-pdf> [port]");
  process.exit(1);
}
const server = createServer((req, res) => {
  try {
    const data = readFileSync(file);
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": data.length });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
});
server.listen(port, () => console.log(`serving ${file} on :${port}`));