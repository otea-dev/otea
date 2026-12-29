// What runs inside the page for cut-text-check.mjs: every visible text, measured against what can cut,
// cover or squeeze it. Self-contained (Playwright serialises it).
export function scan({ names }) {
  const found = [];
  const W = document.documentElement.clientWidth;
  const style = new Map();
  const css = (el) => {
    let s = style.get(el);
    if (!s) {
      s = getComputedStyle(el);
      style.set(el, s);
    }
    return s;
  };
  const up = (el) => el.parentElement;
  const short = (el) => {
    const cls = [...(el.classList ?? [])]
      .filter((c) => !/^(on|sel|open|active|is-|has-)/.test(c))
      .slice(0, 3)
      .join('.');
    return el.tagName.toLowerCase() + (cls ? `.${cls}` : '');
  };
  const path = (el) => {
    const out = [];
    for (let e = el; e && e !== document.body && out.length < 4; e = up(e)) out.unshift(short(e));
    return out.join('>');
  };
  const hidden = (el) => {
    // What a closed <details> holds has boxes and is not drawn.
    if (!el.checkVisibility()) return true;
    for (let e = el; e; e = up(e)) {
      const s = css(e);
      if (s.display === 'none' || Number(s.opacity) < 0.05) return true;
      if (e.matches('[inert][aria-hidden="true"], .sr-only, .vh, .visually-hidden')) return true;
      const r = e.getBoundingClientRect();
      if (
        (r.width <= 1.5 || r.height <= 1.5) &&
        s.overflow !== 'visible' &&
        (s.position === 'absolute' || s.position === 'fixed' || r.height <= 1.5)
      )
        return true;
      if (s.clip !== 'auto' && /rect\(0px,? ?0px|rect\(1px,? ?1px/.test(s.clip)) return true;
    }
    return css(el).visibility !== 'visible';
  };
  // The boxes that can cut what is in `el`, nearest first; an absolute or fixed box escapes the ones
  // that are not its containing block.
  const clippers = (el) => {
    const out = [];
    let loose = null;
    for (let e = el; e && e !== document.documentElement; e = up(e)) {
      const s = css(e);
      const contains =
        s.transform !== 'none' || s.filter !== 'none' || /paint|strict|content/.test(s.contain);
      const holds =
        loose === 'fixed'
          ? contains
          : loose === 'absolute'
            ? contains || s.position !== 'static'
            : true;
      if (holds) {
        loose = null;
        const x = s.overflowX !== 'visible';
        const y = s.overflowY !== 'visible';
        const inset = /^inset\(([^)]*?)(round[^)]*)?\)/.exec(s.clipPath);
        if ((x || y || inset) && !(e === document.body)) {
          const r = e.getBoundingClientRect();
          const box = {
            el: e,
            left: r.left + parseFloat(s.borderLeftWidth),
            right: r.right - parseFloat(s.borderRightWidth),
            top: r.top + parseFloat(s.borderTopWidth),
            bottom: r.bottom - parseFloat(s.borderBottomWidth),
            x,
            y,
            scrollX: /auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1,
            scrollY: /auto|scroll/.test(s.overflowY),
          };
          if (inset) {
            const v = inset[1].trim().split(/\s+/);
            const at = (t, size) =>
              t?.endsWith('%') ? (parseFloat(t) / 100) * size : parseFloat(t ?? '0') || 0;
            const [t, rg = t, b = t, l = rg] = v;
            const cut = {
              ...box,
              x: true,
              y: true,
              scrollX: false,
              scrollY: false,
              left: r.left + at(l, r.width),
              right: r.right - at(rg, r.width),
              top: r.top + at(t, r.height),
              bottom: r.bottom - at(b, r.height),
            };
            out.push(cut);
          }
          if (x || y) out.push(box);
        }
      }
      if (s.position === 'fixed') loose = 'fixed';
      else if (s.position === 'absolute' && loose !== 'fixed') loose = 'absolute';
    }
    return out;
  };
  const layerOf = (el) => {
    for (let e = el; e && e !== document.body; e = up(e)) {
      const s = css(e);
      if (s.position === 'fixed' || s.position === 'sticky') return e;
      if (e.matches('[role="dialog"], [role="menu"], [role="listbox"], dialog')) return e;
    }
    return document.body;
  };
  const blockOf = (el) => {
    let e = el;
    while (e && /^(inline|contents)$/.test(css(e).display)) e = up(e);
    return e ?? el;
  };
  const ellipsisOf = (el) => {
    const block = blockOf(el);
    const s = css(block);
    if (s.textOverflow === 'ellipsis' && s.overflowX !== 'visible' && !/flex|grid/.test(s.display))
      return { kind: 'line', el: block };
    for (let e = el, n = 0; e && n < 4; e = up(e), n++)
      if (css(e).webkitLineClamp !== 'none') return { kind: 'clamp', el: e };
    return null;
  };
  const rectsOf = (node, from, to) => {
    const range = document.createRange();
    if (from === undefined) range.selectNodeContents(node);
    else {
      range.setStart(node, from);
      range.setEnd(node, to);
    }
    return [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 2);
  };
  const CODE =
    'pre, code, .diff, .code, .cm-editor, textarea, .rc-scroll, [class*="diff-"], [class*="codeview"], svg';

  const panel = (e) => {
    if (css(e).backgroundColor === 'rgba(0, 0, 0, 0)') return false;
    const r = e.getBoundingClientRect();
    return r.height > innerHeight * 0.6 && r.width > 250;
  };
  const covered = (el, rect) => {
    const x = Math.min(Math.max(rect.left + Math.min(rect.width, 40) / 2, 1), W - 1);
    const y = Math.min(Math.max(rect.top + rect.height / 2, 80), innerHeight - 80);
    for (const top of document.elementsFromPoint(x, y)) {
      if (el.contains(top) || top.contains(el)) return false;
      if (panel(top)) return true;
    }
    return false;
  };
  const texts = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement;
    const text = node.data.replace(/\s+/g, ' ').trim();
    if (!el || !text || el.closest('script, style, option, noscript, .gd-sr')) continue;
    // A lone separator is hung out of its line on purpose.
    if (/^[·•›‹|/]$/.test(text) || hidden(el)) continue;
    const rects = rectsOf(node);
    if (!rects.length) continue;
    // Wholly off the window to a side: a drawer or a page that is put away.
    if (rects.every((r) => r.right <= 0 || r.left >= W)) continue;
    // Under a panel that lies over its view (the item's sheet over the list): nobody sees it.
    if (covered(el, rects[0])) continue;
    texts.push({ node, el, text, rects, clips: clippers(el), code: !!el.closest(CODE) });
  }

  const add = (kind, t, detail, rect) =>
    found.push({
      kind,
      sel: path(t.el),
      text: t.text.slice(0, 90),
      detail,
      rect: rect && [rect.left, rect.top, rect.width, rect.height].map(Math.round),
    });

  // The part of each line that can be seen.
  for (const t of texts) {
    const ellipsis = ellipsisOf(t.el);
    t.ellipsis = ellipsis;
    t.seen = [];
    let worst = null;
    for (const r of t.rects) {
      let { left, right, top, bottom } = r;
      // Line boxes are taller than their glyphs: the middle of the line is what counts.
      const inset = r.height * 0.18;
      let gone = false;
      // Past a box that scrolls on an axis, what is around it cuts nothing: it can be scrolled to.
      let rollsX = false;
      let rollsY = false;
      for (const c of t.clips) {
        const own = ellipsis && (c.el === ellipsis.el || ellipsis.el.contains(c.el));
        if (c.y && !rollsY) {
          rollsY = c.scrollY;
          const over = Math.max(c.top - (top + inset), bottom - inset - c.bottom);
          // Above or below the whole box: folded, scrolled or clamped away.
          if (bottom - inset <= c.top || top + inset >= c.bottom) gone = true;
          else if (over > 1.5 && !c.scrollY && !own)
            worst = worst ?? { axis: 'y', by: over, box: c.el };
          if (!c.scrollY) {
            top = Math.max(top, c.top);
            bottom = Math.min(bottom, c.bottom);
          }
        }
        if (c.x && !gone && !rollsX) {
          rollsX = c.scrollX;
          const over = Math.max(c.left - left, right - c.right);
          if (over > 1.5 && !own && !(t.code && c.scrollX))
            if (!worst || worst.axis === 'y' || over > worst.by)
              worst = {
                axis: c.scrollX ? 'x-scroll' : 'x',
                by: over,
                box: c.el,
                left: c.left > left,
              };
          if (!c.scrollX) {
            left = Math.max(left, c.left);
            right = Math.min(right, c.right);
          }
        }
        if (gone) break;
      }
      if (gone) continue;
      if (right - left > 0.5) t.seen.push({ left, right, top, bottom, h: bottom - top });
    }
    if (worst)
      add(
        worst.axis === 'x-scroll' ? 'scrolls-sideways' : 'clipped',
        t,
        `${Math.round(worst.by)}px ${worst.axis}${worst.left ? ' from the left' : ''} by ${path(worst.box)}`,
        t.rects[0],
      );

    // Cut by an ellipsis or a line clamp: how much is left to read.
    if (ellipsis) {
      const box = ellipsis.el.getBoundingClientRect();
      const s = css(ellipsis.el);
      const em = parseFloat(s.fontSize);
      const right = Math.min(box.right, ...t.clips.filter((c) => c.x).map((c) => c.right));
      const bottom = box.bottom;
      const cutAt =
        ellipsis.kind === 'line'
          ? ellipsis.el.scrollWidth > ellipsis.el.clientWidth + 0.5
          : ellipsis.el.scrollHeight > ellipsis.el.clientHeight + 2;
      if (cutAt) {
        const data = t.node.data;
        let visible = 0;
        let total = 0;
        let firstCut = -1;
        for (let i = 0; i < data.length; i++) {
          if (/\s/.test(data[i])) continue;
          total++;
          const r = rectsOf(t.node, i, i + 1)[0];
          const ok =
            r &&
            (ellipsis.kind === 'line'
              ? r.right <= right - em * 0.8
              : r.bottom <= bottom + 2 && r.right <= right + 1);
          if (ok) visible++;
          else if (firstCut < 0) firstCut = i;
        }
        if (firstCut >= 0) {
          const low = data.toLowerCase();
          const name = names.find((n) => {
            const at = low.indexOf(n.toLowerCase());
            return at >= 0 && at + n.length > firstCut;
          });
          const num = [...data.matchAll(/\b(Ronda \d+|Round \d+|[A-Z]{2,6}-\d+|\d+)\b/g)].find(
            (m) => m.index + m[0].length > firstCut && m.index <= firstCut,
          );
          const shown = data.slice(0, firstCut).trim();
          if (visible < 6 || visible < total / 3 || name || num)
            add(
              'stub',
              t,
              `shows "${shown}…" ${visible}/${total}, ${Math.round(box.width)}px${name ? `, cuts the name "${name}"` : ''}${num ? `, cuts "${num[0]}"` : ''}`,
              t.rects[0],
            );
        }
      }
    }

    // Out of the window.
    const out = t.seen.find((r) => r.right > W + 1.5 || r.left < -1.5);
    if (out && !t.code)
      add(
        'out-of-window',
        t,
        `${Math.round(Math.max(out.right - W, -out.left))}px past the window`,
        t.rects[0],
      );
  }

  // Past the side of its panel while nothing clips it.
  const panels = [
    ...document.querySelectorAll('.rail, .listcol, .sheet, [role="dialog"], [role="menu"]'),
  ];
  for (const t of texts) {
    const panel = panels.filter((p) => p.contains(t.el)).at(-1);
    if (!panel || t.code) continue;
    const box = panel.getBoundingClientRect();
    const r = t.seen.find((r) => r.right > box.right + 1.5 || r.left < box.left - 1.5);
    if (r && !t.clips.some((c) => c.x && c.scrollX && panel.contains(c.el)))
      add(
        'out-of-panel',
        t,
        `${Math.round(Math.max(r.right - box.right, box.left - r.left))}px past ${short(panel)}`,
        t.rects[0],
      );
  }

  // One text over another, or under a control.
  const boxes = [];
  // What of a box is on screen now: what was scrolled out of its pane covers nothing.
  const onScreen = (rect, clips) => {
    let { left, right, top, bottom } = rect;
    for (const c of clips) {
      if (c.x) {
        left = Math.max(left, c.left);
        right = Math.min(right, c.right);
      }
      if (c.y) {
        top = Math.max(top, c.top);
        bottom = Math.min(bottom, c.bottom);
      }
    }
    return right - left > 0.5 && bottom - top > 0.5 ? { left, right, top, bottom } : null;
  };
  for (const t of texts)
    for (const r of t.seen.map((r) => onScreen(r, t.clips)).filter(Boolean))
      boxes.push({
        t,
        el: t.el,
        left: r.left,
        right: r.right,
        top: r.top + (r.bottom - r.top) * 0.22,
        bottom: r.bottom - (r.bottom - r.top) * 0.22,
        layer: layerOf(t.el),
      });
  for (const el of document.querySelectorAll('button, input, select, [role="button"], a.btn')) {
    if (hidden(el)) continue;
    const whole = el.getBoundingClientRect();
    if (whole.width < 6 || whole.height < 6 || covered(el, whole)) continue;
    const r = onScreen(whole, clippers(el));
    if (!r) continue;
    const s = css(el);
    // A row that is one big button, or a bare text button, is read by its words.
    const drawn = s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderTopWidth) > 0;
    if (!drawn || whole.height > 56 || el.textContent.length > 60) continue;
    boxes.push({
      control: true,
      el,
      left: r.left + 2,
      right: r.right - 2,
      top: r.top + 3,
      bottom: r.bottom - 3,
      layer: layerOf(el),
    });
  }
  boxes.sort((a, b) => a.top - b.top);
  const said = new Set();
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let j = i + 1; j < boxes.length && boxes[j].top < a.bottom; j++) {
      const b = boxes[j];
      if (a.control && b.control) continue;
      if (a.layer !== b.layer || a.el === b.el) continue;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w <= 2 || h <= 2) continue;
      const x = Math.max(a.left, b.left) + w / 2;
      const y = Math.max(a.top, b.top) + h / 2;
      const top = document.elementFromPoint(x, y);
      if (top) {
        const of = (q) => q.el.contains(top) || top.contains(q.el);
        if (!of(a) && !of(b)) continue;
      }
      const t = a.t ?? b.t;
      const other = a.t ? b : a;
      const what = other.t
        ? other.t.text.slice(0, 40)
        : other.el.getAttribute('aria-label') || other.el.textContent.slice(0, 40);
      const key = `${path(t.el)}|${path(other.el)}`;
      if (said.has(key)) continue;
      said.add(key);
      add(
        'overlap',
        t,
        `${Math.round(w)}x${Math.round(h)}px with ${other.control ? 'control ' : ''}"${what}" (${path(other.el)})`,
        t.rects[0],
      );
    }
  }

  // Broken inside a word, a word a line, or squeezed with room to spare beside it.
  const blocks = new Map();
  for (const t of texts) {
    if (t.code) continue;
    const b = blockOf(t.el);
    if (!blocks.has(b)) blocks.set(b, []);
    blocks.get(b).push(t);
  }
  const taken = boxes;
  for (const [block, list] of blocks) {
    const lines = [];
    let words = 0;
    for (const t of list) {
      for (const m of t.node.data.matchAll(/\S+/g)) {
        words++;
        const rs = rectsOf(t.node, m.index, m.index + m[0].length);
        if (rs.length > 1 && !/[-/_.\\:@]/.test(m[0]) && Math.abs(rs[0].top - rs.at(-1).top) > 4)
          add('word-broken', t, `"${m[0]}" split over ${rs.length} lines`, rs[0]);
      }
      for (const r of t.seen)
        if (!lines.some((l) => Math.abs(l - r.top) < r.h * 0.6)) lines.push(r.top);
    }
    const r = block.getBoundingClientRect();
    if (lines.length >= 3 && words / lines.length <= 1.35 && words > 2)
      add(
        'word-per-line',
        list[0],
        `${words} words on ${lines.length} lines, ${Math.round(r.width)}px`,
        r,
      );
    // Cut or wrapped before the width it has: free room at its side in the same row or box.
    const cut = list.find((t) => {
      const e = t.ellipsis?.el;
      return e && (e.scrollWidth > e.clientWidth + 0.5 || e.scrollHeight > e.clientHeight + 2);
    });
    if (lines.length < 2 && !cut) continue;
    if (block.querySelector('br') || /pre/.test(css(block).whiteSpace)) continue;
    // What it needs on one line: its lines laid end to end.
    const need = lines.reduce((sum, top) => {
      const on = list.flatMap((t) => t.seen).filter((l) => Math.abs(l.top - top) < l.h * 0.6);
      return sum + Math.max(...on.map((l) => l.right)) - Math.min(...on.map((l) => l.left));
    }, 0);
    // A drawn box (a card, a dialog) is as far as its words can go: room outside it is not theirs.
    const boxed = (e) =>
      parseFloat(css(e).borderRightWidth) > 0 ||
      css(e).backgroundColor !== 'rgba(0, 0, 0, 0)' ||
      css(e).boxShadow !== 'none';
    let row = boxed(block) ? null : up(block);
    // The padding of the boxes on the way up is theirs, never room for the words.
    let padded = 0;
    for (let n = 0; row && row !== document.body && n < 4; n++, row = boxed(row) ? null : up(row)) {
      const o = row.getBoundingClientRect();
      const free = o.right - padded - parseFloat(css(row).paddingRight) - r.right;
      padded += parseFloat(css(row).paddingRight);
      if (free < 24) continue;
      const beside = (q) =>
        q.right > r.right + 4 && q.left < o.right && q.top < r.bottom && q.bottom > r.top;
      // A column of a grid (or of a row that does not wrap) keeps its place at every height: what it
      // leaves empty beside this text is its own, never room for it.
      const columns =
        /grid/.test(css(row).display) ||
        (/flex/.test(css(row).display) &&
          css(row).flexWrap === 'nowrap' &&
          !/column/.test(css(row).flexDirection));
      const reserved =
        columns &&
        [...row.children].some((c) => {
          const q = c.getBoundingClientRect();
          return !c.contains(block) && q.width > 1 && q.left >= r.right - 4;
        });
      const busy =
        reserved ||
        taken.some((q) => !block.contains(q.el) && row.contains(q.el) && beside(q)) ||
        [...row.querySelectorAll('img, svg, canvas, input')].some(
          (e) => !block.contains(e) && !hidden(e) && beside(e.getBoundingClientRect()),
        );
      if (busy) break;
      const where = `in ${Math.round(r.width)}px, ${Math.round(free)}px free beside it in ${short(row)}`;
      if (cut) add('early-cut', cut, `«…» ${where}`, r);
      // A paragraph (more than a line of readable measure) may wrap where its measure says.
      else if (need <= r.width + free - 4 && need <= 640 && list[0].text.length <= 110)
        add(
          'early-wrap',
          list[0],
          `${lines.length} lines ${where}, one line needs ${Math.round(need)}px`,
          r,
        );
      break;
    }
  }

  // A list's column of what comes after the title (who asks, the age) wider than anything any row
  // says in it, beside a title that wraps or is cut: that room is the title's.
  const wideOf = (cell) => {
    const rects = [...cell.querySelectorAll('button, input, svg, img')].map((e) =>
      e.getBoundingClientRect(),
    );
    const w = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = w.nextNode(); node; node = w.nextNode())
      if (node.data.trim() && !hidden(node.parentElement)) rects.push(...rectsOf(node));
    if (!rects.length) return 0;
    const box = cell.getBoundingClientRect();
    return (
      Math.max(...rects.map((r) => Math.min(r.right, box.right))) -
      Math.min(...rects.map((r) => r.left))
    );
  };
  for (const list of document.querySelectorAll('.lanes')) {
    if (!list.checkVisibility()) continue;
    const rows = [...list.querySelectorAll(':scope > .row:not(.trow, .ghost)')].filter((r) =>
      r.checkVisibility(),
    );
    const long = rows
      .map((r) => r.querySelector('.lift .t'))
      .find((t) => {
        if (!t || hidden(t)) return false;
        const line = parseFloat(css(t).lineHeight) || 23;
        return t.getBoundingClientRect().height > line * 1.5 || t.scrollHeight > t.clientHeight + 3;
      });
    if (!long) continue;
    for (const column of ['a', 'age']) {
      const cells = rows
        .map((r) => r.querySelector(`:scope > .lift > .${column}`))
        .filter((c) => c && c.getBoundingClientRect().width > 1);
      if (!cells.length) continue;
      const slack = Math.min(
        ...cells.map((c) => c.getBoundingClientRect().width - Math.max(...cells.map(wideOf))),
      );
      if (slack > 40)
        add(
          'loose-column',
          { el: cells[0], text: long.textContent.trim() },
          `${Math.round(slack)}px of the .${column} column empty in all ${cells.length} rows`,
          cells[0].getBoundingClientRect(),
        );
    }
  }

  // A control past the side of the card or the bar it stands in.
  const framed = (e) =>
    parseFloat(css(e).borderRightWidth) > 0 ||
    parseFloat(css(e).borderBottomWidth) > 0 ||
    css(e).backgroundColor !== 'rgba(0, 0, 0, 0)' ||
    css(e).boxShadow !== 'none';
  for (const el of document.querySelectorAll(
    'button, input, select, textarea, a.btn, [role="button"]',
  )) {
    if (hidden(el) || /absolute|fixed/.test(css(el).position)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.right <= 0 || r.left >= W) continue;
    let box = up(el);
    for (; box && box !== document.body; box = up(box)) {
      const s = css(box);
      // Past a box that scrolls sideways or floats over the page, the frame around it says nothing.
      if (/auto|scroll/.test(s.overflowX) || /absolute|fixed/.test(s.position)) {
        if (!framed(box)) box = null;
        break;
      }
      if (framed(box) && s.display !== 'inline' && s.display !== 'contents') break;
    }
    if (!box || box === document.body || /auto|scroll/.test(css(box).overflowX)) continue;
    const o = box.getBoundingClientRect();
    const out = Math.max(r.right - o.right, o.left - r.left);
    // A negative margin hangs a control out on purpose, to line its words up with the text around.
    const hung = Math.max(-parseFloat(css(el).marginLeft), -parseFloat(css(el).marginRight), 0);
    if (out > hung + 1.5)
      add(
        'control-out',
        { el, text: el.getAttribute('aria-label') || el.textContent.trim() },
        `${Math.round(out)}px past ${path(box)}`,
        r,
      );
  }

  // A placeholder or a chosen value wider than its field.
  const ctx = document.createElement('canvas').getContext('2d');
  for (const el of document.querySelectorAll('input, select')) {
    if (hidden(el) || /checkbox|radio|file|hidden|range|color/.test(el.type)) continue;
    const s = css(el);
    const text =
      el.tagName === 'SELECT' ? el.selectedOptions[0]?.textContent : el.value || el.placeholder;
    if (!text || !el.clientWidth) continue;
    ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    const need = ctx.measureText(text).width;
    if (need > room + 2)
      add(
        'field-cut',
        { el, text },
        `needs ${Math.round(need)}px, has ${Math.round(room)}px`,
        el.getBoundingClientRect(),
      );
  }

  const over = document.documentElement.scrollWidth - W;
  if (over > 1)
    found.push({ kind: 'page-scrolls-sideways', sel: 'html', text: '', detail: `${over}px` });
  return found;
}
