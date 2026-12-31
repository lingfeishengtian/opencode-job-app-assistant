import ui from "@opencode/ui";
/** Follow-ups tab: applications submitted > N days ago still awaiting a response. */
import type { TabEnv } from "./types";

export function renderFollowupsTab(env: TabEnv): ReturnType<typeof ui.col> {
  const { view, state, actions } = env;
  const data = state.data ?? { stats: {}, library: {}, jobs: [], applications: [], followups: [], prefs: {}, updated: "" };
  return ui.col({ w: "full", grow: 1, gap: 6, scrollY: true, fill: "bg-base" }, [
    ...(data.followups.length
      ? data.followups.map((f) =>
          ui.row({ gap: 6, align: "center", w: "full" }, [
            ui.text(`Follow up: ${f.title ?? "?"} @ ${f.company ?? "?"} (submitted ${f.submitted_at ?? "-"})`, { size: 11, color: "status-warning", wrap: true }),
            ui.button({ text: "Open ↗", size: "small", onPress: view.Handler(() => { if (f.url) actions.openExternal(String(f.url)); }) }),
          ]),
        )
      : [ui.text("No follow-ups due.", { size: 11, color: "text-weak" })]),
  ]);
}