/**
 * Profile leaf editing: flatten/save semantics + stable per-path editors.
 * Policy-note leaves are read-only in the panel (changed via chat instead).
 */

const PROFILE_READONLY = new Set(["updatedAt", "providedBy", "reviewNote", "salaryGuidance", "howHeardPolicy", "citizenshipNote"]);

export function isReadonlyLeaf(path: string): boolean {
  return PROFILE_READONLY.has(path) || /ProvidedBy|providedBy|Note$/i.test(path);
}

export type ProfileLeaf = { path: string; value: string; type: string };

export function flattenLeaves(
  obj: Record<string, unknown>,
  prefix = "",
  out: ProfileLeaf[] = [],
): ProfileLeaf[] {
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "object" && !Array.isArray(v)) flattenLeaves(v as Record<string, unknown>, path, out);
    else if (Array.isArray(v)) out.push({ path, value: (v as unknown[]).map(String).join(", "), type: "array" });
    else out.push({ path, value: String(v), type: typeof v });
  }
  return out;
}

export function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof cur[parts[i]] !== "object" || cur[parts[i]] === null) cur[parts[i]] = {};
    cur = cur[parts[i]] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

export interface ProfileControllerOpts {
  createEditor: (value: string) => Editor;
  rpc: (method: string, input: Record<string, unknown>) => Promise<RpcResLike>;
  reload: () => Promise<void>;
  fire: () => void;
}

interface RpcResLike {
  ok: boolean;
  error?: string;
}

/** Stable editor per profile leaf; refreshes from storage only while the user hasn't typed. */
export function createProfileController(opts: ProfileControllerOpts) {
  const editors = new Map<string, Editor>();
  const synced = new Map<string, string>();

  function editorFor(path: string, value: string): Editor {
    let ed = editors.get(path);
    if (!ed) {
      ed = opts.createEditor(value);
      editors.set(path, ed);
      synced.set(path, value);
      return ed;
    }
    if (ed.Text() === synced.get(path) && ed.Text() !== value) {
      ed.SetText(value);
      synced.set(path, value);
    }
    return ed;
  }

  /** Merge edited editor text back into the profile and persist via RPC. Returns a status message. */
  async function save(current: Record<string, unknown>): Promise<string> {
    const leaves = flattenLeaves(current).filter((l) => !isReadonlyLeaf(l.path));
    const edited = JSON.parse(JSON.stringify(current)) as Record<string, unknown>;
    for (const leaf of leaves) {
      const ed = editors.get(leaf.path);
      if (!ed) continue;
      const t = ed.Text().trim();
      let v: unknown = ed.Text();
      if (leaf.type === "boolean") v = t.toLowerCase() === "true";
      else if (leaf.type === "number") {
        const n = Number(t);
        v = t !== "" && !Number.isNaN(n) ? n : leaf.value;
      } else if (leaf.type === "array") v = t.split(",").map((s) => s.trim()).filter(Boolean);
      setPath(edited, leaf.path, v);
    }
    const res = await opts.rpc("profile_update", { profile: edited });
    opts.fire();
    await opts.reload();
    return res.ok ? "Profile saved." : `Save failed: ${res.error ?? "RPC error"}`;
  }

  return { editorFor, save };
}