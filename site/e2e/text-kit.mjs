// Text over text, found while a demo plays. A sampler runs inside the landing page every ~80 ms, reads
// the demo's frame (and the frames nested in it: the phone of the third demo) and lists the pairs of visible
// text blocks, from different elements, whose rectangles lie over each other by more than a couple of px.
//
// A text block is one line of a text node, its box cut to the glyphs' height (not the line box). It counts
// only while it is seen: effective opacity above 0.3, not hidden, not clipped away by an ancestor that
// clips, inside the frame's screen, and not under something opaque that is not part of it (a sheet or a
// dialog that covers it, a toast with a ground). Two blocks of the same element never count against each
// other (a paragraph's own lines).
//
// Used by e2e/text-over-text.e2e.mjs; also usable from a script: `await watchText(page, '#talk', {...})`.

// Runs in the page: everything it needs is inside it.
function sampler(sel, every, minOverlap) {
  const found = new Map(); // key -> record
  const t0 = performance.now();
  const state = { stop: false, samples: 0, steps: [] };

  const alphaOf = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return c === 'transparent' ? 0 : 1;
    const p = m[1].split(/[ ,/]+/).filter(Boolean);
    return p.length > 3 ? Number.parseFloat(p[3]) : 1;
  };
  const clips = (cs) =>
    ['hidden', 'clip', 'auto', 'scroll'].includes(cs.overflowX) ||
    ['hidden', 'clip', 'auto', 'scroll'].includes(cs.overflowY);
  // `inset(a b c d)` in px or %, of the box `box`: the rectangle it leaves
  const insetOf = (value, box) => {
    const m = value.match(/^inset\(([^)]*)\)/);
    if (!m) return null;
    const v = m[1]
      .trim()
      .split(/\s+round\s+/)[0]
      .trim()
      .split(/\s+/);
    const [t, r = t, b = t, l = r] = v;
    const px = (s, ref) =>
      s.endsWith('%') ? (Number.parseFloat(s) * ref) / 100 : Number.parseFloat(s);
    const out = {
      l: box.left + px(l, box.width),
      t: box.top + px(t, box.height),
      r: box.right - px(r, box.width),
      b: box.bottom - px(b, box.height),
    };
    // (a value this does not read, like a calc(), says nothing)
    return Object.values(out).every(Number.isFinite) ? out : null;
  };
  const label = (el) => {
    const bits = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3; n = n.parentElement, i++) {
      const c = [...n.classList].slice(0, 2).join('.');
      bits.unshift(n.tagName.toLowerCase() + (c ? `.${c}` : ''));
    }
    return bits.join('>');
  };

  const meet = (a, b) =>
    !a
      ? b
      : !b
        ? a
        : {
            l: Math.max(a.l, b.l),
            t: Math.max(a.t, b.t),
            r: Math.min(a.r, b.r),
            b: Math.min(a.b, b.b),
          };

  // What an element and everything round it do to its text in its own document: how much of it is left (opacity), what is
  // cut away (a box that clips, a clip-path that is an inset: a row that folds, a line that opens), whether it is there at all.
  function chainOf(el, win) {
    let op = 1;
    let clip = null;
    let gone = false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = win.getComputedStyle(n);
      op *= Number.parseFloat(c.opacity);
      if (c.display === 'none' || c.visibility === 'hidden') gone = true;
      if (clips(c)) {
        const q = n.getBoundingClientRect();
        clip = meet(clip, { l: q.left, t: q.top, r: q.right, b: q.bottom });
      }
      if (c.clipPath.startsWith('inset('))
        clip = meet(clip, insetOf(c.clipPath, n.getBoundingClientRect()));
    }
    return { op, clip, gone };
  }

  // Every visible text block of a document, with its box in the coordinates of `toTop` (the page's). `outer` is what the frame
  // the document stands in does to it from outside (its own chain, in the page's coordinates).
  function blocksOf(doc, toTop, outer, root = doc.body) {
    const win = doc.defaultView;
    const out = [];
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = doc.createRange();
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const text = t.nodeValue;
      if (!text?.trim()) continue;
      const el = t.parentElement;
      if (!el || el.closest('script, style, noscript, [data-text-ok]')) continue;
      const cs = win.getComputedStyle(el);
      if (cs.visibility !== 'visible' || cs.display === 'none') continue;
      const { op, clip, gone } = chainOf(el, win);
      if (gone || op * outer.op <= 0.3) continue;
      const fs = Number.parseFloat(cs.fontSize) || 12;
      range.selectNodeContents(t);
      for (const q of range.getClientRects()) {
        if (q.width < 2 || q.height < 2) continue;
        // the glyphs' height, centred on the line box
        const h = Math.min(q.height, fs * 0.72);
        const cy = q.top + q.height / 2;
        const view = { l: 0, t: 0, r: win.innerWidth, b: win.innerHeight };
        const r = meet(meet({ l: q.left, t: cy - h / 2, r: q.right, b: cy + h / 2 }, clip), view);
        if (r.r - r.l < 2 || r.b - r.t < 2) continue;
        const box = meet(toTop(r), outer.clip);
        if (box.r - box.l < 2 || box.b - box.t < 2) continue;
        out.push({ el, text: text.trim().slice(0, 40), r, doc, win, box });
      }
    }
    return out;
  }

  // Is the block under something opaque that is not part of it, at the point p of its own document?
  function covered(b, p) {
    const hit = b.doc.elementFromPoint(p.x, p.y);
    if (!hit || hit === b.el || b.el.contains(hit) || hit.contains(b.el)) return false;
    for (let n = hit; n && !n.contains(b.el); n = n.parentElement) {
      const c = b.win.getComputedStyle(n);
      if (alphaOf(c.backgroundColor) >= 0.9 || (c.backdropFilter && c.backdropFilter !== 'none'))
        return true;
    }
    return false;
  }

  function scan(frameEl, host) {
    const doc = frameEl.contentDocument;
    if (!doc?.body) return;
    let all = [];
    // a frame's text is seen through the frame: the opacity and the clips of the frame and what holds it count too, and its boxes
    // are put in the page's coordinates, where the page's own words over the demo (the sentence of the first demo, over its
    // thread) are measured, and what a sheet of the page covers is out of the count
    const visit = (f, toTop, outer) => {
      const inner = f.contentDocument;
      if (!inner?.body) return;
      const fr = f.getBoundingClientRect();
      const sx = f.clientWidth ? fr.width / f.clientWidth : 1;
      const sy = f.clientHeight ? fr.height / f.clientHeight : 1;
      const into = (r) => {
        const o = toTop({ l: 0, t: 0, r: 0, b: 0 });
        return {
          l: o.l + fr.left + r.l * sx,
          t: o.t + fr.top + r.t * sy,
          r: o.l + fr.left + r.r * sx,
          b: o.t + fr.top + r.b * sy,
        };
      };
      // (the frame's own chain is in the coordinates of the document that holds it)
      const mine = chainOf(f, f.ownerDocument.defaultView);
      // (a frame that is hidden, or that is not drawn, shows nothing of what is in it)
      if (mine.gone) return;
      const ctx = {
        op: outer.op * mine.op,
        clip: meet(outer.clip, mine.clip && toTop(mine.clip)),
      };
      all.push(...blocksOf(inner, into, ctx));
      for (const g of inner.querySelectorAll('iframe')) visit(g, into, ctx);
    };
    visit(frameEl, (r) => r, { op: 1, clip: null });
    const over = host?.querySelector('.wow[data-on]');
    if (over) {
      const dim = over.querySelector('.wow-dim');
      const dr = dim?.getBoundingClientRect();
      const dc = dim ? getComputedStyle(dim) : null;
      const cover = dc ? alphaOf(dc.backgroundColor) * Number.parseFloat(dc.opacity) : 0;
      if (dr && cover >= 0.97) {
        all = all.filter((b) => {
          const x = (b.box.l + b.box.r) / 2;
          const y = (b.box.t + b.box.b) / 2;
          return !(x > dr.left && x < dr.right && y > dr.top && y < dr.bottom);
        });
      }
      all.push(...blocksOf(document, (r) => r, { op: 1, clip: null }, over));
    }
    const step = doc.documentElement?.dataset.sceneStep ?? '';
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        if (a.el === b.el) continue;
        // a word drawn twice in one place (the copy of a row that goes while the row that stays is drawn: the app's own handoff)
        // is no collision of two texts: it is the same one
        if (a.text === b.text && Math.abs(a.box.l - b.box.l) < 6 && Math.abs(a.box.t - b.box.t) < 6)
          continue;
        const ox = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l);
        const oy = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t);
        if (ox <= minOverlap || oy <= minOverlap) continue;
        // the middle of what they share, in each one's own document
        const mid = (blk, other) => {
          const l = Math.max(blk.r.l, other.r.l);
          const r = Math.min(blk.r.r, other.r.r);
          const t = Math.max(blk.r.t, other.r.t);
          const b2 = Math.min(blk.r.b, other.r.b);
          return { x: (l + r) / 2, y: (t + b2) / 2 };
        };
        // two blocks of different documents: each is judged where it is in its own
        if (a.doc === b.doc) {
          const p = mid(a, b);
          if (covered(a, p) || covered(b, p)) continue;
        } else {
          const pa = { x: (a.r.l + a.r.r) / 2, y: (a.r.t + a.r.b) / 2 };
          const pb = { x: (b.r.l + b.r.r) / 2, y: (b.r.t + b.r.b) / 2 };
          if (covered(a, pa) || covered(b, pb)) continue;
        }
        const key = `${label(a.el)}|${a.text}|${label(b.el)}|${b.text}`;
        const rec = found.get(key) ?? {
          scene: sel,
          step,
          a: `${label(a.el)} «${a.text}»`,
          b: `${label(b.el)} «${b.text}»`,
          first: Math.round(performance.now() - t0),
          count: 0,
          worst: 0,
        };
        rec.count++;
        rec.last = Math.round(performance.now() - t0);
        rec.worst = Math.max(rec.worst, Math.round(Math.min(ox, oy)));
        rec.at = `${Math.round(ox)}x${Math.round(oy)} at ${Math.round(Math.max(a.box.l, b.box.l))},${Math.round(Math.max(a.box.t, b.box.t))}`;
        found.set(key, rec);
      }
    }
  }

  const tick = () => {
    if (state.stop) return;
    const host = document.querySelector(sel);
    const frame = host?.matches('iframe') ? host : host?.querySelector('iframe');
    if (frame) {
      try {
        scan(frame, host);
        state.samples++;
        const s = frame.contentDocument?.documentElement?.dataset.sceneStep;
        if (s && state.steps.at(-1) !== s) state.steps.push(s);
      } catch (e) {
        state.error = String(e);
      }
    }
    setTimeout(tick, every);
  };
  tick();
  return {
    stop() {
      state.stop = true;
    },
    report() {
      return {
        samples: state.samples,
        steps: state.steps,
        error: state.error,
        found: [...found.values()],
      };
    },
  };
}

// Starts the sampler for the frame inside `sel` (`#talk`, `#handoff`, `#phone`); `read()` gives what it found.
export async function watchText(page, sel, { every = 50, minOverlap = 2.5 } = {}) {
  const handle = `__textWatch_${sel.replace(/\W/g, '')}`;
  await page.addScriptTag({
    content: `window[${JSON.stringify(handle)}] = (${sampler.toString()})(${JSON.stringify(sel)}, ${every}, ${minOverlap});`,
  });
  return {
    read: () => page.evaluate((h) => window[h].report(), handle),
    stop: () => page.evaluate((h) => window[h].stop(), handle),
  };
}

export const describe = (rec) =>
  `${rec.scene} [${rec.step}] ${rec.a}  OVER  ${rec.b}  (${rec.at}, ${rec.count} samples, ${rec.first}-${rec.last} ms)`;
