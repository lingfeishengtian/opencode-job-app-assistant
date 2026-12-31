import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export interface CompileResult {
  ok: boolean;
  texPath: string;
  pdfPath: string;
  logPath: string;
  logText: string;
  output: string;
  exitCode: number | null;
}

function run(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<{ output: string; exitCode: number | null }> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { cwd });
    let output = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => (output += d.toString()));
    child.stderr.on("data", (d) => (output += d.toString()));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ output, exitCode: code });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolvePromise({ output: `${output}\n${err.message}`, exitCode: null });
    });
  });
}

/**
 * Compile a .tex file with Tectonic, keeping the log.
 * First run may download the TeX bundle (needs network); allow a generous timeout.
 */
export async function compileTex(texPath: string, timeoutMs = 300_000): Promise<CompileResult> {
  const abs = resolve(texPath);
  const pdfPath = join(dirname(abs), `${basename(abs, ".tex")}.pdf`);
  const logPath = join(dirname(abs), `${basename(abs, ".tex")}.log`);
  const { output, exitCode } = await run(
    "tectonic",
    ["-X", "compile", basename(abs), "--keep-logs"],
    dirname(abs),
    timeoutMs,
  );
  const logText = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  return {
    ok: exitCode === 0 && existsSync(pdfPath),
    texPath: abs,
    pdfPath,
    logPath,
    logText,
    output,
    exitCode,
  };
}

/** Run pdfinfo and return its full text output. */
export async function pdfInfo(pdfPath: string): Promise<string> {
  const { output } = await run("pdfinfo", [resolve(pdfPath)], process.cwd(), 30_000);
  return output;
}

/** Run pdftotext -bbox (to stdout) and return the XHTML bbox output, or null on failure. */
export async function pdfBBoxXml(pdfPath: string): Promise<string | null> {
  const { output, exitCode } = await run("pdftotext", ["-bbox", resolve(pdfPath), "-"], process.cwd(), 30_000);
  return exitCode === 0 ? output : null;
}

/** Run pdftotext (to stdout) and return the extracted text. */
export async function pdfText(pdfPath: string): Promise<string> {
  const { output } = await run("pdftotext", [resolve(pdfPath), "-"], process.cwd(), 30_000);
  return output;
}