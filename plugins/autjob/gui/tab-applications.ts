import ui from "@opencode/ui";
/** Applications tab: status filter + search, pipeline sankey, table, master-detail pane. */
import { buildSankey, APP_SANKEY_STATUS } from "./sankey";
import type { TabEnv } from "./types";

const APP_STATUS_ORDER = ["all", "prepared", "filled", "approved", "submitted", "interview", "offer", "rejected", "ghosted", "manual_needed"];

export function renderApplicationsTab(env: TabEnv): ReturnType<typeof ui.col> {
  const { view, state, fire, actions, appSearchEd } = env;
  const data = state.data ?? { stats: {}, library: {}, jobs: [], applications: [], followups: [], prefs: {}, updated: "" };

  const q = state.appSearch.trim().toLowerCase();
  const filtered = data.applications.filter((a) => {
    if (state.appStatusFilter !== "all" && String(a.status ?? "") !== state.appStatusFilter) return false;
    if (!q) return true;
    return `${String(a.title ?? "")} ${String(a.company ?? "")}`.toLowerCase().includes(q);
  });
  const rows = filtered.map((a) => ({
    id: String(a.id),
    status: String(a.status ?? "?"),
    title: String(a.title ?? "?"),
    company: String(a.company ?? "?"),
    submitted: String(a.submitted_at ?? "-").slice(0, 10),
    url: String(a.url ?? ""),
  }));
  const shown = rows.slice(0, 50);

  // Native renderer can leak stale text into reused field elements across tab
  // switches; force display = committed search state on every render.
  if (appSearchEd.Text() !== state.appSearch) appSearchEd.SetText(state.appSearch);

  const filterRow = ui.row({ gap: 8, align: "center", w: "full" }, [
    ui.select({
      value: state.appStatusFilter,
      placeholder: "Filter by status",
      options: APP_STATUS_ORDER.map((s) => ({ value: s, label: s === "all" ? "All statuses" : s })),
      onChange: view.Handler((ev) => {
        state.appStatusFilter = String((ev as { value?: string }).value ?? "all");
        fire();
      }),
    }),
    ui.field({
      key: "app-search",
      editor: appSearchEd,
      w: 150,
      size: "small",
      placeholder: "search title/company",
      onSubmit: view.Handler((ev) => {
        state.appSearch = String((ev as { text?: string }).text ?? "");
        fire();
      }),
    }),
    ...(state.appStatusFilter !== "all" || state.appSearch
      ? [
          ui.button({
            text: "Clear",
            size: "small",
            onPress: view.Handler(() => {
              state.appStatusFilter = "all";
              state.appSearch = "";
              appSearchEd.SetText("");
              fire();
            }),
          }),
        ]
      : []),
    ui.text(`${rows.length} of ${data.applications.length}`, { size: 11, color: "text-weak" }),
  ]);

  // Master-detail: detail REPLACES the list (native renderer overlaps stacked panes).
  if (state.selectedAppId && state.appDetail) {
    const appDetail = state.appDetail;
    const app = (appDetail.app ?? {}) as Record<string, unknown>;
    const job = (appDetail.job ?? {}) as Record<string, unknown>;
    const approval = (appDetail.approval ?? null) as Record<string, unknown> | null;
    const resume = (appDetail.resume ?? {}) as Record<string, unknown>;
    const st = String(app.status ?? "?");
    const statusVariant =
      st === "submitted" || st === "interview" || st === "offer" ? "success" : st === "rejected" || st === "ghosted" ? "danger" : "neutral";
    let qa: Array<{ q: string; a: string }> = [];
    try {
      qa = app.form_qa ? (JSON.parse(String(app.form_qa)) as Array<{ q: string; a: string }>) : [];
    } catch {
      qa = [];
    }
    const salary =
      job.salary_min != null || job.salary_max != null
        ? `${job.salary_min ?? "?"} – ${job.salary_max ?? "?"}${job.currency ? ` ${job.currency}` : ""}`
        : "not listed";
    return ui.col({ w: "full", grow: 1, gap: 8, scrollY: true, fill: "bg-base" }, [
      filterRow,
      ui.row({ gap: 6, align: "center" }, [
        ui.button({ text: "← back to list", size: "small", onPress: view.Handler(() => { state.selectedAppId = null; state.appDetail = null; fire(); }) }),
      ]),
      ui.row({ gap: 6, align: "center", w: "full" }, [
        ui.text(`${String(job.title ?? "?")} @ ${String(job.company ?? "?")}`, { weight: "semibold", size: 14 }),
        ui.badge({ text: st, variant: statusVariant as "neutral" }),
      ]),
      ui.text(`${String(job.location ?? "n/a")} · ${job.remote ? "remote" : "onsite"} · source: ${String(job.source ?? "?")} · score: ${job.score ?? "-"}`, { size: 12, color: "text-weak", wrap: true }),
      ui.text(`Salary: ${salary}`, { size: 12, color: "text-weak", wrap: true }),
      ui.text(`Submitted: ${String(app.submitted_at ?? "not yet")} · tracked: ${String(app.created_at ?? "-")} · variant: ${String(app.base_variant ?? "-")}`, { size: 12, color: "text-weak", wrap: true }),
      ui.row({ gap: 6 }, [
        ...(job.url ? [ui.button({ text: "Open posting ↗", size: "small", onPress: view.Handler(() => actions.openExternal(String(job.url))) })] : []),
        ...(job.url ? [ui.button({ text: "Copy URL", size: "small", onPress: view.Handler(() => actions.copyText(String(job.url))) })] : []),
      ]),
      ui.text("Resume used", { size: 12, color: "text-weak" }),
      ui.text(`PDF: ${String(resume.pdfPath ?? "-")} ${resume.pdfExists ? "(exists)" : "(missing)"}`, { size: 11, color: "text-weak", wrap: true }),
      ui.text(`TeX: ${String(resume.texPath ?? "-")}`, { size: 11, color: "text-weak", wrap: true }),
      approval
        ? ui.text(`Approval code: ${String(approval.code)} (${approval.used ? "consumed" : "active"})`, { size: 12 })
        : ui.text("Approval code: none recorded", { size: 12, color: "text-weak" }),
      ...(job.score != null ? [ui.text(`Score: ${job.score}/10 — ${String(job.score_reason ?? "")}`, { size: 12, wrap: true })] : []),
      ui.text(`What the form asked (${qa.length ? `${qa.length} items` : "not recorded"})`, { size: 12, color: "text-weak" }),
      ...(qa.length
        ? qa.map((item) =>
            ui.col({ w: "full", gap: 2 }, [
              ui.text(`Q: ${item.q}`, { size: 11, weight: "medium", wrap: true }),
              ui.text(`A: ${item.a}`, { size: 11, color: "text-weak", wrap: true }),
            ]),
          )
        : [ui.text("—", { size: 11, color: "text-weak" })]),
      ...(app.notes ? [ui.text("Notes", { size: 12, color: "text-weak" }), ui.markdown({ source: String(app.notes), size: "small" })] : []),
      ui.text("Job description", { size: 12, color: "text-weak" }),
      ui.markdown({ source: String(job.description ?? "").slice(0, 2500) || "(no description stored)", size: "small" }),
      ...(state.appDetailError ? [ui.text(`Application detail error: ${state.appDetailError}`, { size: 11, color: "status-danger", wrap: true })] : []),
    ]);
  }

  const srcById = new Map<string, string>();
  for (const j of data.jobs) srcById.set(String(j.id), String(j.source ?? "?"));
  const sankey = buildSankey(
    data.applications.map((a) => ({ src: srcById.get(String(a.job_id ?? "")) ?? "?", st: String(a.status ?? "?") })),
    APP_SANKEY_STATUS,
    false,
  );

  return ui.col({ w: "full", grow: 1, gap: 10, scrollY: true, fill: "bg-base" }, [
    filterRow,
    ...(sankey ? [sankey] : []),
    ui.table({
      columns: [
        { key: "status", title: "Status", width: 70 },
        { key: "title", title: "Title", width: 130 },
        { key: "company", title: "Company", width: 90 },
        { key: "submitted", title: "Submitted", width: 78 },
      ],
      rows: shown,
      rowKey: "id",
      selectedKey: state.selectedAppId ?? undefined,
      maxH: 420,
      stickyHeader: true,
      striped: true,
      compact: true,
      onRowPress: view.Handler((ev) => {
        const key = String((ev as { key?: unknown }).key ?? "");
        if (!key) return;
        state.selectedAppId = key;
        state.appDetail = null;
        fire();
        void actions.loadAppDetail(key);
      }),
    }),
    ...(rows.length > shown.length ? [ui.text(`showing ${shown.length} of ${rows.length} records`, { size: 11, color: "text-weak" })] : []),
    ...(rows.length ? [] : [ui.text("No applications tracked yet.", { size: 11, color: "text-weak" })]),
    ...(state.appDetailLoading && state.selectedAppId ? [ui.text("Loading application...", { size: 12, color: "text-weak" })] : []),
  ]);
}