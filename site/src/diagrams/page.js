/* The page's own movement, all of it from the reader's hand: the scroll carries the drawing from the
   first screen to «how it works» and turns the three beats, a finger held on a box lifts it, and a cord
   (the product's spring, site.js) ties the box in hand to its line in the file. */
(() => {
  const { Tie, reduced, clamp } = window.Otea;
  const top = document.querySelector('.dg-top');
  const stage = document.querySelector('.dg-stage');
  const plane = document.querySelector('.dg-plane');
  const how = document.querySelector('.dg-how');
  const screen = document.querySelector('.dg-screen');
  const move = document.querySelector('.dg-move');
  const intro = document.querySelector('.dg-intro');
  const file = document.querySelector('.dg-file');
  const head = document.querySelector('.site-head');
  const fig = document.getElementById('fig');
  const beats = [...document.querySelectorAll('.dg-beats li')];
  const note = document.querySelector('[data-note]');
  const notes = JSON.parse(note.dataset.notes);
  const narrow = matchMedia('(max-width: 1099px), (max-height: 619px)');
  const HEAD = 72;

  // ── the three beats ─────────────────────────────────────────────────────────────────────────────
  let beat = 0;
  let moved = false;
  let walking = false;
  function say() {
    note.textContent = beat < 2 && moved ? notes[1] : notes[beat];
  }
  function setBeat(n) {
    if (n === beat) return;
    beat = n;
    top.dataset.beat = String(n);
    beats.forEach((li, i) => {
      const button = li.firstElementChild;
      if (i === n) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    say();
    dispatchEvent(new CustomEvent('dg:beat', { detail: n }));
    held = null;
    tie(true);
    // the box it names may be on its way to its place
    follow(900);
  }
  // Where the page has to stand for a beat to be on.
  // ── where everything stands ─────────────────────────────────────────────────────────────────────
  // What the drawing's wide arrangement measures (figure.tsx), and how much of the window's height the
  // way from the first screen to «how it works» takes.
  const WIDE = { w: 800, box: 64, row: 184 };
  const TRAVEL = 0.7;
  let geo = null;
  let way = 0; // 0 the first screen, 1 «how it works»
  let wasParted = false;
  let mx = 0;
  let my = 0;
  const topIn = (el) => {
    let y = 0;
    for (; el && el !== screen; el = el.offsetParent) y += el.offsetTop;
    return y;
  };
  function measure() {
    if (narrow.matches) {
      if (geo) {
        for (const el of [move, file]) el.removeAttribute('style');
        top.style.removeProperty('--deep-on');
        top.removeAttribute('data-read');
        window.DG_VIEW = null;
      }
      geo = null;
      return;
    }
    const W = screen.clientWidth;
    const H = screen.clientHeight;
    // the stage of «how it works»: the file, and the drawing beside it, both cut by the window's foot
    const ys = topIn(file);
    const xh = how.offsetLeft + file.offsetLeft + file.offsetWidth + 20;
    const y0 = intro.offsetTop + intro.offsetHeight + 40;
    // on a larger window the same composition, larger
    const big = Math.max(1, Math.min(W / 1440, (H + HEAD) / 900));
    // On the first screen the drawing is compact. Beside the file it is as wide as the room allows,
    // and where the stage is taller than that leaves it, its two rows stand further apart to fill it.
    const flat = WIDE.box + WIDE.row;
    const k0 = Math.min(1.35 * big, (W - 240) / WIDE.w, (H - y0 - 116) / flat);
    const wide = Math.min(1.45 * big, (W - xh - 64) / WIDE.w);
    const s = clamp(((H - ys - 180) / wide - WIDE.box) / WIDE.row, 1, 1.85);
    const h = WIDE.box + WIDE.row * s;
    const k1 = Math.min(wide, (H - ys - 110) / h);
    // on the first screen the file stands near the edge, never over the box under «Quien compra» (the
    // second column of the lower row, 108 of the arrangement's own measure left of its middle)
    const card = 48 * big;
    const small = Math.max(
      0.6,
      Math.min(0.84 * big, (W / 2 - 108 * k0 - 28 - card) / file.offsetWidth),
    );
    // where the drawing's top row stands, in the plane: the rows part downwards from it
    const top0 = Math.max(40, (H - y0) * 0.4 - (flat * k0) / 2);
    const top1 = (H - ys - 50 - h * k1) / 2;
    geo = {
      W,
      H,
      xh,
      ys,
      y0,
      k0,
      k1,
      s,
      top0,
      top1,
      dx0: card - how.offsetLeft - file.offsetLeft,
      small,
    };
  }
  function pose() {
    const { W, H, xh, ys, y0, k0, k1, s, top0, top1, dx0, small } = geo;
    const e = way * way * (3 - 2 * way);
    const at = (a, b) => a + (b - a) * e;
    move.style.transform = `translate(${at(-40, xh).toFixed(1)}px, ${at(y0, ys).toFixed(1)}px)`;
    plane.style.setProperty('--r', e.toFixed(3));
    plane.style.setProperty('--mx', mx.toFixed(2));
    // The two sets of words change places at one point of the way, and page.css plays the change in
    // its own short time: wherever the scroll stops, one of them is there whole.
    top.toggleAttribute('data-read', way > 0.45);
    // the rows part once the drawing is nearly in its place, where there is room for both
    const parted = way > 0.75;
    if (parted !== wasParted) follow(900); // the cord's end goes with its box
    wasParted = parted;
    top.style.setProperty('--deep-on', clamp((way - 0.3) / 0.5).toFixed(3));
    // the file is a piece of the first screen, cut by its foot, that goes to its place under the steps
    const rest = H - clamp(H * 0.29, 190, 280);
    // (it rises after the drawing has moved aside, so it does not cross a box on the way)
    const dy = (rest - topIn(file) + my * 8) * (1 - e * e * e);
    file.style.transform = `translate(${((dx0 + mx * 10) * (1 - e)).toFixed(1)}px, ${dy.toFixed(1)}px) scale(${at(small, 1).toFixed(3)})`;
    // where the drawing is looked at, in the plane's own measures
    window.DG_VIEW = {
      k: at(k0, k1),
      x: at(W / 2 + 40, (W - xh) / 2),
      top: at(top0, top1),
      s: parted ? s : 1,
    };
    dispatchEvent(new CustomEvent('dg:view'));
  }
  const travel = () => innerHeight * TRAVEL;
  const rest = () => top.offsetHeight - screen.offsetHeight - HEAD - travel();
  // Where the page has to stand for a beat to be on.
  function place(n) {
    if (!geo) return beats[n].getBoundingClientRect().top + scrollY - stage.offsetHeight - 70;
    return top.getBoundingClientRect().top + scrollY + travel() + rest() * [0.08, 0.5, 0.92][n];
  }
  const goTo = (y) => scrollTo({ top: y, behavior: reduced.matches ? 'auto' : 'smooth' });
  let queued = false;
  function look() {
    queued = false;
    let n = 0;
    if (!geo) {
      const line =
        stage.getBoundingClientRect().bottom +
        0.4 * (innerHeight - stage.getBoundingClientRect().bottom);
      beats.forEach((li, i) => {
        if (li.getBoundingClientRect().top < line) n = i;
      });
      way = 1;
      // the drawing lies in diagonal as the page opens and is flat when it reaches its place under the header
      const up = reduced.matches ? 1 : clamp(1 - (stage.getBoundingClientRect().top - 60) / 240);
      plane.style.setProperty('--r', up.toFixed(3));
      stage.style.setProperty('--stuck', up >= 1 ? '1' : '0');
      setBeat(n);
    } else {
      const y = -top.getBoundingClientRect().top;
      way = reduced.matches ? Number(y > travel() / 2) : clamp(y / travel());
      const p = (y - travel()) / Math.max(1, rest());
      n = p < 0.3 ? 0 : p < 0.7 ? 1 : 2;
      setBeat(n);
      pose();
    }
    // as on the home, the header stays clear over the scene and takes its ground once the page's plain
    // sections pass under it
    head.classList.toggle(
      'solid',
      geo ? screen.getBoundingClientRect().top < HEAD - 1 : scrollY > 8,
    );
    tie(true);
  }
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(look);
  };
  const again = () => {
    measure();
    queue();
  };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', again);
  document.fonts.ready.then(again);
  // the pieces of the first screen answer the pointer a little, as the home's do
  screen.addEventListener('pointermove', (e) => {
    if (!geo || reduced.matches || way >= 1 || e.pointerType !== 'mouse' || e.buttons) return;
    mx = (e.clientX / innerWidth) * 2 - 1;
    my = (e.clientY / innerHeight) * 2 - 1;
    queue();
  });
  // the keyboard brings to the screen what it lands on
  intro.addEventListener('focusin', () => geo && way > 0.4 && goTo(0));
  how.addEventListener('focusin', () => geo && way < 0.95 && goTo(place(beat)));
  for (const button of document.querySelectorAll('[data-go]'))
    button.addEventListener('click', () => goTo(place(Number(button.dataset.go))));

  // ── the stage's two buttons ─────────────────────────────────────────────────────────────────────
  const reset = document.querySelector('[data-reset]');
  const walk = document.querySelector('[data-walk]');
  const walkSays = walk.textContent;
  reset.addEventListener('click', () => {
    dispatchEvent(new CustomEvent('dg:reset'));
    walk.focus({ preventScroll: true });
  });
  walk.addEventListener('click', () => dispatchEvent(new CustomEvent('dg:walk')));
  addEventListener('dg:state', (e) => {
    ({ moved, walking } = e.detail);
    reset.hidden = !moved;
    walk.textContent = walking ? walk.dataset.stop : walkSays;
    walk.setAttribute('aria-pressed', String(walking));
    say();
    follow(500);
  });

  // ── a finger: a swipe scrolls the page, a held box comes up and follows ─────────────────────────
  let hold = 0;
  let lifted = null;
  let from = null;
  const drop = () => {
    clearTimeout(hold);
    lifted?.removeAttribute('data-lifted');
    lifted = null;
  };
  fig.addEventListener(
    'touchstart',
    (e) => {
      drop();
      const box = e.target.closest('.dl-box');
      if (!box || e.touches.length > 1) return;
      from = [e.touches[0].clientX, e.touches[0].clientY];
      hold = setTimeout(() => {
        lifted = box;
        box.setAttribute('data-lifted', '');
        navigator.vibrate?.(8);
      }, 240);
    },
    { passive: true },
  );
  fig.addEventListener(
    'touchmove',
    (e) => {
      if (lifted) e.preventDefault();
      else if (
        from &&
        Math.hypot(e.touches[0].clientX - from[0], e.touches[0].clientY - from[1]) > 8
      )
        clearTimeout(hold);
    },
    { passive: false },
  );
  fig.addEventListener('touchend', drop);
  fig.addEventListener('touchcancel', drop);
  fig.addEventListener('contextmenu', (e) => e.target.closest('.dl-box') && e.preventDefault());

  // ── the cord: one box, one line of the file ─────────────────────────────────────────────────────
  const svg = document.querySelector('.dg-cord');
  const path = svg.querySelector('path');
  const ends = [svg.querySelector('.a'), svg.querySelector('.b')];
  const cord = new Tie(path, 22);
  let held = null; // the box or line under the hand
  let pressed = false;
  let raf = 0;
  let then = 0;
  let until = 0;
  const lineOf = (id) =>
    document.querySelector(
      `.dg-code[data-version="${beat === 2 ? 'after' : 'before'}"] .dg-line[data-id="${id}"]`,
    );
  // With nothing in hand, the beat says which pair it is about.
  const wanted = () => held ?? (beat === 1 ? 'bank' : beat === 2 ? 'retry' : null);
  let tied = null;
  function crosses(box) {
    const others = [...fig.querySelectorAll('.dl-box')]
      .filter((o) => o !== box)
      .map((o) => o.getBoundingClientRect());
    const long = path.getTotalLength();
    for (let i = 1; i < 32; i++) {
      const p = path.getPointAtLength((long * i) / 32);
      if (others.some((o) => p.x > o.left && p.x < o.right && p.y > o.top && p.y < o.bottom))
        return true;
    }
    return false;
  }
  function tie(snap) {
    // on the way between the two screens there is none; on the first, only for the box in hand
    const id =
      geo && screen.getBoundingClientRect().top > HEAD - 8
        ? way >= 1
          ? wanted()
          : way <= 0
            ? held
            : null
        : null;
    const line = id ? lineOf(id) : null;
    const box = line ? fig.querySelector(`.dl-box[data-id="${id}"]`) : null;
    const shown = box && line.getBoundingClientRect().bottom < innerHeight - 4;
    svg.classList.toggle('on', Boolean(shown));
    svg.classList.toggle('held', Boolean(held));
    for (const el of document.querySelectorAll('.dg-line[data-tied]'))
      el.removeAttribute('data-tied');
    if (!shown) {
      tied = null;
      return;
    }
    line.setAttribute('data-tied', '');
    const b = box.getBoundingClientRect();
    const l = line.getBoundingClientRect();
    const edge = line.closest('.dg-file').getBoundingClientRect().right;
    // a box above the file is tied from below, not across it
    const under = b.left < edge + 16;
    const [ax, ay] = [edge, l.top + l.height / 2];
    const [bx, by] = under
      ? [b.left + b.width / 2, b.bottom + 2]
      : [b.left - 2, b.top + b.height / 2];
    const slack = Math.min(56, Math.abs(bx - ax) * 0.12);
    const still = snap || reduced.matches || tied !== id;
    tied = id;
    const go = cord.hold(ax, ay, bx, by, slack, still);
    // no cord across another box: the line stays marked, and that says it
    if (crosses(box)) svg.classList.remove('on');
    for (const [el, x, y] of [
      [ends[0], ax, ay],
      [ends[1], bx, by],
    ]) {
      el.setAttribute('cx', x.toFixed(1));
      el.setAttribute('cy', y.toFixed(1));
    }
    if (go && !raf) {
      then = performance.now();
      raf = requestAnimationFrame(swing);
    }
  }
  function swing(now) {
    raf = 0;
    const moving = cord.step(Math.max(1, now - then));
    then = now;
    if (moving) raf = requestAnimationFrame(swing);
  }
  // While a box travels (in the hand, or settling into a place) the cord's end goes with it.
  let chasing = 0;
  function chase() {
    chasing = 0;
    tie(false);
    if (pressed || performance.now() < until) chasing = requestAnimationFrame(chase);
  }
  function follow(ms) {
    until = Math.max(until, performance.now() + ms);
    if (!chasing) chasing = requestAnimationFrame(chase);
  }
  const idOf = (target) => target.closest?.('.dl-box, .dg-line')?.getAttribute('data-id') ?? null;
  for (const root of [fig, document.querySelector('.dg-file')]) {
    root.addEventListener('pointerover', (e) => {
      if (pressed) return;
      const id = idOf(e.target);
      if (id && id !== held) {
        held = id;
        tie(true);
      }
    });
    root.addEventListener('pointerleave', () => {
      if (pressed) return;
      held = null;
      tie(true);
    });
  }
  fig.addEventListener('focusin', (e) => {
    held = idOf(e.target);
    follow(700);
  });
  fig.addEventListener('focusout', () => {
    held = null;
    tie(true);
  });
  fig.addEventListener(
    'pointerdown',
    (e) => {
      const id = e.target.closest('.dl-box')?.getAttribute('data-id');
      if (!id) return;
      held = id;
      pressed = true;
      follow(100);
    },
    true,
  );
  const release = () => {
    if (!pressed) return;
    pressed = false;
    follow(900);
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  addEventListener(
    'keydown',
    (e) => e.key.startsWith('Arrow') && fig.contains(e.target) && follow(700),
  );
  // the stage turning flat moves the box under the cord
  stage.addEventListener('transitionend', () => tie(false));

  measure();
  look();
})();
