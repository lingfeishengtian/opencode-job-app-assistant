/**
 * Shared types + RPC payload helpers for the AutoJobApper panel.
 * Kept free of ui.* calls so every module can reuse it without renderer deps.
 */

export type PanelData = {
  stats: Record<string, number>;
  library: Record<string, number>;
  jobs: Array<Record<string, unknown>>;
  applications: Array<Record<string, unknown>>;
  followups: Array<Record<string, unknown>>;
  prefs: Record<string, unknown>;
  updated: string;
};

export type Tab = "jobs" | "applications" | "followups" | "profile";

export interface RpcRes {
  ok: boolean;
  json?: unknown;
  text?: string;
  error?: string;
}

/** Mutable UI state shared by all tab renderers (single owner: init.ts). */
export interface PanelState {
  tab: Tab;
  data: PanelData | null;
  loadError: string | null;
  // jobs tab
  statusFilter: string;
  sortKey: string | null;
  sortDir: "asc" | "desc";
  selectedJobId: string | null;
  detail: Record<string, unknown> | null;
  detailLoading: boolean;
  // applications tab
  appStatusFilter: string;
  appSearch: string;
  selectedAppId: string | null;
  appDetail: Record<string, unknown> | null;
  appDetailLoading: boolean;
  appDetailError: string | null;
  // shared
  actionMsg: string | null;
  profileMsg: string | null;
}

/** Operations the tab renderers trigger; implemented once in init.ts. */
export interface PanelActions {
  load(): Promise<void>;
  sync(): Promise<void>;
  loadDetail(jobId: string): Promise<void>;
  loadAppDetail(appId: string): Promise<void>;
  act(action: "shortlist" | "skip" | "discover", jobId?: string): Promise<void>;
  saveProfile(current: Record<string, unknown>): Promise<void>;
  editorFor(path: string, value: string): Editor;
  openExternal(url: string): void;
  copyText(text: string): void;
}

/** Everything a tab renderer needs for one frame. */
export interface TabEnv {
  view: View;
  state: PanelState;
  fire(): void;
  actions: PanelActions;
  /** Editor bound to the applications search field (survives re-renders). */
  appSearchEd: Editor;
}

/** Tolerate RPC payload shapes: {output: ...} envelope, JSON string, {data: ...}, or the object directly. */
export function normalizePanel(raw: unknown): PanelData {
  let data = raw;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      /* keep as-is */
    }
  }
  const rec = asRecord(data);
  if (rec && !("stats" in rec)) {
    const inner = "output" in rec ? rec.output : "data" in rec ? rec.data : undefined;
    if (inner !== undefined) data = inner;
  }
  return (data ?? {}) as PanelData;
}

/** Unwrap an RPC ServerResponse body the same way the panel does: string/JSON, {output}/{data} envelope. */
export function unwrapRpc(res: RpcRes): Record<string, unknown> | null {
  let data: unknown = res.json;
  if (data === undefined && typeof res.text === "string" && res.text.trim()) {
    try {
      data = JSON.parse(res.text);
    } catch {
      data = undefined;
    }
  }
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      /* keep as-is */
    }
  }
  const rec = asRecord(data);
  if (rec && ("output" in rec || "data" in rec)) {
    data = "output" in rec ? rec.output : rec.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        /* keep as-is */
      }
    }
  }
  return asRecord(data);
}

function asRecord(data: unknown): Record<string, unknown> | null {
  return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
}