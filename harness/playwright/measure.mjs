// In-page layout measurements shared by the harness scenarios (readability, sizes, docked): what a viewer would see, as numbers. Each helper runs in
// the frame through `frame.evaluate` (no injected script, so the page's CSP is untouched) and returns plain data.
// Screen coordinates throughout, so a threshold means the same at every zoom.

/** Pairwise overlap count between the visible elements matching `a` (and, when `b` is given, between `a` and `b`). */
export function boxOverlaps(frame, a, b) {
  return frame.evaluate(([sa, sb]) => {
    const boxes = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect());
    const hit = (p, q) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
    const xs = boxes(sa);
    if (!sb) {
      let n = 0;
      for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) if (hit(xs[i], xs[j])) n++;
      return n;
    }
    const ys = boxes(sb);
    let n = 0;
    for (const p of xs) for (const q of ys) if (hit(p, q)) n++;
    return n;
  }, [a, b]);
}

/** The React Flow viewport's zoom. */
export function viewportScale(frame) {
  return frame.evaluate(() => {
    const v = document.querySelector('.react-flow__viewport');
    return v ? new DOMMatrixReadOnly(getComputedStyle(v).transform).a : 1;
  });
}

/** The smallest on-screen font size (px) among the visible elements matching `selector`, zoom included. */
export function effectivePx(frame, selector) {
  return frame.evaluate((sel) => {
    const v = document.querySelector('.react-flow__viewport');
    const scale = v ? new DOMMatrixReadOnly(getComputedStyle(v).transform).a : 1;
    const sizes = [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length).map((e) => parseFloat(getComputedStyle(e).fontSize) * scale);
    return sizes.length ? Math.min(...sizes) : null;
  }, selector);
}

/** Elements matching `selector` whose text overflows their box (clipped or ellipsized). */
export function truncated(frame, selector) {
  return frame.evaluate((sel) => [...document.querySelectorAll(sel)]
    .filter((e) => e.getClientRects().length && (e.scrollWidth > e.clientWidth + 0.5 || e.scrollHeight > e.clientHeight + 0.5))
    .map((e) => (e.textContent ?? '').trim().slice(0, 60)), selector);
}

/**
 * Everything about a rendered map: scale, node name px, visible edge labels, label overlaps, edge crossings and edges
 * through a node. `viewQuery` is the `?project=…&view=…` of the rendered view, used to look up each edge's endpoints.
 */
export async function mapMetrics(frame, viewQuery) {
  return frame.evaluate(async (q) => {
    const view = (await (await fetch(`api/view?${q}`)).json()).view;
    const defs = view.edges ?? [];
    const v = document.querySelector('.react-flow__viewport');
    const scale = v ? new DOMMatrixReadOnly(getComputedStyle(v).transform).a : 1;
    const shown = (e) => e.getClientRects().length > 0;
    const stage = document.querySelector('.atlas-map').getBoundingClientRect();
    const nodes = new Map([...document.querySelectorAll('.react-flow__node-element')].map((e) => [e.getAttribute('data-id'), e]));
    const hit = (p, r) => p.left < r.right - 1 && r.left < p.right - 1 && p.top < r.bottom - 1 && r.top < p.bottom - 1;
    const labels = [...document.querySelectorAll('.atlas-edge')].filter(shown).map((e) => e.getBoundingClientRect());
    const boxes = [...nodes.values()].map((e) => e.getBoundingClientRect());
    let labelLabel = 0;
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) if (hit(labels[i], labels[j])) labelLabel++;
    let labelNode = 0;
    for (const l of labels) for (const b of boxes) if (hit(l, b)) labelNode++;

    // Polylines: M, every L point and every Q control point (the corner), in screen coordinates.
    const lines = [...document.querySelectorAll('.react-flow__edge')].map((g) => {
      const path = g.querySelector('.react-flow__edge-path');
      const d = path?.getAttribute('d') ?? '';
      const m = path.getScreenCTM();
      const nums = [...d.matchAll(/([MLQ])\s*(-?[\d.]+)[ ,](-?[\d.]+)(?:\s+(-?[\d.]+)[ ,](-?[\d.]+))?/g)];
      const pts = nums.map((x) => [Number(x[2]), Number(x[3])]).map(([px, py]) => [m.a * px + m.c * py + m.e, m.b * px + m.d * py + m.f]);
      const def = defs[Number(g.getAttribute('data-id').slice(1))];
      return { pts, from: def?.from, to: def?.to };
    });
    const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    const cross = (p, q, r, s) => { const d1 = side(p, q, r); const d2 = side(p, q, s); const d3 = side(r, s, p); const d4 = side(r, s, q); return d1 * d2 < 0 && d3 * d4 < 0; };
    let crossings = 0;
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      for (let a = 0; a + 1 < lines[i].pts.length; a++) for (let b = 0; b + 1 < lines[j].pts.length; b++) if (cross(lines[i].pts[a], lines[i].pts[a + 1], lines[j].pts[b], lines[j].pts[b + 1])) crossings++;
    }
    let throughNodes = 0;
    for (const l of lines) {
      for (const [id, el] of nodes) {
        if (id === l.from || id === l.to) continue;
        const r = el.getBoundingClientRect();
        const box = { left: r.left + 2, right: r.right - 2, top: r.top + 2, bottom: r.bottom - 2 };
        const inside = (p) => p[0] > box.left && p[0] < box.right && p[1] > box.top && p[1] < box.bottom;
        let crosses = false;
        for (let a = 0; a + 1 < l.pts.length && !crosses; a++) {
          const [p, s] = [l.pts[a], l.pts[a + 1]];
          const lo = [Math.min(p[0], s[0]), Math.min(p[1], s[1])];
          const hi = [Math.max(p[0], s[0]), Math.max(p[1], s[1])];
          crosses = inside(p) || inside(s) || (lo[0] < box.right && hi[0] > box.left && lo[1] < box.bottom && hi[1] > box.top);
        }
        if (crosses) throughNodes++;
      }
    }
    const names = [...document.querySelectorAll('.react-flow__node-element .atlas-node-name')].filter(shown).map((e) => parseFloat(getComputedStyle(e).fontSize) * scale);
    const insp = document.querySelector('.atlas-inspector')?.getBoundingClientRect();
    const clearRight = insp ? Math.min(stage.right, insp.left) : stage.right;
    const banner = document.querySelector('.atlas-focus-banner')?.getBoundingClientRect();
    const clear = [...nodes.values()].filter((e) => { const r = e.getBoundingClientRect(); return r.left >= stage.left - 0.5 && r.top >= stage.top - 0.5 && r.right <= clearRight + 0.5 && r.bottom <= stage.bottom + 0.5 && !(banner && hit(r, banner)); }).length;
    const inStage = [...nodes.values()].filter((e) => { const r = e.getBoundingClientRect(); return r.left >= stage.left - 0.5 && r.top >= stage.top - 0.5 && r.right <= stage.right + 0.5 && r.bottom <= stage.bottom + 0.5; }).length;
    return {
      scale: Number(scale.toFixed(3)),
      nodes: nodes.size,
      nodesInStage: inStage,
      /** Nodes inside the stage and clear of the Inspector (over its right side) and of the focus banner (over its top). */
      nodesClear: clear,
      edges: lines.length,
      namePx: names.length ? Number(Math.min(...names).toFixed(1)) : null,
      visibleLabels: labels.length,
      labelLabel,
      labelNode,
      crossings,
      throughNodes,
      truncatedLabels: [...document.querySelectorAll('.atlas-edge span')].filter((e) => shown(e) && e.scrollWidth > e.clientWidth + 0.5).length,
    };
  }, viewQuery);
}

/**
 * The flow's rendered labels: the clipped ones, label-label overlaps, labels reaching down into the next step's arrow,
 * self labels reaching the next lifeline, and each label's text (in step order).
 */
export function flowMetrics(frame) {
  return frame.evaluate(() => {
    const labels = [...document.querySelectorAll('.atlas-flow-label')];
    const clipped = labels.filter((e) => [e, ...e.querySelectorAll('span')].some((s) => s.scrollWidth > s.clientWidth + 0.5 || s.scrollHeight > s.clientHeight + 0.5)).map((e) => (e.textContent ?? '').trim().slice(0, 60));
    const boxes = labels.map((e) => e.getBoundingClientRect());
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i]; const q = boxes[j];
      if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) overlaps++;
    }
    // A step's arrow row is marked by its numbered circle, in step order.
    const circles = [...document.querySelectorAll('svg circle[r="9"]')].map((c) => c.getBoundingClientRect());
    let overArrows = 0;
    for (let i = 0; i + 1 < boxes.length && i + 1 < circles.length; i++) if (boxes[i].bottom > circles[i + 1].top + 1) overArrows++;
    const lifelines = [...document.querySelectorAll('svg line[stroke-dasharray="4 4"]')].map((l) => l.getBoundingClientRect().left);
    let pastLifeline = 0;
    labels.forEach((e, i) => {
      if (e.style.transform !== 'translate(0px, -50%)') return; // self labels sit beside their loop
      const next = lifelines.filter((x) => x > boxes[i].left).sort((a, b) => a - b)[0];
      if (next !== undefined && boxes[i].right > next + 1) pastLifeline++;
    });
    return { labels: labels.length, clipped, overlaps, overArrows, pastLifeline, texts: labels.map((e) => (e.querySelector('span')?.textContent ?? '').trim()) };
  });
}

/** The frame's horizontal overflow in px (document scrollWidth over clientWidth). */
export function overflowX(frame) {
  return frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/**
 * Whether the flow's picture lies inside its stage horizontally: its first child carries the ZoomStage transform, so its
 * client rect is the picture on screen. `outsideX` is the px it extends past the stage's left or right edge.
 */
export function flowFit(frame) {
  return frame.evaluate(() => {
    const region = document.querySelector('[role="region"][aria-label$=": flow"]');
    const svg = region?.firstElementChild; // the picture: ZoomStage's transformed layer
    if (!region || !svg) return null;
    const s = region.getBoundingClientRect();
    const p = svg.getBoundingClientRect();
    return {
      scale: Number((p.width / svg.offsetWidth || 0).toFixed(3)),
      stage: [Math.round(s.width), Math.round(s.height)],
      picture: [Math.round(p.width), Math.round(p.height)],
      outsideX: Math.round(Math.max(0, s.left - p.left) + Math.max(0, p.right - s.right)),
    };
  });
}
