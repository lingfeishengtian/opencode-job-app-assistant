import ui from "@opencode/ui";
/**
 * Pipeline sankey chart (discovery source -> status) drawn on ui.canvas.
 * Pure layout math + one node constructor; no state, no RPC.
 */

export const SANKEY_STATUS = ["discovered", "shortlisted", "applied"];

export const SANKEY_STATUS_FILL: Record<string, HexColor> = {
  discovered: "#9aa1ad",
  shortlisted: "#4cc36a",
  applied: "#5a8dee",
};

export const APP_SANKEY_STATUS = [
  "prepared",
  "filled",
  "approved",
  "submitted",
  "interview",
  "offer",
  "rejected",
  "ghosted",
  "manual_needed",
];

const W = 390;
const H = 264;
const PAD = 8;
const GAP = 6;
const NW = 10;
const LX = 100;
const RX = 288;
const MAX_LEFT_NODES = 8;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Build the sankey section. `pairs` are (source, status) samples; statuses not in
 * `allowed` are counted as hidden and reported via the legend badge when
 * `showHidden` is true. Returns null when there is nothing to draw.
 */
export function buildSankey(
  pairs: Array<{ src: string; st: string }>,
  allowed: string[],
  showHidden: boolean,
): ReturnType<typeof ui.col> | null {
  const srcCount = new Map<string, number>();
  const stCount = new Map<string, number>();
  const link = new Map<string, number>();
  let hidden = 0;
  for (const p of pairs) {
    if (!allowed.includes(p.st)) {
      hidden++;
      continue;
    }
    stCount.set(p.st, (stCount.get(p.st) ?? 0) + 1);
    srcCount.set(p.src, (srcCount.get(p.src) ?? 0) + 1);
    const k = `${p.src}|${p.st}`;
    link.set(k, (link.get(k) ?? 0) + 1);
  }
  const total = [...stCount.values()].reduce((a, b) => a + b, 0);
  if (!total) return null;

  const srcs = [...srcCount.entries()].sort((a, b) => b[1] - a[1]);
  const leftNodes: Array<{ name: string; count: number }> = srcs.slice(0, MAX_LEFT_NODES).map(([name, count]) => ({ name, count }));
  const otherN = srcs.slice(MAX_LEFT_NODES).reduce((s, e) => s + e[1], 0);
  if (otherN) leftNodes.push({ name: "other", count: otherN });
  const rightNodes = allowed.filter((s) => stCount.get(s)).map((name) => ({ name, count: stCount.get(name) ?? 0 }));

  // One global scale so band sums always equal node heights on both sides.
  const maxNodes = Math.max(leftNodes.length, rightNodes.length);
  const usable = H - PAD * 2 - GAP * (maxNodes - 1);
  const scale = usable / total;

  let ly = PAD;
  const L = leftNodes.map((n) => {
    const h = Math.max(2, n.count * scale);
    const placed = { ...n, y: ly, h };
    ly += h + GAP;
    return placed;
  });
  let ry = PAD;
  const R = rightNodes.map((n) => {
    const h = Math.max(2, n.count * scale);
    const placed = { ...n, y: ry, h };
    ry += h + GAP;
    return placed;
  });

  // Bands first (under nodes): cubic-bezier ribbon from each source segment to its target segment.
  const shapes: CanvasOp[] = [];
  const lOff = new Map<string, number>();
  const rOff = new Map<string, number>();
  for (const n of L) lOff.set(n.name, 0);
  for (const n of R) rOff.set(n.name, 0);
  for (const s of L) {
    for (const r of R) {
      const c = link.get(`${s.name}|${r.name}`) ?? 0;
      if (!c) continue;
      const th = c * scale;
      const sy0 = s.y + (lOff.get(s.name) ?? 0);
      const sy1 = sy0 + th;
      const ty0 = r.y + (rOff.get(r.name) ?? 0);
      const ty1 = ty0 + th;
      lOff.set(s.name, sy1 - s.y);
      rOff.set(r.name, ty1 - r.y);
      const x0 = LX + NW;
      const x1 = RX;
      const mx = (x0 + x1) / 2;
      shapes.push({
        kind: "path",
        d: `M ${x0} ${round2(sy0)} C ${round2(mx)} ${round2(sy0)} ${round2(mx)} ${round2(ty0)} ${x1} ${round2(ty0)} L ${x1} ${round2(ty1)} C ${round2(mx)} ${round2(ty1)} ${round2(mx)} ${round2(sy1)} ${x0} ${round2(sy1)} Z`,
        fill: "#5a8dee38",
      });
    }
  }
  for (const n of L) shapes.push({ kind: "rect", rect: [LX, round2(n.y), NW, round2(n.h)], fill: "#5a8dee", radius: 2 });
  for (const n of R) shapes.push({ kind: "rect", rect: [RX, round2(n.y), NW, round2(n.h)], fill: SANKEY_STATUS_FILL[n.name] ?? "#5a8dee", radius: 2 });

  // Pinned overlay labels (box-wrapped so native pin applies; truncated to one line).
  const short = (s: string): string => (s.length > 12 ? s.slice(0, 11) + "…" : s);
  const labels: Array<ReturnType<typeof ui.col>> = [];
  for (const n of L) labels.push(label(n, { left: 4, top: round2(n.y + n.h / 2 - 6) }, 92));
  for (const n of R) labels.push(label(n, { left: RX + NW + 6, top: round2(n.y + n.h / 2 - 6) }, 82));

  return ui.col({ w: "full", gap: 6 }, [
    ui.text("Pipeline — discovery source → status", { size: 12, color: "text-weak" }),
    ui.canvas({ w: W, h: H, viewBox: [W, H], shapes }, labels),
    ui.row({ gap: 6, align: "center" }, [
      ...(showHidden && hidden ? [ui.badge({ text: `${hidden} not shown`, variant: "neutral" })] : []),
      ui.text("band width = count", { size: 10, color: "text-weak" }),
    ]),
  ]);
}

function label(n: { name: string; count: number }, pin: { left: number; top: number }, w: number): ReturnType<typeof ui.col> {
  return ui.col({ w, pin }, [ui.text(`${n.name.length > 12 ? n.name.slice(0, 11) + "…" : n.name} · ${n.count}`, { size: 9, color: "text-weak" })]);
}