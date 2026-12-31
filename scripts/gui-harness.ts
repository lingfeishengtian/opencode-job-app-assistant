/**
 * GUI harness builder: compiles the real panel code (plugins/autjob/gui/init.ts)
 * and assembles a self-contained test harness (test/gui/harness.html) that runs it
 * against data/gui-fixture.json in any browser, using test/gui/emu.js to emulate
 * the @opencode/ui host library.
 *
 * Run: node scripts/gui-harness.ts   (after scripts/gui-fixture.ts)
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs";

const ROOT = process.cwd();

// 1) compile init.ts (typecheck included — tsc reports errors but still emits)
rmSync(`${ROOT}/tmp-gui-build`, { recursive: true, force: true });
mkdirSync(`${ROOT}/tmp-gui-build`, { recursive: true });
const tsc = spawnSync(`${ROOT}/node_modules/.bin/tsc`, ["-p", "test/gui/tsconfig.build.json"], { cwd: ROOT, encoding: "utf8" });
const tscOut = ((tsc.stdout || "") + (tsc.stderr || "")).trim();
if (tscOut) console.log("tsc:\n" + tscOut.slice(0, 3000));

let initJs = "";
for (const cand of ["tmp-gui-build/init.js", "tmp-gui-build/gui/init.js", "tmp-gui-build/plugins/autjob/gui/init.js"]) {
  if (existsSync(cand)) { initJs = cand; break; }
}
if (!initJs) { console.error("FATAL: compiled init.js not found under tmp-gui-build/"); process.exit(1); }

/** Post-order bundle: inline every local module (deps first), strip imports/exports. */
function bundleEntry(entryJs: string): string {
  const seen = new Set<string>();
  const chunks: string[] = [];
  const dir = entryJs.slice(0, entryJs.lastIndexOf("/"));
  function walk(file: string): void {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    const deps: string[] = [];
    const stripped = src.replace(/import\s+[\s\S]*?from\s+"([^"]+)";/g, (_m: string, spec: string) => {
      if (spec.startsWith(".")) deps.push(`${dir}/${spec.endsWith(".ts") ? spec.slice(0, -3) : spec}.js`);
      return "";
    });
    for (const d of deps) walk(d);
    chunks.push(stripped.replace(/export\s+default/, "window.__panelDef =").replace(/^export\s+/gm, ""));
  }
  walk(entryJs);
  return "const plugin = window.__pluginStub;\nconst ui = window.__emuUi;\n" + chunks.join("\n");
}
const panelJs = bundleEntry(initJs);

// 3) inputs
const emuJs = readFileSync(`${ROOT}/test/gui/emu.js`, "utf8");
const fixtureJson = readFileSync(`${ROOT}/data/gui-fixture.json`, "utf8");

// 4) theme + emulator CSS (approximates the desktop dark theme + layout semantics)
const css = `
:root {
  --tok-bg-base: #16181d; --tok-surface-1: #1e2128; --tok-surface-2: #262a33;
  --tok-text: #e6e8ec; --tok-text-weak: #9aa1ad; --tok-border-weak: #343a45;
  --tok-status-danger: #e5534b; --tok-status-warning: #d9a03b; --tok-status-success: #4cc36a; --tok-accent: #5a8dee;
}
* { box-sizing: border-box; }
body { margin: 0; background: #0e1013; color: var(--tok-text); font: 13px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; }
#harness-bar { padding: 6px 10px; background: #0a0c0f; color: #7d8590; font-size: 11px; border-bottom: 1px solid #22262e; }
#root { width: 430px; height: 720px; overflow: hidden; background: var(--tok-bg-base); position: relative; }
.em-text { max-width: 100%; }
.em-btn { background: var(--tok-surface-2); color: var(--tok-text); border: 1px solid var(--tok-border-weak); border-radius: 6px; padding: 5px 10px; font-size: 12px; cursor: pointer; white-space: nowrap; }
.em-btn:hover { background: #2e333d; }
.em-btn:disabled { opacity: .5; cursor: default; }
.em-btn-small, .em-btn[size=small] { padding: 3px 8px; font-size: 11px; }
.em-tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--tok-border-weak); flex-wrap: wrap; }
.em-tab { background: none; border: none; border-bottom: 2px solid transparent; color: var(--tok-text-weak); padding: 6px 10px; cursor: pointer; font-size: 12px; }
.em-tab.active { color: var(--tok-text); border-bottom-color: var(--tok-accent); }
.em-select { background: var(--tok-surface-2); color: var(--tok-text); border: 1px solid var(--tok-border-weak); border-radius: 6px; padding: 4px 6px; font-size: 12px; max-width: 200px; }
.em-badge { border-radius: 999px; padding: 2px 8px; font-size: 11px; background: var(--tok-surface-2); color: var(--tok-text-weak); white-space: nowrap; }
.em-badge.v-success { background: rgba(76,195,106,.16); color: var(--tok-status-success); }
.em-badge.v-danger { background: rgba(229,83,75,.16); color: var(--tok-status-danger); }
.em-badge.v-accent { background: rgba(90,141,238,.16); color: var(--tok-accent); }
.em-badge.v-neutral { background: var(--tok-surface-2); color: var(--tok-text-weak); }
.em-tablewrap { border: 1px solid var(--tok-border-weak); border-radius: 8px; background: var(--tok-surface-1); }
.em-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.em-table th, .em-table td { padding: 6px 8px; text-align: left; border-bottom: 1px solid var(--tok-border-weak); overflow-wrap: anywhere; }
.em-tablewrap.sticky .em-table th { position: sticky; top: 0; background: var(--tok-surface-1); z-index: 2; }
.em-table.striped tbody tr:nth-child(even) { background: rgba(255,255,255,.025); }
.em-table.compact th, .em-table.compact td { padding: 4px 8px; }
.em-table tbody tr { cursor: pointer; }
.em-table tbody tr.sel { background: rgba(90,141,238,.18); }
.em-field { background: var(--tok-surface-2); border: 1px solid var(--tok-border-weak); color: var(--tok-text); border-radius: 6px; padding: 4px 8px; min-width: 0; }
.em-md { overflow-wrap: anywhere; }
.em-md a { color: var(--tok-accent); }
.em-md code { background: var(--tok-surface-2); border-radius: 4px; padding: 0 4px; }
.em-divider { height: 1px; background: var(--tok-border-weak); }
.em-progress { background: var(--tok-surface-2); border-radius: 4px; overflow: hidden; width: 100%; }
.em-progress-inner { height: 100%; background: var(--tok-accent); }
.em-canvas svg { display: block; }
.em-collapsible summary { cursor: pointer; color: var(--tok-text-weak); }
.em-icon { color: var(--tok-text-weak); }
`;

// 5) bootstrap: mock host services + render loop + geometry probe
const bootstrap = `
window.task = { spawn: function (fn) { Promise.resolve().then(function () { try { fn(); } catch (e) { window.__log.push("spawn-error: " + e.message); } }); } };
window.__log = [];
var fixture = window.__FIXTURE__;

function rpc(method, input) {
  input = input || {};
  switch (method) {
    case "panel":
      return Promise.resolve({ ok: true, json: fixture.panel });
    case "job_detail": {
      var j = fixture.jobDetails[input.jobId];
      return Promise.resolve({ ok: true, json: { job: j || {} } });
    }
    case "job_action": {
      var st = input.action === "shortlist" ? "shortlisted" : input.action === "skip" ? "skipped" : "discovered";
      var row = fixture.panel.jobs.find(function (x) { return x.id === input.jobId; });
      if (row) row.status = st;
      var j2 = fixture.jobDetails[input.jobId];
      if (j2) j2.status = st;
      window.__log.push("action: " + input.jobId + " -> " + st);
      return Promise.resolve({ ok: true, json: { result: input.jobId + " -> " + st } });
    }
    case "app_detail": {
      var d = fixture.appDetails[input.appId];
      return Promise.resolve({ ok: true, json: { detail: d ? d.detail : {} } });
    }
    case "profile_update":
      window.__log.push("profile_update: " + JSON.stringify(input.profile || {}).slice(0, 80));
      return Promise.resolve({ ok: true, json: { result: "candidate_profile updated" } });
    case "sync_sources":
      return Promise.resolve({ ok: true, json: { result: "harness: sync simulated" } });
    default:
      return Promise.resolve({ ok: false, error: "unknown rpc method: " + method });
  }
}

var version = 0;
var panelDefn = null;
var root = null;
var view = { Memo: function (k, v, build) { return build(); }, Handler: function (h) { return h; } };

function scheduleRender() {
  if (!panelDefn || !root) return;
  root.textContent = "";
  try {
    var n = panelDefn.render(view, { sessionId: "harness" });
    if (n) root.appendChild(window.__renderNode(n));
  } catch (e) {
    window.__log.push("render-error: " + e.message);
    root.appendChild(Object.assign(document.createElement("div"), { textContent: "RENDER ERROR: " + e.message }));
  }
}
var signal = { Fire: function () { version++; scheduleRender(); }, Version: function () { return version; } };

function makeCtx() {
  return {
    GetService: function (name) {
      if (name === "Server") return { IsLive: function () { return true; }, RpcAsync: function (id, method, input) { return rpc(method, input); } };
      if (name === "Layout") return { TogglePanel: function () {}, OpenPanel: function () {} };
      if (name === "System") return {
        OpenExternal: function (u) { window.__log.push("open:" + u); },
        CopyText: function (t) { window.__log.push("copy:" + String(t).slice(0, 50)); },
      };
      return {};
    },
    CreateSignal: function () { return signal; },
    CreateEditor: function (value) {
      var v = String(value == null ? "" : value);
      return { Text: function () { return v; }, SetText: function (s) { v = String(s == null ? "" : s); } };
    },
    AddCommand: function () {},
    AddTitlebarItem: function () {},
    AddPanel: function (p) { panelDefn = p; },
    BindHotState: function (x) { return x; },
  };
}

/** Geometry probe: clipped/unscrollable overflow + content beyond the panel viewport. */
window.__probe = function () {
  var issues = [];
  var rootEl = document.getElementById("root");
  if (!rootEl) return [{ type: "no-root" }];
  var all = rootEl.querySelectorAll("*");
  function inScroll(el) {
    var p = el.parentElement;
    while (p && p !== rootEl) {
      var cs = getComputedStyle(p);
      if (cs.overflowY === "auto" || cs.overflowY === "scroll" || cs.overflowX === "auto" || cs.overflowX === "scroll") return true;
      p = p.parentElement;
    }
    return false;
  }
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    var cs = getComputedStyle(el);
    var cls = String(el.className || "").slice(0, 40);
    if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2 && cs.overflowY === "visible") {
      issues.push({ type: "clipped-y", cls: cls, tag: el.tagName, scrollH: el.scrollHeight, clientH: el.clientHeight, text: (el.textContent || "").slice(0, 40) });
    }
    if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 && cs.overflowX === "visible") {
      issues.push({ type: "clipped-x", cls: cls, tag: el.tagName, scrollW: el.scrollWidth, clientW: el.clientWidth });
    }
  }
  var rh = rootEl.getBoundingClientRect();
  var maxY = 0;
  for (var k = 0; k < all.length; k++) {
    var el2 = all[k];
    if (inScroll(el2)) continue; // scrollable-container content is reachable by scrolling
    var r = el2.getBoundingClientRect();
    if (r.height > 0 && r.bottom > maxY) maxY = r.bottom;
  }
  if (maxY > rh.bottom + 2) issues.push({ type: "beyond-viewport", overflowPx: Math.round(maxY - rh.bottom) });
  return issues;
};

document.addEventListener("DOMContentLoaded", function () {
  root = document.getElementById("root");
  try {
    window.__panelDef(makeCtx());
    scheduleRender();
    window.__harness = { fixture: fixture, log: window.__log, probe: window.__probe, rerender: scheduleRender, version: function () { return version; } };
  } catch (e) {
    window.__log.push("boot-error: " + e.message + "\\n" + (e.stack || "").slice(0, 300));
  }
});
`;

// 6) assemble
const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>AutoJobApper panel harness</title>
<style>${css}</style>
</head>
<body>
<div id="harness-bar">GUI TEST HARNESS — emulated @opencode/ui renderer · fixture ${fixtureJson.length > 0 ? JSON.parse(fixtureJson).generatedAt : "?"} · probe via __probe()</div>
<div id="root"></div>
<script>window.__FIXTURE__ = ${fixtureJson};</script>
<script>${emuJs}</script>
<script>${panelJs}</script>
<script>${bootstrap}</script>
</body>
</html>
`;

writeFileSync(`${ROOT}/test/gui/harness.html`, html);
console.log(`harness written: test/gui/harness.html (${(html.length / 1024).toFixed(0)} KiB)`);