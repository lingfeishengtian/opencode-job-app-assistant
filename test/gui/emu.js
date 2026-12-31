/**
 * DOM emulator for the @opencode/ui host library — TEST HARNESS ONLY.
 *
 * Renders the real AutoJobApper panel code (plugins/autjob/gui/init.ts) against
 * fixture data in a plain browser, approximating the OpenCode Desktop renderer's
 * documented layout semantics (flex row/col, maxH + scrollY containers, sticky
 * table headers, canvas SVG paths, pin-positioned overlays).
 *
 * Purpose: screenshot + click-through + geometry probes for UI bugs (unscrollable
 * overflow, clipped/overlapping panes) WITHOUT the native host. Fidelity caveat:
 * this is an approximation — final verification is a user Desktop reload.
 */
(function () {
  "use strict";

  // ---------- node constructors ----------
  const N = (type, props, children) => ({ __node: 1, type, props: props || {}, children: children || [] });

  const emu = {
    row: (props, children) => N("row", props, children),
    col: (props, children) => N("col", props, children),
    box: (props, children) => N("box", props, children),
    frame: (props, children) => N("frame", props, children),
    text: (content, props) => N("text", Object.assign({}, props || {}, { content: String(content ?? "") })),
    button: (props) => N("button", props),
    iconButton: (props) => N("iconButton", props),
    tabs: (props) => N("tabs", props),
    select: (props) => N("select", props),
    badge: (props) => N("badge", props),
    table: (props) => N("table", props),
    field: (props) => N("field", props),
    markdown: (props) => N("markdown", props),
    canvas: (props, children) => N("canvas", props, children),
    collapsible: (props, children) => N("collapsible", props, children),
    progressBar: (props) => N("progressBar", props),
    spacer: (props) => N("spacer", props),
    divider: (props) => N("divider", props),
    icon: (props) => N("icon", props),
  };

  // ---------- styling helpers ----------
  function colorVal(c) {
    if (c == null) return "";
    return typeof c === "string" && c.startsWith("#") ? c : "var(--tok-" + c + ")";
  }
  function sizeVal(s) {
    if (s == null) return "";
    return s === "full" ? "100%" : typeof s === "number" ? s + "px" : String(s);
  }
  const WEIGHTS = { thin: 200, light: 300, normal: 400, medium: 500, semibold: 600, bold: 700 };

  function applyBox(el, p) {
    const st = el.style;
    if (p.w !== undefined) st.width = sizeVal(p.w);
    if (p.h !== undefined) st.height = sizeVal(p.h);
    if (p.minW !== undefined) st.minWidth = p.minW + "px";
    if (p.minH !== undefined) st.minHeight = p.minH + "px";
    if (p.maxW !== undefined) st.maxWidth = p.maxW + "px";
    if (p.maxH !== undefined) st.maxHeight = p.maxH + "px";
    if (p.grow !== undefined) st.flex = p.grow + " 1 0%";
    if (p.shrink === false) st.flexShrink = "0";
    if (p.pad !== undefined) st.padding = p.pad + "px";
    if (p.px !== undefined) { st.paddingLeft = p.px + "px"; st.paddingRight = p.px + "px"; }
    if (p.py !== undefined) { st.paddingTop = p.py + "px"; st.paddingBottom = p.py + "px"; }
    if (p.pt !== undefined) st.paddingTop = p.pt + "px";
    if (p.pr !== undefined) st.paddingRight = p.pr + "px";
    if (p.pb !== undefined) st.paddingBottom = p.pb + "px";
    if (p.pl !== undefined) st.paddingLeft = p.pl + "px";
    if (p.m !== undefined) st.margin = p.m + "px";
    if (p.mx !== undefined) { st.marginLeft = p.mx + "px"; st.marginRight = p.mx + "px"; }
    if (p.my !== undefined) { st.marginTop = p.my + "px"; st.marginBottom = p.my + "px"; }
    if (p.mt !== undefined) st.marginTop = p.mt + "px";
    if (p.mr !== undefined) st.marginRight = p.mr + "px";
    if (p.mb !== undefined) st.marginBottom = p.mb + "px";
    if (p.ml !== undefined) st.marginLeft = p.ml + "px";
    if (p.gap !== undefined) st.gap = p.gap + "px";
    if (p.align !== undefined) st.alignItems = p.align;
    if (p.justify !== undefined) st.justifyContent = p.justify;
    if (p.wrap) st.flexWrap = "wrap";
    if (p.center) { st.alignItems = "center"; st.justifyContent = "center"; }
    if (p.fill !== undefined) st.background = colorVal(p.fill);
    if (p.opacity !== undefined) st.opacity = String(p.opacity);
    if (p.cursor !== undefined) st.cursor = p.cursor;
    if (p.aspect !== undefined) st.aspectRatio = String(p.aspect);
    if (p.cols !== undefined) el.style.display = "grid";
    if (p.cols !== undefined) { st.gridTemplateColumns = "repeat(" + p.cols + ", 1fr)"; st.gap = (p.gap || 0) + "px"; }
    if (p.border !== undefined) st.border = p.borderWidth !== undefined ? p.borderWidth + "px solid " + colorVal(p.border) : "1px solid " + colorVal(p.border);
    if (p.role) el.setAttribute("role", p.role);
    if (p.label) el.setAttribute("aria-label", p.label);
    if (p.help) el.title = p.help;
    if (p.dir) el.dir = p.dir;
    if (p.key) el.dataset.nodeKey = String(p.key);
    if (p.scrollY) st.overflowY = "auto";
    if (p.scrollX) st.overflowX = "auto";
    if (p.pin) {
      st.position = "absolute";
      if (p.pin.left !== undefined) st.left = p.pin.left + "px";
      if (p.pin.top !== undefined) st.top = p.pin.top + "px";
      if (p.pin.right !== undefined) st.right = p.pin.right + "px";
      if (p.pin.bottom !== undefined) st.bottom = p.pin.bottom + "px";
    }
  }

  function textProps(el, p) {
    const st = el.style;
    if (p.size !== undefined) st.fontSize = typeof p.size === "number" ? p.size + "px" : p.size === "small" ? "12px" : p.size === "large" ? "16px" : "13px";
    if (p.color !== undefined) st.color = colorVal(p.color);
    if (p.weight !== undefined) st.fontWeight = String(WEIGHTS[p.weight] || 400);
    if (p.w !== undefined) st.width = sizeVal(p.w);
  }

  // ---------- canvas shapes -> SVG ----------
  function renderShape(s) {
    const ns = "http://www.w3.org/2000/svg";
    const paint = (el) => {
      if (s.fill) el.setAttribute("fill", colorVal(s.fill) || "none");
      else if (!s.color && !s.stroke) el.setAttribute("fill", "none");
      if (s.gradient) el.setAttribute("fill", colorVal(s.gradient.from || "#888"));
      if (s.color) { el.setAttribute("stroke", colorVal(s.color)); el.setAttribute("stroke-width", String(s.width || 1)); }
      if (s.stroke) { el.setAttribute("stroke", colorVal(s.stroke)); el.setAttribute("stroke-width", String(s.strokeWidth || 1)); }
      if (s.dash) el.setAttribute("stroke-dasharray", s.dash.join(","));
      if (s.opacity !== undefined) el.setAttribute("opacity", String(s.opacity));
      if (s.cap) el.setAttribute("stroke-linecap", s.cap);
    };
    let el;
    switch (s.kind) {
      case "rect":
        el = document.createElementNS(ns, "rect");
        if (s.rect) { el.setAttribute("x", s.rect[0]); el.setAttribute("y", s.rect[1]); el.setAttribute("width", s.rect[2]); el.setAttribute("height", s.rect[3]); }
        if (s.radius !== undefined) el.setAttribute("rx", Array.isArray(s.radius) ? s.radius[0] : s.radius);
        break;
      case "circle":
        el = document.createElementNS(ns, "circle");
        if (s.center) { el.setAttribute("cx", s.center[0]); el.setAttribute("cy", s.center[1]); }
        if (s.radius !== undefined) el.setAttribute("r", s.radius);
        break;
      case "line":
        el = document.createElementNS(ns, "line");
        if (s.from) { el.setAttribute("x1", s.from[0]); el.setAttribute("y1", s.from[1]); }
        if (s.to) { el.setAttribute("x2", s.to[0]); el.setAttribute("y2", s.to[1]); }
        break;
      case "polyline":
      case "polygon":
        el = document.createElementNS(ns, s.kind);
        if (s.points) el.setAttribute("points", s.points.map((pt) => pt.join(",")).join(" "));
        break;
      case "path":
        el = document.createElementNS(ns, "path");
        if (s.d) el.setAttribute("d", s.d);
        break;
      case "arc": {
        el = document.createElementNS(ns, "path");
        const [cx, cy] = s.center || [0, 0];
        const r = s.radius || 0;
        const a0 = s.startAngle || 0, a1 = s.endAngle || 0;
        const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
        const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
        const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
        el.setAttribute("d", `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1}`);
        break;
      }
      default:
        el = document.createElementNS(ns, "g");
    }
    paint(el);
    return el;
  }

  // ---------- markdown mini-renderer ----------
  function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function miniMarkdown(src) {
    let out = escapeHtml(String(src ?? ""));
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\n/g, "<br>");
    return out;
  }

  // ---------- renderer ----------
  function render(node) {
    if (!node || !node.__node) {
      const d = document.createElement("span");
      d.textContent = String(node ?? "");
      return d;
    }
    const p = node.props || {};
    let el;
    switch (node.type) {
      case "row":
      case "col":
      case "box":
      case "frame": {
        el = document.createElement("div");
        el.className = "em-box em-" + node.type;
        el.style.display = "flex";
        el.style.flexDirection = node.type === "row" ? "row" : "column";
        if (node.type === "frame" && p.stickyTop !== undefined) { el.style.position = "sticky"; el.style.top = p.stickyTop + "px"; el.style.zIndex = "5"; }
        applyBox(el, p);
        for (const c of node.children || []) el.appendChild(render(c));
        break;
      }
      case "text": {
        el = document.createElement("span");
        el.className = "em-text";
        el.textContent = p.content;
        textProps(el, p);
        if (p.wrap) el.style.overflowWrap = "anywhere";
        if (p.noWrap) el.style.whiteSpace = "nowrap";
        applyBox(el, p); // pin/w on text nodes (overlay labels)
        break;
      }
      case "button":
      case "iconButton": {
        el = document.createElement("button");
        el.className = "em-btn" + (p.size ? " em-btn-" + p.size : "");
        el.textContent = String(p.text ?? p.icon ?? "");
        if (p.disabled) el.disabled = true;
        if (p.variant) el.dataset.variant = p.variant;
        el.addEventListener("click", (ev) => { ev.stopPropagation(); if (typeof p.onPress === "function") p.onPress(); });
        break;
      }
      case "tabs": {
        el = document.createElement("div");
        el.className = "em-tabs";
        el.setAttribute("role", "tablist");
        for (const item of p.items || []) {
          const b = document.createElement("button");
          b.className = "em-tab" + (p.value === item.id ? " active" : "");
          b.textContent = String(item.label ?? item.id);
          b.dataset.tabId = String(item.id);
          b.addEventListener("click", () => { if (typeof p.onChange === "function") p.onChange({ kind: "change", value: item.id }); });
          el.appendChild(b);
        }
        break;
      }
      case "select": {
        el = document.createElement("select");
        el.className = "em-select";
        if (p.placeholder) {
          const ph = document.createElement("option");
          ph.value = ""; ph.textContent = p.placeholder; ph.disabled = true; ph.selected = p.value == null || p.value === "";
          el.appendChild(ph);
        }
        for (const o of p.options || []) {
          const opt = document.createElement("option");
          opt.value = String(o.value); opt.textContent = String(o.label ?? o.value);
          if (String(o.value) === String(p.value)) opt.selected = true;
          el.appendChild(opt);
        }
        el.addEventListener("change", () => { if (typeof p.onChange === "function") p.onChange({ kind: "change", value: el.value }); });
        break;
      }
      case "badge": {
        el = document.createElement("span");
        el.className = "em-badge" + (p.variant ? " v-" + p.variant : "");
        el.textContent = String(p.text ?? "");
        break;
      }
      case "table": {
        const wrap = document.createElement("div");
        wrap.className = "em-tablewrap" + (p.stickyHeader ? " sticky" : "");
        if (p.maxH !== undefined) { wrap.style.maxHeight = p.maxH + "px"; wrap.style.overflowY = "auto"; }
        if (p.w !== undefined) wrap.style.width = sizeVal(p.w);
        const tbl = document.createElement("table");
        tbl.className = "em-table" + (p.striped ? " striped" : "") + (p.compact ? " compact" : "");
        const thead = document.createElement("thead");
        const htr = document.createElement("tr");
        for (const col of p.columns || []) {
          const th = document.createElement("th");
          th.textContent = String(col.title ?? col.key ?? "");
          if (col.width !== undefined) th.style.width = sizeVal(col.width);
          if (col.align === "end") th.style.textAlign = "right";
          if (col.sortable) {
            th.style.cursor = "pointer";
            th.dataset.sortKey = String(col.key);
            let dir = "asc";
            th.addEventListener("click", () => {
              dir = th.dataset.dir === "asc" ? "desc" : "asc";
              th.dataset.dir = dir;
              if (typeof p.onSort === "function") p.onSort({ kind: "sort", key: col.key, dir });
            });
          }
          htr.appendChild(th);
        }
        thead.appendChild(htr);
        tbl.appendChild(thead);
        const tbody = document.createElement("tbody");
        const keyField = p.rowKey || "id";
        for (const row of p.rows || []) {
          const tr = document.createElement("tr");
          const rk = String(row[keyField] ?? "");
          tr.dataset.key = rk;
          if (p.selectedKey != null && rk === String(p.selectedKey)) tr.className = "sel";
          for (const col of p.columns || []) {
            const td = document.createElement("td");
            const v = row[col.key];
            td.textContent = v == null ? "" : String(v);
            if (col.align === "end") td.style.textAlign = "right";
            tr.appendChild(td);
          }
          tr.addEventListener("click", () => { if (typeof p.onRowPress === "function") p.onRowPress({ kind: "press", key: rk }); });
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        el = wrap;
        break;
      }
      case "field": {
        el = document.createElement("input");
        el.className = "em-field";
        el.type = "text";
        el.value = p.editor && typeof p.editor.Text === "function" ? p.editor.Text() : String(p.value ?? "");
        if (p.size === "small") el.style.fontSize = "12px";
        if (p.w !== undefined) el.style.width = sizeVal(p.w);
        if (p.key) el.dataset.fieldKey = String(p.key);
        el.addEventListener("input", () => { if (p.editor && typeof p.editor.SetText === "function") p.editor.SetText(el.value); });
        el.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" && typeof p.onSubmit === "function") p.onSubmit({ kind: "submit", text: el.value });
        });
        break;
      }
      case "markdown": {
        el = document.createElement("div");
        el.className = "em-md";
        el.innerHTML = miniMarkdown(p.source);
        if (p.size === "small") el.style.fontSize = "12px";
        break;
      }
      case "canvas": {
        el = document.createElement("div");
        el.className = "em-canvas";
        el.style.position = "relative";
        if (p.w !== undefined) el.style.width = sizeVal(p.w);
        if (p.h !== undefined) el.style.height = sizeVal(p.h);
        const vb = p.viewBox || [p.w || 100, p.h || 100];
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", `0 0 ${vb[0]} ${vb[1]}`);
        svg.setAttribute("width", "100%");
        svg.setAttribute("height", "100%");
        svg.setAttribute("preserveAspectRatio", "none");
        for (const s of p.shapes || []) svg.appendChild(renderShape(s));
        el.appendChild(svg);
        for (const c of node.children || []) el.appendChild(render(c)); // overlay children (may carry pin)
        break;
      }
      case "collapsible": {
        el = document.createElement("details");
        el.className = "em-collapsible";
        if (p.open) el.open = true;
        const sum = document.createElement("summary");
        sum.textContent = String(p.label ?? p.title ?? "details");
        el.appendChild(sum);
        for (const c of p.children || node.children || []) el.appendChild(render(c));
        break;
      }
      case "progressBar": {
        el = document.createElement("div");
        el.className = "em-progress";
        const inner = document.createElement("div");
        inner.className = "em-progress-inner";
        const max = p.max || 100;
        inner.style.width = Math.min(100, ((p.value || 0) / max) * 100) + "%";
        el.appendChild(inner);
        if (p.h !== undefined) el.style.height = p.h + "px";
        break;
      }
      case "spacer": {
        el = document.createElement("div");
        el.className = "em-spacer";
        el.style.flex = "1";
        break;
      }
      case "divider": {
        el = document.createElement("div");
        el.className = "em-divider";
        break;
      }
      case "icon": {
        el = document.createElement("span");
        el.className = "em-icon";
        el.textContent = "▩";
        break;
      }
      default: {
        el = document.createElement("div");
        el.className = "em-unknown";
        el.textContent = "[" + node.type + "]";
        for (const c of node.children || []) el.appendChild(render(c));
      }
    }
    return el;
  }

  // ---------- plugin stub ----------
  const pluginStub = {
    defineWindow: (fn) => fn,
    defineApp: (fn) => fn,
  };

  window.__emuUi = emu;
  window.__pluginStub = pluginStub;
  window.__renderNode = render;
})();