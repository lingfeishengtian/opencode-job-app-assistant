import ui from "@opencode/ui";
/** Profile tab: editable leaf fields + read-only policy notes. */
import { flattenLeaves, isReadonlyLeaf } from "./profile";
import type { TabEnv } from "./types";

export function renderProfileTab(env: TabEnv): ReturnType<typeof ui.col> {
  const { view, state, actions } = env;
  const data = state.data ?? { stats: {}, library: {}, jobs: [], applications: [], followups: [], prefs: {}, updated: "" };
  const prefs = (data.prefs ?? {}) as Record<string, unknown>;
  const profile = (prefs.candidate_profile ?? null) as Record<string, unknown> | null;

  if (!profile) {
    return ui.col({ w: "full", gap: 8, fill: "bg-base" }, [ui.text("No candidate profile stored yet.", { size: 12, color: "text-weak" })]);
  }

  const leaves = flattenLeaves(profile);
  const editable = leaves.filter((l) => !isReadonlyLeaf(l.path));
  const readonlyLeaves = leaves.filter((l) => isReadonlyLeaf(l.path));

  return ui.col({ w: "full", grow: 1, gap: 10, scrollY: true, fill: "bg-base" }, [
    ui.text("Candidate profile — edit a field, then Save. Policy notes are read-only (change them in chat).", { size: 11, color: "text-weak", wrap: true }),
    ...editable.map((leaf) =>
      ui.row({ gap: 8, align: "center", w: "full" }, [
        ui.text(leaf.path, { size: 11, color: "text-weak", w: 200 }),
        ui.field({ key: `pf-${leaf.path}`, editor: actions.editorFor(leaf.path, leaf.value), w: "full", size: "small" }),
      ]),
    ),
    ui.row({ gap: 8, align: "center", w: "full" }, [
      ui.button({ text: "Save profile", size: "small", onPress: view.Handler(() => void actions.saveProfile(profile)) }),
      ...(state.profileMsg ? [ui.text(state.profileMsg, { size: 11, color: state.profileMsg === "Profile saved." ? undefined : "status-danger", wrap: true })] : []),
    ]),
    ...(readonlyLeaves.length
      ? [
          ui.text("Policy notes (read-only)", { size: 12, color: "text-weak" }),
          ...readonlyLeaves.map((leaf) => ui.text(`${leaf.path}: ${leaf.value}`, { size: 11, color: "text-weak", wrap: true })),
        ]
      : []),
  ]);
}