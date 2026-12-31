# GUI panel testing (standing goal)

**Goal:** keep improving the AutoJobApper Desktop panel (right-side plugin GUI) by finding and fixing UI bugs *before* the user sees them, and adding useful features. The panel renders inside OpenCode Desktop's native renderer — which the agent cannot screenshot directly — so we test through a self-contained harness that runs the **real panel code** in a browser the agent can drive.

## The loop

1. **Fixture:** `node scripts/gui-fixture.ts` → `data/gui-fixture.json` (real DB state: jobs, applications, follow-ups, prefs; secrets redacted; descriptions truncated).
2. **Build:** `node scripts/gui-harness.ts` → typechecks `plugins/autjob/gui/init.ts` (tsc, contract types from `@opencode/plugin/gui-experimental`) and assembles `test/gui/harness.html` — self-contained: DOM emulator of `@opencode/ui` (`test/gui/emu.js`) + fixture + compiled panel code + mock host services (Layout/Server/System) + a geometry probe.
3. **Drive:** open the harness in the in-app browser (`browser.tabs.open({ path: "test/gui/harness.html" })`), click tabs/rows/buttons, and call `window.__probe()`:
   - `clipped-y` / `clipped-x`: content overflows an element whose overflow is visible → unreachable/clipped UI.
   - `beyond-viewport`: flow content extends past the 430×720 panel viewport (descendants of scroll containers are skipped — scrolling makes them reachable).
4. **Fix → rebuild → re-probe.** Zero probe issues on every tab **and** every opened detail pane is the bar.
5. **Hand off:** ask the user to **Reload Desktop** (Settings → Extensions → Reload, or the panel toggle) for native-renderer verification; the harness is an approximation (flexbox semantics, not the GPU renderer).

## Harness viewport

`#root` is pinned to 430×720 with `overflow: hidden` to mimic a desktop side panel. Every tab body must live in a `maxH + scrollY` container so nothing overflows at any panel size.

## What it has caught so far (Dec 31 2026 session)

| Bug | Cause | Fix |
|---|---|---|
| Profile page unscrollable (1,140px unreachable) | profile body had no scroll container | `maxH: 600, scrollY: true` on every tab body |
| Job detail overlapped/clipped the table (420px over) | 620px table + 480px detail stacked in a fixed panel | table `maxH: 420` inside scrolling body + "✕ close" on detail panes |
| Sankey labels overlapped the legend and clipped out of the canvas | overlay labels ignored `pin` (text nodes); wrapped long names overflowed | labels wrapped in pinned `ui.col`s, 12-char truncation, 9px font, canvas headroom |
| Table headers wrapping one character per line | no column widths at 430px | explicit `width` per column |
| Raw ISO timestamps in Applications "Submitted" | full `created_at`/`submitted_at` strings | date-only slice |
| Native: dead space below panel (body capped at `maxH: 600`) | fixed max height on tab bodies | outer col `h: "full"` + body `grow: 1` with `scrollY` |
| Native: job detail pane overlapping the table | list + detail stacked inside one scroll body | **master-detail**: show list OR detail (with "← back to list"), never stacked — Jobs and Applications |
| Applications sankey missing right column after refactor | `rightNodes` still filtered by `SANKEY_STATUS` instead of the new `allowed` param | filter by `allowed`; regression caught by harness DOM probe (paths/rects/labels) |
| Native: stale city text in the Applications search field | native renderer reuses field elements across tab switches — the Profile tab's city text leaked into the search box (filter count proved state was empty: display-only leak) | re-sync the field editor to committed state before every render (`appSearchEd.SetText(appSearch)` on mismatch) |
| Native: long text lines run off the panel edge (score/skip reasons) | `ui.text` does NOT wrap by default; long strings overflow horizontally | `wrap: true` on every long-text node (detail meta/salary/score/skip, form Q&A, policy notes, follow-ups); emulator mirrors the no-wrap default |

## Feature notes

- **Pipeline sankey** on BOTH Jobs and Applications tabs: `ui.canvas` with SVG-path bands. Jobs: discovery source → discovered/shortlisted/applied (skipped counted in a legend badge). Applications: source (via job_id→source map) → application status. Canvas caps: 2,048 shapes — current charts use ≤22.
- **Applications filters:** status `ui.select` + title/company search `ui.field` (Enter commits, `onSubmit`), live count, Clear button.
- **Emulator parity rules:** when the native contract adds a prop the emulator ignores (e.g. `pin` on text), fix the emulator too — the harness must fail on real bugs, not on its own gaps.

## Known limits

- Emulator ≈ native renderer for flex/scroll/sticky semantics, **not** for GPU rendering, theme tokens, or real panel resize behavior. Native-only quirks still need the user's Reload to confirm.
- Fixture is a snapshot; live RPC behavior (sync, actions writing to DB) is simulated in-memory by the harness.
- `test/gui/harness.html` and `tmp-gui-build/` are generated + gitignored; commit `init.ts`, `emu.js`, scripts, and this doc.