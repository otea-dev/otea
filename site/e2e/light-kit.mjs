// What the light's tests read from the page: where the light is, where the drawn lines are (the real SVG paths, as far as the pen has
// drawn them) and where the nodes stand, all in the viewport's coordinates, so a test can ask «is the light ON a line» and «is it
// ON the node» without knowing how the page is built.

// Runs in the page: one reading. `light` is the light's centre (null while it is not shown), `onLine` the distance to the nearest
// drawn line, `nodes` every node that is in, with its distance to the light, `lines` how many lines were measured.
export function readLights() {
  const out = { lights: [], nodes: [], lines: 0, scrollY, vh: innerHeight, vw: innerWidth };
  if (!window.__lightSamples) window.__lightSamples = new WeakMap();
  const cache = window.__lightSamples;
  const samplesOf = (p) => {
    let s = cache.get(p);
    if (s) return s;
    const len = p.getTotalLength();
    s = { len, pts: [] };
    const step = 2;
    for (let d = 0; d <= len + step; d += step) {
      const q = p.getPointAtLength(Math.min(d, len));
      s.pts.push([q.x, q.y, Math.min(d, len)]);
    }
    cache.set(p, s);
    return s;
  };
  // (the page is zoomed on a wide screen: its scripts see the page's own units, so the screen's transforms are put in them)
  const zoom =
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
  const lines = [];
  for (const p of document.querySelectorAll(
    '.spine .ln, .hold-lanes .ln, .spine .br, .hold-lanes .br, .sp-close .cl-rest',
  )) {
    const cs = getComputedStyle(p);
    if (cs.visibility === 'hidden') continue;
    const s = samplesOf(p);
    const dash = p.style.strokeDasharray;
    const first = dash && dash !== 'none' ? Number.parseFloat(dash) : s.len;
    const m = p.getScreenCTM();
    if (!m) continue;
    lines.push({ cls: p.getAttribute('class'), drawn: first, m, s });
  }
  out.lines = lines.length;
  const distTo = (x, y) => {
    let best = { d: Number.POSITIVE_INFINITY, cls: '' };
    for (const l of lines) {
      let ax = 0;
      let ay = 0;
      let have = false;
      for (const [px, py, at] of l.s.pts) {
        if (at > l.drawn + 0.5) break;
        const bx = (l.m.a * px + l.m.c * py + l.m.e) / zoom;
        const by = (l.m.b * px + l.m.d * py + l.m.f) / zoom;
        if (have) {
          const dx = bx - ax;
          const dy = by - ay;
          const k = Math.max(
            0,
            Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)),
          );
          const d = Math.hypot(ax + k * dx - x, ay + k * dy - y);
          if (d < best.d) best = { d, cls: l.cls };
        }
        ax = bx;
        ay = by;
        have = true;
      }
    }
    return best;
  };
  for (const e of document.querySelectorAll('.spine-top .lt, .spine-top .lt2')) {
    const op = Number.parseFloat(e.style.opacity || '1');
    if (getComputedStyle(e).visibility === 'hidden' || !(op > 0.05)) continue;
    const r = e.querySelector('.lt-core').getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const d = distTo(x, y);
    out.lights.push({
      x,
      y,
      op,
      onLine: d.d,
      line: d.cls,
      id: e.classList.contains('lt2') ? 'fork' : 'main',
    });
  }
  for (const n of document.querySelectorAll('.sn[data-on]')) {
    const c = n.querySelector('.halo') ?? n;
    const r = c.getBoundingClientRect();
    out.nodes.push({
      id: n.dataset.node,
      face: n.dataset.face ?? null,
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
    });
  }
  return out;
}
