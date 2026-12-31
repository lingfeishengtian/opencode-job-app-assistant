import plugin from "@opencode/plugin";
import ui from "@opencode/ui";
import { normalizePanel, unwrapRpc, type PanelData, type PanelState, type PanelActions, type TabEnv, type Tab } from "./types";
import { createProfileController } from "./profile";
import { renderJobsTab } from "./tab-jobs";
import { renderApplicationsTab } from "./tab-applications";
import { renderProfileTab } from "./tab-profile";
import { renderFollowupsTab } from "./tab-followups";

/**
 * AutoJobApper Desktop panel (right side region of a session) — entry/wiring only.
 * Tabs live in ./tab-*.ts, the pipeline sankey in ./sankey.ts, profile leaf
 * editing in ./profile.ts, shared types/RPC helpers in ./types.ts.
 * Every tab body lives in a grow+scrollY container; detail views REPLACE the
 * list (master-detail) so the native renderer never overlaps stacked panes.
 */
export default plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService("Layout");
  const Server = ctx.GetService("Server");
  const System = ctx.GetService("System");
  const changed = ctx.CreateSignal();
  const appSearchEd = ctx.CreateEditor("");

  const state: PanelState = {
    tab: "jobs",
    data: null,
    loadError: null,
    statusFilter: "all",
    sortKey: null,
    sortDir: "asc",
    selectedJobId: null,
    detail: null,
    detailLoading: false,
    appStatusFilter: "all",
    appSearch: "",
    selectedAppId: null,
    appDetail: null,
    appDetailLoading: false,
    appDetailError: null,
    actionMsg: null,
    profileMsg: null,
  };

  const fire = (): void => changed.Fire();

  async function load(): Promise<void> {
    if (!Server.IsLive()) return;
    const res = await Server.RpcAsync("autjob", "panel", {});
    if (res.ok) {
      state.data = normalizePanel(res.json);
      state.loadError = null;
    } else {
      state.loadError = res.error ?? "RPC call failed";
    }
    fire();
  }

  async function loadDetail(jobId: string): Promise<void> {
    state.detailLoading = true;
    fire();
    const res = await Server.RpcAsync("autjob", "job_detail", { jobId });
    const json = res.ok ? unwrapRpc(res) : null;
    state.detail = json && typeof json.job === "object" ? (json.job as Record<string, unknown>) : null;
    state.detailLoading = false;
    fire();
  }

  async function loadAppDetail(appId: string): Promise<void> {
    state.appDetailLoading = true;
    state.appDetailError = null;
    fire();
    const res = await Server.RpcAsync("autjob", "app_detail", { appId });
    if (res.ok) {
      const json = unwrapRpc(res);
      state.appDetail = json && typeof json.detail === "object" ? (json.detail as Record<string, unknown>) : null;
      if (!state.appDetail) state.appDetailError = `RPC returned no detail payload (raw: ${(res.text ?? "").slice(0, 160)})`;
    } else {
      state.appDetail = null;
      state.appDetailError = res.error ?? "RPC call failed";
    }
    state.appDetailLoading = false;
    fire();
  }

  async function act(action: "shortlist" | "skip" | "discover", jobId?: string): Promise<void> {
    const id = jobId ?? state.selectedJobId;
    if (!id) return;
    const res = await Server.RpcAsync("autjob", "job_action", { jobId: id, action });
    const json = res.ok ? unwrapRpc(res) : null;
    state.actionMsg = json && typeof json.result === "string" ? json.result : "action failed";
    fire();
    if (action !== "discover") {
      state.selectedJobId = null;
      state.detail = null;
    }
    await load();
  }

  async function sync(): Promise<void> {
    if (!Server.IsLive()) return;
    state.actionMsg = "Syncing sources...";
    fire();
    await Server.RpcAsync("autjob", "sync_sources", { search: "software engineer", limit: 25 });
    await load();
    state.actionMsg = null;
    fire();
  }

  const profileCtl = createProfileController({
    createEditor: (value) => ctx.CreateEditor(value),
    rpc: (method, input) => Server.RpcAsync("autjob", method, input),
    reload: load,
    fire,
  });

  const actions: PanelActions = {
    load,
    sync,
    loadDetail,
    loadAppDetail,
    act,
    saveProfile: async (current) => {
      state.profileMsg = await profileCtl.save(current);
      fire();
    },
    editorFor: profileCtl.editorFor,
    openExternal: (url) => System.OpenExternal(url),
    copyText: (text) => System.CopyText(text),
  };

  ctx.AddCommand({
    id: "open",
    title: "AutoJobApper: Toggle panel",
    bind: "mod+shift+j",
    slash: { name: "autjob" },
    run: () => Layout.TogglePanel("main"),
  });

  ctx.AddTitlebarItem({
    id: "autjob-btn",
    alwaysInTitlebar: true,
    show: () => ({ label: "Jobs" }),
    run: () => Layout.OpenPanel("main"),
  });

  ctx.AddPanel({
    id: "main",
    title: "AutoJobApper",
    render: (view, props) =>
      view.Memo("panel", `${props.sessionId}:${changed.Version()}`, () => {
        const header = ui.row({ gap: 8, align: "center", w: "full" }, [
          ui.text("AutoJobApper", { weight: "semibold" }),
          ui.button({ text: "Refresh", size: "small", onPress: view.Handler(() => void load()) }),
          ui.button({ text: "Sync jobs", size: "small", onPress: view.Handler(() => void sync()) }),
        ]);

        if (state.loadError) {
          return ui.col({ w: "full", pad: 12, gap: 8, fill: "bg-base" }, [header, ui.text(state.loadError, { color: "status-danger", size: 12, wrap: true })]);
        }
        if (!state.data) {
          return ui.col({ w: "full", pad: 12, gap: 8, fill: "bg-base" }, [header, ui.text("Loading job state...", { color: "text-weak", size: 12 })]);
        }

        const tabs = ui.tabs({
          value: state.tab,
          variant: "underline",
          items: [
            { id: "jobs", label: `Jobs (${state.data.jobs.length})` },
            { id: "applications", label: `Applications (${state.data.applications.length})` },
            { id: "followups", label: `Follow-ups (${state.data.followups.length})` },
            { id: "profile", label: "Profile" },
          ],
          onChange: view.Handler((ev) => {
            state.tab = ((ev as { value?: string }).value as Tab) ?? "jobs";
            fire();
          }),
        });

        const env: TabEnv = { view, state, fire, actions, appSearchEd };
        let body: ReturnType<typeof ui.col>;
        if (state.tab === "jobs") body = renderJobsTab(env);
        else if (state.tab === "applications") body = renderApplicationsTab(env);
        else if (state.tab === "profile") body = renderProfileTab(env);
        else body = renderFollowupsTab(env);

        return ui.col({ w: "full", h: "full", pad: 12, gap: 12, fill: "bg-base" }, [header, tabs, body]);
      }),
  });

  task.spawn(async () => {
    await load();
  });
});