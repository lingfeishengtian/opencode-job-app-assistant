import ui from "@opencode/ui";
/** Jobs tab: status filter, pipeline sankey, sortable table, master-detail pane. */
import { buildSankey, SANKEY_STATUS } from "./sankey";
import type { TabEnv } from "./types";

const STATUS_ORDER = ["all", "discovered", "shortlisted", "skipped", "applied"];

export function renderJobsTab(env: TabEnv): ReturnType<typeof ui.col> {
  const { view, state, fire, actions } = env;
  const data = state.data ?? { stats: {}, library: {}, jobs: [], applications: [], followups: [], prefs: {}, updated: "" };

  const filtered = data.jobs.filter((j) => state.statusFilter === "all" || String(j.status ?? "") === state.statusFilter);
  let rows = filtered.map((j) => ({
    id: String(j.id),
    title: String(j.title ?? "?"),
    company: String(j.company ?? "?"),
    location: String(j.location ?? "n/a"),
    status: String(j.status ?? "?"),
    score: j.score != null ? String(j.score) : "-",
  }));
  if (state.sortKey && state.sortKey !== "status") {
    const sortCol = state.sortKey;
    const mul = state.sortDir === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      if (sortCol === "score") {
        const av = a.score === "-" ? -1 : Number(a.score);
        const bv = b.score === "-" ? -1 : Number(b.score);
        return (av - bv) * mul;
      }
      const av = String((a as Record<string, unknown>)[sortCol] ?? "");
      const bv = String((b as Record<string, unknown>)[sortCol] ?? "");
      return av.localeCompare(bv) * mul;
    });
  }

  const filterRow = ui.row({ gap: 8, align: "center", w: "full" }, [
    ui.select({
      value: state.statusFilter,
      placeholder: "Filter by status",
      options: STATUS_ORDER.map((s) => ({ value: s, label: s === "all" ? "All statuses" : s })),
      onChange: view.Handler((ev) => {
        state.statusFilter = String((ev as { value?: string }).value ?? "all");
        fire();
      }),
    }),
    ...(state.statusFilter !== "all"
      ? [ui.button({ text: "Clear", size: "small", onPress: view.Handler(() => { state.statusFilter = "all"; fire(); }) })]
      : []),
    ui.text(`${rows.length} of ${data.jobs.length}`, { size: 11, color: "text-weak" }),
  ]);

  const table = ui.table({
    columns: [
      { key: "title", title: "Title", width: 130, sortable: true },
      { key: "company", title: "Company", width: 88, sortable: true },
      { key: "location", title: "Location", width: 88, sortable: true },
      { key: "status", title: state.statusFilter === "all" ? "Status" : `Status: ${state.statusFilter}`, width: 64, sortable: true },
      { key: "score", title: "Score", align: "end", width: 56, sortable: true },
    ],
    rows,
    rowKey: "id",
    selectedKey: state.selectedJobId ?? undefined,
    sortKey: state.sortKey ?? undefined,
    sortDir: state.sortKey ? state.sortDir : undefined,
    maxH: 560,
    stickyHeader: true,
    striped: true,
    compact: true,
    onSort: view.Handler((ev) => {
      const e = ev as { key?: string; dir?: string };
      const key = e.key ?? "";
      if (key === "status") {
        // Status header cycles the filter instead of sorting.
        state.statusFilter = STATUS_ORDER[(STATUS_ORDER.indexOf(state.statusFilter) + 1) % STATUS_ORDER.length];
        fire();
        return;
      }
      if (!key) return;
      if (key === state.sortKey) {
        state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      } else {
        state.sortKey = key;
        state.sortDir = (e.dir as "asc" | "desc") ?? "asc";
      }
      fire();
    }),
    onRowPress: view.Handler((ev) => {
      const key = String((ev as { key?: unknown }).key ?? "");
      if (!key) return;
      state.selectedJobId = key;
      state.detail = null;
      fire();
      void actions.loadDetail(key);
    }),
  });

  // Master-detail: the detail pane REPLACES the list (native renderer overlaps stacked
  // scroll panes); "back" returns to the list.
  if (state.selectedJobId && state.detail) {
    const d = state.detail;
    const statusVariant =
      d.status === "shortlisted" ? "success" : d.status === "skipped" ? "danger" : d.status === "applied" ? "accent" : "neutral";
    const salary =
      d.salary_min != null || d.salary_max != null
        ? `Salary: ${d.salary_min ?? "?"} – ${d.salary_max ?? "?"}${d.currency ? ` ${d.currency}` : ""}`
        : "Salary: not listed";
    return ui.col({ w: "full", grow: 1, gap: 8, scrollY: true, fill: "bg-base" }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.button({ text: "← back to list", size: "small", onPress: view.Handler(() => { state.selectedJobId = null; state.detail = null; fire(); }) }),
      ]),
      ui.row({ gap: 6, align: "center", w: "full" }, [
        ui.text(String(d.title ?? "?"), { weight: "semibold", size: 14 }),
        ui.badge({ text: String(d.status ?? "?"), variant: statusVariant as "neutral" }),
      ]),
      ui.text(`${d.company ?? "?"} · ${d.location ?? "n/a"} · ${d.remote ? "remote" : "onsite"} · ${d.source ?? "?"}`, { size: 12, color: "text-weak", wrap: true }),
      ui.text(salary, { size: 12, color: "text-weak", wrap: true }),
      d.score != null
        ? ui.text(`Score: ${d.score}/10 — ${d.score_reason ?? ""}`, { size: 12, wrap: true })
        : ui.text("Score: not scored yet", { size: 12, color: "text-weak", wrap: true }),
      ...(d.skip_reason ? [ui.text(`Skipped: ${d.skip_reason}`, { size: 11, color: "status-warning", wrap: true })] : []),
      ui.row({ gap: 6 }, [
        ui.button({ text: "Shortlist", size: "small", onPress: view.Handler(() => void actions.act("shortlist")) }),
        ui.button({ text: "Skip", size: "small", onPress: view.Handler(() => void actions.act("skip")) }),
        ui.button({ text: "Open ↗", size: "small", onPress: view.Handler(() => { if (d.url) actions.openExternal(String(d.url)); }) }),
        ui.button({ text: "Copy URL", size: "small", onPress: view.Handler(() => { if (d.url) actions.copyText(String(d.url)); }) }),
      ]),
      ui.markdown({ source: `[${String(d.url ?? "")}](${String(d.url ?? "")})`, size: "small" }),
      ui.text("Description", { size: 12, color: "text-weak" }),
      ui.markdown({ source: String(d.description ?? "").slice(0, 4000), size: "small" }),
      ...(state.actionMsg ? [ui.text(state.actionMsg, { size: 11, color: "text-weak" })] : []),
    ]);
  }

  const statBadges = Object.entries(data.stats ?? {}).map(([status, n]) => ui.badge({ text: `${status}: ${n}` }));
  const sankey = buildSankey(
    data.jobs.map((j) => ({ src: String(j.source ?? "?"), st: String(j.status ?? "?") })),
    SANKEY_STATUS,
    true,
  );
  return ui.col({ w: "full", grow: 1, gap: 10, scrollY: true, fill: "bg-base" }, [
    ...(statBadges.length ? [ui.row({ gap: 6 }, statBadges)] : []),
    filterRow,
    ...(sankey ? [sankey] : []),
    table,
    ...(state.detailLoading && state.selectedJobId ? [ui.text("Loading details...", { color: "text-weak", size: 12 })] : []),
    ...(state.actionMsg ? [ui.text(state.actionMsg, { size: 11, color: "text-weak" })] : []),
  ]);
}