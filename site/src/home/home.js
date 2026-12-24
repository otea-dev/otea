/* The home's movement. One rule: the scroll or the hand sets where things are; nothing plays by itself.
   A scene is a function of its own progress t (0 at its start, 1 at its end), so it runs both ways and
   stands still wherever the reader stops. Only the cords are springs: they finish what the hand started.

   stage  a wide window: the seven scenes share one pinned stage
   hand   a phone: each scene is pinned on its own
   still  reduced motion: each scene laid out at rest, several times where one rest does not say it all */
(() => {
  const { F, clamp, lerp, smooth, Tie, Cord, reduced, pictures } = window.Otea;
  const root = document.documentElement;
  const $ = (scope, sel) => scope.querySelector(sel);
  const $$ = (scope, sel) => [...scope.querySelectorAll(sel)];
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const put = (el, value) => {
    if (el._t !== value) el.style.transform = el._t = value;
  };
  const fade = (el, o) => {
    const v = o < 0.002 ? 0 : o > 0.998 ? 1 : Math.round(o * 1000) / 1000;
    if (el._o !== v) {
      el.style.opacity = el._o = v;
      // what is not seen is not reached: hidden, or, for what holds controls and may fade half way, inert
      if (el.dataset.keep === undefined) el.style.visibility = v ? '' : 'hidden';
      else el.inert = v < 0.5;
    }
  };
  // a rect in the board's own units, as laid out (transforms do not count)
  const box = (el) => {
    let x = 0;
    let y = 0;
    for (let n = el; n && !n.classList.contains('board'); n = n.offsetParent) {
      x += n.offsetLeft;
      y += n.offsetTop;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
  };
  const shift = (x, y) => `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
  // where a point of a plane ends up: translate(centre) perspective(P) rotateX rotateY scale
  const project = (cx, cy, lx, ly, rx, ry, s = 1, P = 2000) => {
    const a = (rx * Math.PI) / 180;
    const b = (ry * Math.PI) / 180;
    const x = lx * s * Math.cos(b);
    const z1 = -lx * s * Math.sin(b);
    const y = ly * s * Math.cos(a) - z1 * Math.sin(a);
    const z = ly * s * Math.sin(a) + z1 * Math.cos(a);
    const k = P / (P - z);
    return [cx + x * k, cy + y * k];
  };

  /* ── the product's drawing: boxes that move and arrows that follow ─────────────────────────────── */
  const LINKS = {
    e1: ['phone', 'orders'],
    e2: ['orders', 'gateway'],
    e3: ['gateway', 'bank'],
    e4: ['orders', 'mail'],
    e5: ['gateway', 'secure'],
    e6: ['secure', 'bank'],
  };
  const ZONES = { shop: ['orders', 'mail'], out: ['gateway', 'secure', 'bank'] };
  // an orthogonal line with round corners through the points
  const bent = (pts) => {
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      const [cx, cy] = pts[i + 1];
      const r = Math.min(9, Math.hypot(bx - ax, by - ay) / 2, Math.hypot(cx - bx, cy - by) / 2);
      const u = Math.hypot(bx - ax, by - ay) || 1;
      const v = Math.hypot(cx - bx, cy - by) || 1;
      d += `L${bx - ((bx - ax) / u) * r} ${by - ((by - ay) / u) * r}Q${bx} ${by} ${bx + ((cx - bx) / v) * r} ${by + ((cy - by) / v) * r}`;
    }
    const end = pts[pts.length - 1];
    return `${d}L${end[0]} ${end[1]}`;
  };
  const drawing = (host) => {
    // an arrow keeps the name the canvas gave it, and is no control here
    for (const arrow of $$(host, '.dl-edge[aria-label]')) arrow.setAttribute('role', 'img');
    const boxes = {};
    for (const el of $$(host, '.dl-box')) {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el.style.transform);
      boxes[el.dataset.id] = {
        el,
        x: m ? Number(m[1]) : 0,
        y: m ? Number(m[2]) : 0,
        w: 216,
        h: 64,
      };
    }
    const place = (id) => {
      const b = boxes[id];
      b.el.style.transform = `translate(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px)`;
    };
    const route = (id) => {
      const [from, to] = LINKS[id] ?? [];
      const a = boxes[from];
      const b = boxes[to];
      if (!a || !b) return;
      let pts;
      if (b.x >= a.x + a.w + 10 || a.x >= b.x + b.w + 10) {
        const right = b.x > a.x;
        const s = [right ? a.x + a.w : a.x, a.y + a.h / 2];
        const t = [right ? b.x : b.x + b.w, b.y + b.h / 2];
        const mx = (s[0] + t[0]) / 2;
        pts = Math.abs(s[1] - t[1]) < 1 ? [s, t] : [s, [mx, s[1]], [mx, t[1]], t];
      } else {
        const down = b.y > a.y;
        const s = [a.x + a.w / 2, down ? a.y + a.h : a.y];
        const t = [b.x + b.w / 2, down ? b.y : b.y + b.h];
        const my = (s[1] + t[1]) / 2;
        pts = Math.abs(s[0] - t[0]) < 1 ? [s, t] : [s, [s[0], my], [t[0], my], t];
      }
      const end = pts[pts.length - 1];
      const before = pts[pts.length - 2];
      const ang = Math.atan2(end[1] - before[1], end[0] - before[0]);
      const tip = (da) =>
        `${(end[0] - 8 * Math.cos(ang + da)).toFixed(1)} ${(end[1] - 8 * Math.sin(ang + da)).toFixed(1)}`;
      const mid = pts.length === 4 ? [pts[1], pts[2]] : pts;
      for (const g of $$(host, `.dl-edge[data-id="${id}"]`)) {
        $(g, '.dl-line')?.setAttribute('d', bent(pts));
        $(g, '.dl-head')?.setAttribute('d', `M${tip(0.5)}L${end[0]} ${end[1]}L${tip(-0.5)}`);
        const start = $(g, '.dl-start');
        start?.setAttribute('cx', pts[0][0]);
        start?.setAttribute('cy', pts[0][1]);
        const label = $(g, '.dl-label');
        label?.setAttribute('x', (mid[0][0] + mid[1][0]) / 2);
        label?.setAttribute('y', (mid[0][1] + mid[1][1]) / 2 + 4);
      }
    };
    let namesRight = false; // where arrows enter from the top left, a zone's name stands on its right
    const zone = (id) => {
      const inside = ZONES[id].map((n) => boxes[n]).filter(Boolean);
      if (!inside.length) return;
      // the product's own margins around a zone's boxes
      const x = Math.min(...inside.map((b) => b.x)) - 26;
      const y = Math.min(...inside.map((b) => b.y)) - 50;
      const w = Math.max(...inside.map((b) => b.x + b.w)) + 26 - x;
      const h = Math.max(...inside.map((b) => b.y + b.h)) + 26 - y;
      for (const g of $$(host, `.dl-zone[data-zone="${id}"]`)) {
        const rect = $(g, 'rect');
        for (const [k, v] of Object.entries({ x, y, width: w, height: h }))
          rect?.setAttribute(k, v);
        const name = $(g, '.dl-zone-name');
        name?.setAttribute('x', namesRight ? x + w - 20 : x + 20);
        name?.setAttribute('y', y + 30);
        if (name && namesRight) name.style.textAnchor = 'end';
      }
    };
    return {
      boxes,
      // stands the boxes somewhere else and draws every line again
      lay(at, right = false) {
        namesRight = right;
        for (const [id, [x, y]] of Object.entries(at)) {
          if (!boxes[id]) continue;
          Object.assign(boxes[id], { x, y });
          place(id);
        }
        for (const id of Object.keys(LINKS)) route(id);
        for (const id of Object.keys(ZONES)) zone(id);
      },
      move(id, x, y) {
        Object.assign(boxes[id], { x, y });
        place(id);
        for (const [e, ends] of Object.entries(LINKS)) if (ends.includes(id)) route(e);
        for (const [z, inside] of Object.entries(ZONES)) if (inside.includes(id)) zone(z);
      },
    };
  };

  const env = { mode: 'stage', phone: false, px: 0, py: 0, k: 1 };
  let wake = () => {};

  /* ── the scenes ──────────────────────────────────────────────────────────────────────────────── */
  const SCENES = {};

  // 1. The desk laid back in diagonal, a question, a delivery and the phone at their own depths.
  SCENES.hero = (el) => {
    const art = $(el, '.h-art');
    const words = $(el, '.h-words');
    const desk = $(el, '.h-desk');
    const files = $(el, '.h-files');
    const question = $(el, '.h-question');
    const phone = $(el, '.h-phone');
    return {
      render(t) {
        const r = smooth(t);
        const { px, py } = env;
        // the nearer a piece, the larger it stands and the more the pointer and the scroll move it
        const at = (x, y, rx, ry, rz, s = 1) =>
          `${shift(x, y)} perspective(1300px) rotateX(${(rx - py * 2).toFixed(3)}deg) rotateY(${(ry + px * 3).toFixed(3)}deg) rotateZ(${rz.toFixed(3)}deg) scale(${s.toFixed(4)})`;
        put(
          desk,
          at(px * -12, py * -8 - r * 90, 40 - r * 30, -10 + r * 10, -8 + r * 8, 1.05 - r * 0.11),
        );
        // far: small and high; middle: the phone; near: the files, large and cut by the screen
        put(
          question,
          at(px * -18 + r * 40, py * -12 - r * 110, 18 - r * 12, 20 - r * 14, -8 + r * 6, 0.88),
        );
        put(
          phone,
          at(px * -40 + r * 80, py * -28 - r * 250, 10 - r * 8, -26 + r * 18, 7 - r * 6, 1.04),
        );
        put(
          files,
          at(px * -70 - r * 150, py * -48 - r * 420, 14 - r * 9, 26 - r * 18, -6 + r * 4, 1.1),
        );
        if (env.mode !== 'stage') return;
        fade(art, 1 - seg(t, 0.7, 0.98));
        fade(words, 1 - seg(t, 0.18, 0.5));
        put(words, shift(0, -r * 44));
      },
    };
  };

  // 2. The same words: enormous, then your message in Otea, then the task it became.
  SCENES.plan = (el) => {
    const title = $(el, '.p-title');
    const line = $(el, '.p-line');
    const lanes = $(el, '.p-lanes');
    const laneAg = $(el, '.p-ag');
    const laneYou = $(el, '.p-you');
    const giant = $$(el, '.p-giant span');
    const dot = $(el, '.p-dot');
    const typed = $(el, '.p-typed');
    const said = $(el, '.p-said');
    const composer = $(el, env.phone ? '.m-composer' : '.p-composer');
    const empty = $(el, env.phone ? '.m-empty' : '.p-empty');
    const request = $(el, env.phone ? '.m-request' : '.p-request');
    const answer = $(el, env.phone ? '.m-answer' : '.p-answer');
    const task = $$(el, '.p-task span');
    const route = $(el, '.p-route');
    const way = $(route, '.p-way');
    const nodes = $$(route, '.p-nodes circle');
    const names = $$(route, '.p-names text');
    const brings = $(el, '.p-brings');
    // the route's stops: where each stands and on which lane (agents above, you below, done on the trunk)
    const STOPS = [
      [62, 32.5],
      [170, 32.5],
      [272, 64.5],
      [394, 32.5],
      [512, 48.5],
    ];
    const WAY = [
      [46, 32.5],
      [194, 32.5],
      [252, 64.5],
      [298, 64.5],
      [356, 32.5],
      [446, 32.5],
      [512, 48.5],
    ];
    for (const [i, x] of [48, 170, 272, 394, 512].entries()) names[i].setAttribute('x', x);
    let lane; // the cord that parts the two lanes
    let flat; // the cord the route settles on
    let parted = false;
    let drawn = false;
    let G = []; // each giant word: from, to
    let T = []; // each task word
    const route_d = (y) => {
      let d = `M${WAY[0][0]} ${y(WAY[0][0], WAY[0][1]).toFixed(2)}`;
      for (let i = 1; i < WAY.length; i++) {
        const [x0, y0] = WAY[i - 1];
        const [x1, y1] = WAY[i];
        if (y0 === y1) {
          for (let x = x0 + 14; x < x1; x += 14) d += `L${x} ${y(x, y1).toFixed(2)}`;
          d += `L${x1} ${y(x1, y1).toFixed(2)}`;
        } else {
          const m = (x0 + x1) / 2;
          d += `C${m} ${y(x0, y0).toFixed(2)} ${m} ${y(x1, y1).toFixed(2)} ${x1} ${y(x1, y1).toFixed(2)}`;
        }
      }
      return d;
    };
    const drawRoute = () => {
      // every lane opens out of the trunk
      const y = (x, to) => 48.5 + (to - 48.5) * flat.qAt(x);
      way.setAttribute('d', route_d(y));
      STOPS.forEach(([x, to], i) => {
        nodes[i].setAttribute('cx', x);
        nodes[i].setAttribute('cy', y(x, to).toFixed(2));
      });
    };
    const span = () =>
      env.phone
        ? { a: 34, b: 356, mid: 195, top: 200, bottom: 740 }
        : { a: 283, b: 1157, mid: 720, top: 236, bottom: 868 };
    const drawLanes = () => {
      const { a, b, mid, top, bottom } = span();
      [laneAg, laneYou].forEach((path, i) => {
        let d = '';
        for (let y = top; y <= bottom; y += 12)
          d += `${d ? 'L' : 'M'}${(mid + ((i ? b : a) - mid) * lane.qAt(y)).toFixed(2)} ${y}`;
        path.setAttribute('d', d);
      });
    };
    return {
      layout() {
        // the words land where the composer's picture writes them
        const c = box(composer);
        const k = c.w / window.PICS[env.phone ? 'composer-m' : 'composer'].w;
        const g = window.GEO[env.phone ? 'composerM' : 'composer'];
        const [size, lineHeight, , padTop] = g.textFont;
        typed.style.cssText = `left:${c.x + g.text[0] * k}px;top:${c.y + (g.text[1] + padTop) * k}px;font:400 ${size * k}px/${lineHeight * k}px var(--serif)`;
        const q = window.GEO[env.phone ? 'requestM' : 'request'];
        // the phone's message is a cut of its window, as wide as its own language needs: its right edge
        // stays put and its letters keep their size
        if (env.phone) {
          const wide = q.crop[2] * 1.08;
          Object.assign(request.style, { left: `${376 - wide}px`, width: `${wide}px` });
        }
        const r = box(request);
        const kr = r.w / window.PICS[env.phone ? 'request-m' : 'request'].w;
        const [ox, oy] = env.phone ? q.crop : [0, 0];
        said.style.cssText = `left:${r.x + (q.words[0] - ox) * kr}px;top:${r.y + (q.words[1] - oy) * kr}px;font:400 ${q.wordsFont[0] * kr}px/${q.words[3] * kr}px var(--sans)`;
        const land = $$(typed, 'span').map((s) => box(s));
        // the sentence first takes the line it will keep, large, above the box; then that line goes into the
        // box in one move. So no word crosses another and none arrives anywhere it will not stay
        const froms = giant.map((s) => box(s));
        const left = land[0].x;
        const wide = land[land.length - 1].x + land[land.length - 1].w - left;
        const big = (env.phone ? 350 : 1080) / wide;
        // the field is the top of the box, so the line comes down to it from above and crosses nothing
        const [midX, midY] = env.phone ? [195, 290] : [720, land[0].y - 130];
        const small = (land[0].w * big) / froms[0].w;
        const centre =
          (Math.min(...froms.map((f) => f.x)) + Math.max(...froms.map((f) => f.x + f.w))) / 2;
        G = giant.map((s, i) => {
          const from = froms[i];
          const x = midX + (land[i].x - left - wide / 2) * big;
          const y = midY + (land[i].y - land[0].y) * big;
          return {
            el: s,
            // smaller first, as it stands; then the lines part sideways, and the lower one steps up
            mx: midX + (from.x - centre) * small - from.x,
            my: midY + (from.y - froms[0].y) * small - from.y,
            ax: x - from.x,
            ay: y - from.y,
            ak: (land[i].w * big) / from.w,
            dx: land[i].x - from.x,
            dy: land[i].y - from.y,
            k: land[i].w / from.w,
          };
        });
        lanes.setAttribute('viewBox', env.phone ? '0 0 390 780' : '0 0 1440 900');
        const words = $$(said, 'span').map((s) => box(s));
        T = task.map((s) => {
          const at = box(s);
          const i = s.dataset.from;
          if (i === undefined) return { el: s };
          const from = words[Number(i)];
          return { el: s, dx: from.x - at.x, dy: from.y - at.y, k: from.w / at.w };
        });
        lane = new Cord(span().top, span().bottom, parted ? 1 : 0);
        flat = new Cord(46, 512, drawn ? 1 : 0);
        drawLanes();
        drawRoute();
      },
      render(t, dt) {
        const enter = smooth(seg(t, -0.02, 0.1));
        const exit = env.mode === 'stage' ? seg(t, 0.93, 0.975) : 0;
        fade(title, smooth(seg(t, 0.03, 0.12)) * (1 - exit));
        fade(line, smooth(seg(t, 0.07, 0.18)) * (1 - exit));

        // kinetic type: the sentence takes its one line, the box is waiting for it, and the line goes in
        const p = seg(t, 0.1, 0.25);
        const shrunk = F.glide(clamp(p / 0.55));
        const across = smooth(clamp((p - 0.25) / 0.5));
        const rows = smooth(clamp((p - 0.66) / 0.34));
        const enters = F.glide(seg(t, 0.3, 0.405));
        // a line's height short of its place the words are in the box: nearer, they would be read over the
        // empty box's own hint
        const written = t >= 0.3 && G.length > 0 && (1 - enters) * Math.abs(G[0].ay - G[0].dy) < 30;
        G.forEach((w, i) => {
          const rise = (1 - smooth(seg(t, -0.06 + i * 0.008, 0.07 + i * 0.008))) * 70;
          const x = lerp(lerp(w.mx * shrunk, w.ax, across), w.dx, enters);
          const y = lerp(lerp(w.my * shrunk, w.ay, rows), w.dy, enters);
          put(
            w.el,
            `${shift(x, y + rise)} scale(${lerp(lerp(1, w.ak, shrunk), w.k, enters).toFixed(4)})`,
          );
          fade(w.el, written ? 0 : enter);
        });
        fade(dot, enter * (1 - seg(t, 0.1, 0.15)));
        const sent = F.glide(seg(t, 0.5, 0.6));
        // the empty box, then the same box with the words in it: one swap, where the words are
        const stands = shift(0, (1 - smooth(seg(t, 0.235, 0.3))) * 40 - sent * 60);
        fade(empty, written ? 0 : seg(t, 0.235, 0.285));
        put(empty, stands);
        fade(composer, written ? 1 - seg(t, 0.495, 0.54) : 0);
        put(composer, stands);
        const away = smooth(seg(t, 0.72, 0.775));
        fade(request, seg(t, 0.51, 0.55) * (1 - away));
        put(request, shift(0, (1 - sent) * 190 - away * 40));
        const told = F.glide(seg(t, 0.6, 0.69));
        fade(answer, seg(t, 0.6, 0.65) * (1 - away));
        put(answer, shift(0, (1 - told) * 46 - away * 40));

        // the two lanes part once the box has left: the scroll sets them off, the spring finishes
        const parts = t > 0.53;
        if (parts !== parted) {
          parted = parts;
          lane.aim(parts ? 1 : 0, (y) => window.Otea.sweepDelay((y - span().top) / 640));
        }
        // with reduced motion a cord is only ever shown at rest
        if (env.mode === 'still') {
          lane = new Cord(span().top, span().bottom, parted ? 1 : 0);
          drawLanes();
          drawn = t > 0.8;
          flat = new Cord(46, 512, drawn ? 1 : 0);
          drawRoute();
        }
        let moving = false;
        if (!lane.settled()) {
          lane.step(dt || 16);
          moving = !lane.settled();
          drawLanes();
        }
        fade(lanes, seg(t, 0.525, 0.575) * (1 - away));

        // the same words become the task's title
        const q = seg(t, 0.735, 0.85);
        T.forEach((w, i) => {
          if (w.dx === undefined) {
            const in_ = smooth(seg(t, 0.785 + i * 0.006, 0.85 + i * 0.006));
            fade(w.el, in_ * (1 - exit));
            put(w.el, shift(0, (1 - in_) * 26));
            return;
          }
          const k = F.glide(q);
          put(
            w.el,
            `${shift(w.dx * (1 - k), w.dy * (1 - k))} scale(${lerp(w.k, 1, k).toFixed(4)})`,
          );
          fade(w.el, seg(t, 0.725, 0.755) * (1 - exit));
        });

        const draw = t > 0.8;
        if (draw !== drawn) {
          drawn = draw;
          flat.aim(draw ? 1 : 0, (x) => ((x - 46) / 466) * 320);
        }
        if (!flat.settled()) {
          flat.step(dt || 16);
          moving = !flat.settled() || moving;
          drawRoute();
        }
        fade(route, smooth(seg(t, 0.79, 0.835)) * (1 - exit));
        for (const [i, n] of names.entries()) {
          fade(n, smooth(seg(t, 0.845 + i * 0.012, 0.88 + i * 0.012)));
        }
        fade(brings, smooth(seg(t, 0.885, 0.92)) * (1 - exit));
        return moving;
      },
    };
  };

  // 3. The delivery comes apart: five planes of one shape along one axis, tied to each other by cords.
  SCENES.explode = (el) => {
    const title = $(el, '.x-title');
    const cards = $$(el, '.x-card').map((fig) => ({
      fig,
      plane: $(fig, '.x-plane'),
      cap: $(fig, 'figcaption'),
      face: $(fig, '.x-face'),
    }));
    const tags = $$(el, '.x-tag');
    const svg = $(el, '.x-ties');
    const ties = $$(svg, 'path').map((p) => ({ tie: new Tie(p, 28), far: true }));
    const dots = $$(svg, 'circle');
    const canvas = $(el, '.x-canvas');
    // the layer is narrow: the same drawing, its boxes closer together
    const paint = () => {
      const drawn = window.CANVAS?.[`down_${window.Otea.theme()}`];
      canvas.innerHTML = drawn?.html ?? '';
      canvas.classList.toggle('lit', Boolean(drawn?.lit));
      drawing(canvas).lay(
        {
          phone: [268, 6],
          orders: [26, 150],
          mail: [282, 150],
          gateway: [26, 330],
          bank: [282, 330],
        },
        true,
      );
    };
    paint();
    addEventListener('otea:theme', paint);
    const SCALE = [0.95, 0.915, 0.885, 0.86, 0.83];
    let last = null;
    let seen = false;
    // a narrow screen: the same layers in one column, the scroll running along it
    const column = (t) => {
      const still = env.mode === 'still';
      const k = seg(t, 0.14, 0.9) * 4;
      const f = Math.min(3, Math.floor(k));
      const pos = still ? 0 : f + smooth(clamp((k - f) * 1.4 - 0.2));
      fade(title, smooth(seg(t, -0.02, 0.08)));
      fade(svg, 0);
      // each layer is as tall as what it holds: they stand one under another, with room for the words
      const tops = [0];
      for (const c of cards.slice(0, -1)) tops.push(tops.at(-1) + c.r.h * 0.68 + 90);
      const at = lerp(tops[Math.floor(pos)], tops[Math.ceil(pos)], pos - Math.floor(pos));
      cards.forEach((c, i) => {
        const d = i - pos;
        // every layer's top comes to the same line, whatever its height
        const line = 93 - c.r.h * 0.16;
        const y = tops[i] - at;
        // nothing moves: the five layers stand one under another
        if (still) {
          put(c.plane, `${shift(0, y + line)} perspective(1600px) rotateY(9deg) scale(0.68)`);
          fade(c.plane, 1);
          fade(c.cap, 1);
          put(c.cap, shift(0, y + line + c.r.h * 0.16 + 6));
          return;
        }
        // a layer on its way out sinks behind the next one, rising little: it never reaches the title,
        // and the screen is never left empty between two layers
        const rise = line + (d < 0 ? y * 0.35 : y);
        const s = d < 0 ? 0.68 * (1 + Math.max(d, -1) * 0.12) : 0.68 - clamp(d) * 0.04;
        put(
          c.plane,
          `${shift(d * 18, rise)} perspective(1600px) rotateX(${(clamp(d, -1, 1) * -9).toFixed(2)}deg) rotateY(9deg) scale(${s.toFixed(4)})`,
        );
        fade(c.plane, d < 0 ? 1 - seg(-d, 0.12, 0.55) : 1 - seg(d, 1.2, 1.6));
        fade(c.cap, d < 0 ? 1 - seg(-d, 0.01, 0.1) : 1 - seg(d, 0.2, 0.55));
        put(c.cap, shift(d * 18, rise + (c.r.h * (1 - s)) / 2 + 6));
      });
      fade(cards[1].face, 1);
      return false;
    };
    return {
      layout() {
        for (const c of cards) c.r = box(c.plane);
        seen = false;
        for (const c of ties) c.tie.ends = null;
      },
      // a pointer crossing a cord plucks it
      pointer(x, y) {
        if (!seen) return;
        for (const c of ties) {
          const d = c.tie.near(x, y);
          if (d < 14 && c.far) {
            c.tie.pluck(x, y);
            wake();
          }
          c.far = d >= 14;
        }
      },
      render(t, dt) {
        const e = F.glide(seg(t, 0.08, 0.52));
        const out = smooth(seg(t, 0.86, 0.98));
        // opaque from the first frame: the delivery rises from under the screen as one thing
        const enter = smooth(seg(t, -0.08, 0.08));
        const flat = smooth(seg(t, 0.84, 0.985));
        // the picture card ends exactly where scene 4 picks its pictures up: scale 1, no tilt
        const { px, py, phone } = env;
        if (phone) return column(t);
        fade(title, smooth(seg(t, -0.015, 0.08)) * (1 - seg(t, 0.84, 0.92)));
        put(title, shift(0, (1 - seg(t, -0.015, 0.1)) * 18));
        const at = cards.map((c, i) => {
          const k = F.glide(seg(t, 0.1 + i * 0.015, 0.48 + i * 0.015));
          const hold = i === 1 ? 1 - flat : 1; // the pictures lie down flat to be looked at
          const deep = 1 + (4 - i) * 0.35;
          // at first one thick delivery, the layers peeking out behind it
          const dx = lerp((phone ? 195 : 720) - 60 + i * 30 - c.r.cx, 0, k) - px * 9 * deep * hold;
          const dy =
            lerp((phone ? 430 : 525) + 26 - i * 17 - c.r.cy, 0, k) -
            py * 6 * deep * hold +
            (1 - enter) * 720 -
            (i === 1 ? 0 : out * 50);
          let s = lerp((phone ? 0.6 : 1.12) - i * 0.022, SCALE[i], k);
          if (i === 1) s = lerp(s, 1, flat);
          const ry = (lerp(30, 39, k) + px * 3) * hold;
          const rx = (lerp(9, 4, k) - py * 2) * hold;
          put(
            c.plane,
            `${shift(dx, dy)} perspective(2000px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${s.toFixed(4)})`,
          );
          fade(
            c.plane,
            (enter > 0 ? 1 : 0) * (i === 1 ? (t < 1 || env.mode !== 'stage' ? 1 : 0) : 1 - out),
          );
          fade(c.cap, seg(k, 0.86, 1) * (1 - seg(t, 0.83, 0.89)));
          // each line stands the same distance above its own layer's top edge
          const cx = c.r.cx + dx;
          const cy = c.r.cy + dy;
          const top = Math.min(
            project(cx, cy, -c.r.w / 2, -c.r.h / 2, rx, ry, s)[1],
            project(cx, cy, c.r.w / 2, -c.r.h / 2, rx, ry, s)[1],
          );
          put(c.cap, shift(dx, top - (c.r.y - 16) - 2));
          return { cx, cy, w: c.r.w, h: c.r.h, rx, ry, s };
        });
        // the frame of the picture card leaves; its two pages go on into scene 4
        const bare = env.mode === 'stage' ? 1 - seg(t, 0.9, 0.985) : 1;
        fade(cards[1].face, bare);
        for (const tag of tags) fade(tag, bare);
        // the cords: hanging slack while it is one thing, drawn tight as it parts
        const show = seg(e, 0.1, 0.45) * (1 - seg(t, 0.82, 0.87));
        fade(svg, show);
        if (phone || show === 0) {
          seen = false;
          return false;
        }
        const jump = last === null || Math.abs(t - last) > 0.25 || !seen;
        last = t;
        seen = true;
        const foot = at.map((c, i) =>
          project(c.cx, c.cy, i === 0 ? c.w * 0.12 : 0, c.h / 2, c.rx, c.ry, c.s),
        );
        dots.forEach((d, i) => {
          const [x, y] = i < 4 ? foot[i + 1] : foot[0];
          d.setAttribute('cx', x.toFixed(1));
          d.setAttribute('cy', y.toFixed(1));
        });
        let moving = false;
        ties.forEach((c, i) => {
          const [ax, ay] = foot[0];
          const [bx, by] = foot[i + 1];
          c.tie.hold(
            ax,
            ay,
            bx,
            by,
            10 + Math.abs(bx - ax) * 0.055 + (1 - seg(e, 0.4, 1)) * 90,
            jump,
          );
          moving = c.tie.step(dt || 16) || moving;
        });
        return moving;
      },
    };
  };

  // 4. The pictures of the delivery grow until they take the stage, and are looked at closely.
  SCENES.look = (el) => {
    const title = $(el, '.k-title');
    const modes = $(el, '.k-modes');
    const buttons = $$(modes, 'button');
    const view = (sel) => {
      const node = $(el, sel);
      return { node, page: $(node, '.k-page') };
    };
    const va = view('.k-va');
    const vb = view('.k-vb');
    const vd = view('.k-delta');
    const vr = view('.k-vr');
    const shA = $(el, '.k-sh-a');
    const shB = $(el, '.k-sh-b');
    const clip = $(vb.node, '.k-clip');
    const unclip = $(vb.node, '.k-unclip');
    const marked = $(vb.node, '.k-marked');
    const labA = $(el, '.k-lab-a');
    const labB = $(el, '.k-lab-b');
    const labR = $(el, '.k-lab-r');
    const split = $(el, '.k-split');
    const range = $(el, '.k-range');
    const leader = $(el, '.k-leader');
    const lead = $(leader, 'path');
    lead.setAttribute('d', 'M1090 588C1090 750 1096 831 1041 831');
    lead.setAttribute('pathLength', '1');
    lead.style.strokeDasharray = '1 1';
    const note = $(el, '.k-note');
    const code = $(el, '.k-code');
    const text = $(el, '.k-text');
    const ring = $(vr.node, '.k-ring');
    const asked = $(el, '.k-asked');
    const route = $(el, '.k-route');
    const RW = {
      walk: $(route, '.r-walk'),
      future: $(route, '.r-future'),
      dip: $(route, '.r-dip'),
      nodes: $(route, '.r-nodes'),
      now: $(route, '.r-now'),
      name: $(route, '.r-dip-name'),
    };
    RW.walk.setAttribute('d', 'M70 44H126C150 44 156 96 182 96H268');
    RW.future.setAttribute('d', 'M268 96C292 96 290 44 314 44H336C364 44 364 70 392 70');
    RW.dip.setAttribute('d', 'M250 96C250 136 216 136 216 96');
    // the dot never leaves the line: sent back through the dip to «Hacerlo», and from there to you again
    const trip = (d) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      route.append(path);
      return { path, long: path.getTotalLength() };
    };
    const gone = trip('M268 96H250C250 136 216 136 216 96H182C169 96 161 83 154 70');
    const home = trip('M154 70C161 83 169 96 182 96H268');
    RW.dip.setAttribute('pathLength', '1');
    RW.dip.style.strokeDasharray = '1 1';
    RW.nodes.innerHTML = [
      [70, 44],
      [158, 70],
      [314, 44],
      [392, 70],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4"/>`)
      .join('');
    RW.name.setAttribute('x', '233');
    RW.name.setAttribute('y', '154');

    const PAGE = 1385; // the page's height when its window is 640 wide
    let L; // where the windows stand
    let dragged = null;
    let now = 0;
    range.addEventListener('input', () => {
      dragged = { u: range.value / 100, t: now };
      wake();
    });
    const AT = { side: 0.12, slide: 0.29, diff: 0.455 };
    for (const button of buttons)
      button.addEventListener('click', () =>
        el.dispatchEvent(
          new CustomEvent('goto', { bubbles: true, detail: AT[button.dataset.mode] }),
        ),
      );
    const R = (x, y, w, h) => ({ x, y, w, h });
    const mix = (p, q, k) =>
      R(lerp(p.x, q.x, k), lerp(p.y, q.y, k), lerp(p.w, q.w, k), lerp(p.h, q.h, k));
    const deepest = (r) => Math.max(0, PAGE - r.h / (r.w / 640));
    // a window on a page: where it stands, how wide, how much of the page it shows, how far down, and how much
    // of the window has come in from its top (a new view covers the old one with a hard edge, never through it)
    const show = (v, r, pan, open = 1) => {
      const s = r.w / 640;
      put(v.node, `${shift(r.x, r.y)} scale(${s.toFixed(5)})`);
      const shape = `inset(0 0 ${Math.max(0, PAGE - (r.h * open) / s).toFixed(1)}px 0 round ${(22 / s).toFixed(1)}px)`;
      if (v.node._c !== shape) v.node.style.clipPath = v.node._c = shape;
      put(v.page, shift(0, -pan));
    };
    const cast = (node, r, o) => {
      fade(node, o);
      if (!o) return;
      put(node, shift(r.x, r.y));
      const size = `${r.w.toFixed(0)}x${r.h.toFixed(0)}`;
      if (node._z !== size) {
        node._z = size;
        node.style.width = `${r.w.toFixed(0)}px`;
        node.style.height = `${r.h.toFixed(0)}px`;
      }
    };
    return {
      layout() {
        // the pictures and their names stand clear of the three buttons
        L = env.phone
          ? {
              from: [R(24, 248, 165, 357), R(201, 248, 165, 357)],
              // the shape of a phone screen, so that each card ends where its picture does
              side: [R(14, 248, 176, 381), R(200, 248, 176, 381)],
              one: R(30, 248, 330, 400),
              two: R(45, 232, 300, 416),
              labels: { side: [R(18, 218), R(204, 218)], one: [R(30, 218), R(300, 218)] },
            }
          : {
              // the first two are where scene 3 leaves its pictures
              from: [R(334, 282, 176, 381), R(520, 282, 176, 381)],
              side: [R(130, 254, 560, 646), R(750, 254, 560, 646)],
              one: R(400, 240, 640, 638),
              two: R(380, 214, 600, 664),
              labels: { side: [R(134, 217), R(754, 217)], one: [R(306, 530), R(1064, 530)] },
            };
      },
      render(t) {
        now = t;
        if (dragged && Math.abs(t - dragged.t) > 0.006) dragged = null;
        const staged = env.mode === 'stage';
        const there = !staged || t >= 0 ? 1 : 0;
        const enter = staged ? F.glide(seg(t, 0, 0.13)) : 1;
        const exit = staged ? seg(t, 0.975, 1) : 0;
        fade(title, smooth(seg(t, 0.04, 0.12)) * (1 - exit));
        // the three ways of comparing, one after another, under their three buttons
        const picking = smooth(seg(t, 0.07, 0.13)) * (1 - seg(t, 0.49, 0.515));
        fade(modes, picking);
        const step = t < 0.2 ? 'side' : t < 0.4 ? 'slide' : t < 0.49 ? 'diff' : '';
        for (const button of buttons)
          button.setAttribute('aria-pressed', String(button.dataset.mode === step));

        const m = smooth(seg(t, 0.18, 0.26)); // side by side → slider
        // where the control has nothing to say it leaves, and the picture takes its room
        const grow = env.phone ? 0 : t > 0.45 ? (1 - picking) * 62 : 0;
        const one = R(L.one.x, L.one.y - grow, L.one.w, L.one.h + grow);
        // down the page, to the button: never past its foot, so the window ends where the picture does
        const pan = smooth(seg(t, 0.31, 0.39)) * deepest(one);
        const ra = mix(mix(L.from[0], L.side[0], enter), one, m);
        const rb = mix(mix(L.from[1], L.side[1], enter), one, m);
        const oa = there * (1 - seg(t, 0.36, 0.4));
        const ob = there * (1 - seg(t, 0.63, 0.67));
        show(va, ra, pan * m);
        fade(va.node, oa);
        cast(shA, ra, oa * (1 - seg(m, 0.6, 1)));
        show(vb, rb, pan * m);
        fade(vb.node, ob);

        // the slider: the scroll sweeps it, a hand takes it
        const sweep = lerp(0.86, 0.06, smooth(seg(t, 0.23, 0.33)));
        const u = dragged ? dragged.u : sweep;
        const open = m * (1 - seg(t, 0.36, 0.4));
        const cut = u * open * 640;
        put(clip, shift(cut, 0));
        put(unclip, shift(-cut, 0));
        put(split, shift(u * L.one.w, 0));
        const parted = seg(m, 0.75, 1) * (1 - seg(t, 0.34, 0.37));
        fade(split, parted);
        range.inert = parted < 0.5; // its ring is the split's
        range.style.pointerEvents = step === 'slide' && m > 0.9 && t < 0.34 ? 'auto' : 'none';
        if (!dragged) range.value = String(Math.round(u * 100));
        // your mark is on the picture by the time «Diferencia» rolls back up from over it
        fade(marked, seg(t, 0.46, 0.47));

        // names of what is compared
        // (away while the two windows slide into one: they would cross the pictures)
        const slides = env.phone ? 0 : seg(m, 0.02, 0.15) * (1 - seg(m, 0.9, 1));
        const named = seg(enter, 0.8, 1) * (1 - seg(t, 0.34, 0.38)) * (1 - slides) * there;
        const la = mix(L.labels.side[0], L.labels.one[0], m);
        const lb = mix(L.labels.side[1], L.labels.one[1], m);
        put(labA, shift(la.x, la.y));
        put(labB, shift(lb.x, lb.y));
        fade(labA, named);
        fade(labB, named);

        // your note stands beside the picture, its cord on the mark
        // it comes and goes solid and quickly: half faded and aside it only reads as a smudge
        const n = F.glide(seg(t, 0.49, 0.55));
        const off = seg(t, 0.64, 0.66);
        fade(note, seg(t, 0.49, 0.51) * (1 - off));
        put(note, shift((1 - n) * 26, 0));
        fade(leader, env.phone ? 0 : (1 - off) * seg(t, 0.49, 0.5));
        lead.style.strokeDashoffset = (1 - smooth(seg(t, 0.5, 0.57))).toFixed(4);

        // «Diferencia»: the product's own view unrolls over the «after», and rolls back up. Each new view covers
        // the one before with a hard edge: whole pixels of one or the other, no veil and no words read double
        const d = smooth(seg(t, 0.4, 0.43)) * (1 - smooth(seg(t, 0.48, 0.505)));
        show(vd, one, deepest(one), d);
        fade(vd.node, d > 0 ? 1 : 0);

        // the route of the task: sent back with your note, round 2 returns to you.
        // shown only for what it tells: the dip of the round, and the return from it
        const around = smooth(seg(t, 0.52, 0.565)) * (1 - smooth(seg(t, 0.645, 0.668)));
        fade(route, Math.max(around, smooth(seg(t, 0.85, 0.88))) * (1 - exit));
        const sent = smooth(seg(t, 0.575, 0.645));
        RW.dip.style.strokeDashoffset = (1 - sent).toFixed(4);
        RW.dip.style.visibility = sent > 0.01 ? '' : 'hidden';
        fade(RW.name, seg(t, 0.615, 0.65));
        const back = smooth(seg(t, 0.875, 0.93));
        const on =
          back > 0
            ? home.path.getPointAtLength(back * home.long)
            : gone.path.getPointAtLength(sent * gone.long);
        RW.now.setAttribute('cx', on.x.toFixed(1));
        RW.now.setAttribute('cy', on.y.toFixed(1));

        // what the round changed, in the code and in a text: they take the picture's place
        const c = smooth(seg(t, 0.665, 0.705)) * (1 - smooth(seg(t, 0.815, 0.845)));
        const later = smooth(seg(t, 0.69, 0.73)) * (1 - smooth(seg(t, 0.815, 0.845)));
        fade(code, c);
        put(code, shift(0, (1 - seg(t, 0.665, 0.72)) * 40));
        fade(text, later);
        put(text, shift(0, (1 - seg(t, 0.69, 0.745)) * 40));

        // round 2: the page with your answer beside it
        const two = smooth(seg(t, 0.85, 0.885));
        const rr = mix(one, L.two, smooth(seg(t, 0.9, 0.95)));
        show(vr, rr, deepest(rr), two);
        fade(vr.node, two > 0 ? 1 - exit : 0);
        fade(ring, seg(t, 0.93, 0.96));
        if (two > 0) cast(shB, two >= 1 ? rr : R(one.x, one.y, one.w, one.h * two), 1 - exit);
        else cast(shB, rb, ob);
        // on a phone your request and the answer take the label's place
        fade(labR, seg(t, 0.86, 0.885) * (1 - exit) * (env.phone ? 1 - seg(t, 0.89, 0.905) : 1));
        put(labR, env.phone ? shift(45, 200) : shift(46, 566));
        // your request and the answer come in from the side, solid, over the picture's margin
        const q = F.glide(seg(t, 0.89, 0.945));
        fade(asked, seg(t, 0.89, 0.906) * (1 - exit));
        put(asked, shift((1 - q) * (env.phone ? 40 : 420), 0));
      },
    };
  };

  // 5. The same page at the widths of the report, on a curve: the scroll turns it to where it breaks, a hand turns it anywhere.
  SCENES.widths = (el) => {
    const title = $(el, '.w-title');
    const line = $(el, '.w-line');
    const ring = $(el, '.w-ring');
    const items = $$(ring, '.w-item');
    const arrows = $(el, '.w-arrows');
    const report = $(el, '.w-report');
    const last = items.length - 1;
    const shape = items.map((item) =>
      window.GEO.widths.find((q) => q.w === Number(item.dataset.w)),
    );
    for (const [n, item] of items.entries()) {
      const g = shape[n];
      if (!g.box) continue;
      const [x, y, , h] = g.box;
      const mark = document.createElement('i');
      mark.className = 'w-cut';
      mark.style.cssText = `left:${(x / g.w) * 100}%;top:${(y / g.h) * 100}%;width:${((g.w - x) / g.w) * 100}%;height:${(h / g.h) * 100}%`;
      const said = document.createElement('b');
      said.className = 'w-fault';
      // under the box and no wider than it: the column beside it is not to be written over
      Object.assign(said.style, {
        top: `${((y + h + 6) / g.h) * 100}%`,
        left: `${(x / g.w) * 100}%`,
        width: `${((g.w - x) / g.w) * 100}%`,
      });
      said.textContent = window.T.faultWidth;
      $(item, '.w-shot').append(mark, said);
    }
    const shades = items.map((item) => {
      const shade = document.createElement('i');
      shade.className = 'w-shade';
      $(item, '.w-shot').append(shade);
      return shade;
    });
    const broken = shape.findIndex((g) => g.box); // the scroll ends at the width the report says it breaks
    const first = broken - 3; // and starts three turns before, where the page looks good
    let centres = [];
    let shown = null; // the index facing the reader, between two while it turns
    let base = 0; // where the scroll puts it
    let off = 0; // how far a hand turned it from there
    let offAt = 0;
    let now = 0;
    let grip = null;
    const turn = (to) => {
      off = clamp(Math.round(to), 0, last) - base;
      offAt = now;
      wake();
    };
    ring.addEventListener('pointerdown', (e) => {
      grip = {
        x: e.clientX,
        u: base + off,
        moved: false,
        item: items.indexOf(e.target.closest('.w-item')),
      };
      ring.setPointerCapture(e.pointerId);
    });
    ring.addEventListener('pointermove', (e) => {
      if (!grip) return;
      if (Math.abs(e.clientX - grip.x) > 5) grip.moved = true;
      off = clamp(grip.u - (e.clientX - grip.x) / env.k / (env.phone ? 190 : 420), 0, last) - base;
      offAt = now;
      wake();
    });
    const drop = () => {
      if (!grip) return;
      const g = grip;
      grip = null;
      turn(!g.moved && g.item >= 0 ? g.item : base + off);
    };
    ring.addEventListener('pointerup', drop);
    ring.addEventListener('pointercancel', drop);
    ring.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      turn(base + off + (e.key === 'ArrowLeft' ? -1 : 1));
    });
    $(el, '.w-prev').addEventListener('click', () => turn(base + off - 1));
    $(el, '.w-next').addEventListener('click', () => turn(base + off + 1));
    return {
      layout() {
        // each page as large as it fits: they narrow as the screens they were taken at do
        const [maxW, maxH] = env.phone ? [344, 400] : [660, 540];
        const sizes = shape.map(({ w, h }) => {
          const k = Math.min(maxW / w, maxH / h);
          return [w * k, h * k];
        });
        centres = [];
        sizes.forEach(([w, h], i) => {
          centres.push(i ? centres[i - 1] + (sizes[i - 1][0] + w) / 2 + (env.phone ? 22 : 40) : 0);
          Object.assign(items[i].style, {
            width: `${w.toFixed(1)}px`,
            height: `${h.toFixed(1)}px`,
            margin: `${(-h / 2).toFixed(1)}px 0 0 ${(-w / 2).toFixed(1)}px`,
            left: `${env.phone ? 195 : 720}px`,
          });
        });
        shown = null;
      },
      render(t, dt) {
        now = t;
        const staged = env.mode === 'stage';
        const steps = broken - first;
        const k = seg(t, 0.14, 0.8) * steps;
        const f = Math.min(steps - 1, Math.floor(k));
        // it rests on each width before it moves to the next
        base = env.mode === 'hand' ? broken : first + f + smooth(clamp((k - f) * 1.5 - 0.25));
        if (!grip && off && Math.abs(t - offAt) > 0.035) off = 0;
        const goal = clamp(base + off, 0, last);
        shown =
          shown === null || env.mode === 'still'
            ? goal
            : shown + (goal - shown) * (1 - Math.exp(-(dt || 16) / 130));
        if (Math.abs(goal - shown) < 0.002) shown = goal;

        // the next scene is already coming while this one leaves: no frame of the journey is empty
        const enter = smooth(seg(t, -0.035, 0.1));
        // gone before the diagram's page arrives: the two are never read through each other
        const exit = staged ? seg(t, 0.91, 0.965) : 0;
        // pictures may cross fade; two titles never stand on top of each other
        const said = staged ? 1 - seg(t, 0.9, 0.975) : 1;
        fade(title, seg(t, 0, 0.1) * said);
        fade(line, smooth(seg(t, 0.06, 0.18)) * said);
        fade(arrows, seg(t, 0.1, 0.18) * (1 - exit));
        // the report comes when the gallery stands on the width it names, and leaves as it turns away
        const there = (1 - smooth(seg(Math.abs(shown - broken), 0.08, 0.3))) * enter * (1 - exit);
        fade(report, there);
        put(report, shift(0, (1 - there) * 18));

        const i0 = Math.min(last - 1, Math.floor(shown));
        const s = lerp(centres[i0], centres[i0 + 1], shown - i0);
        // the reader stands inside the curve: the sides come forward and turn to face them
        const R = env.phone ? 470 : 900;
        items.forEach((item, i) => {
          const th = (centres[i] - s) / R;
          const far = Math.abs(th);
          const o = enter * (1 - exit) * (1 - seg(far, 1.05, 1.3));
          fade(item, o);
          item.classList.toggle('facing', Math.abs(shown - i) < 0.5);
          if (!o) return;
          const a = clamp(th, -1.3, 1.3);
          const rise = (1 - enter) * (60 + Math.abs(i - shown) * 40);
          put(
            item,
            `translate3d(${(R * Math.sin(a)).toFixed(1)}px,${rise.toFixed(1)}px,${(R * (1 - Math.cos(a))).toFixed(1)}px) rotateY(${(-a).toFixed(4)}rad)`,
          );
          fade(shades[i], clamp(far * 0.2));
        });
        return shown !== goal;
      },
    };
  };

  // 6. The layer opens as a real canvas: the product's own drawing, its arrows following what you move.
  SCENES.diagrams = (el) => {
    const title = $(el, '.d-title');
    const line = $(el, '.d-line');
    const page = $(el, '.d-page');
    const host = $(el, '.d-canvas');
    const file = $(el, '.d-file');
    const chrome = $$(el, '.d-chrome');
    const actions = $(el, '.d-actions');
    const scale = () => (env.phone ? 0.6 : 1.05);
    const moved = {}; // what the reader put somewhere else stays there, also across themes
    let model;
    let held = null;
    let scripted = null;
    const paint = () => {
      const key = env.phone ? `down_${window.Otea.theme()}` : window.Otea.theme();
      host.innerHTML = window.CANVAS?.[key]?.html ?? '';
      // a drawing that only has its light version keeps its light ground on the dark page
      host.classList.toggle('lit', Boolean(window.CANVAS?.[key]?.lit));
      model = drawing(host);
      for (const [id, b] of Object.entries(model.boxes)) {
        b.el.setAttribute('tabindex', '0');
        b.el.setAttribute('role', 'button');
        const name = [...b.el.querySelectorAll('span')].map((n) => n.textContent).join(' ');
        b.el.setAttribute('aria-label', `${name}. ${window.T.moveBox}`);
        if (moved[id]) model.move(id, ...moved[id]);
      }
      scripted = null;
    };
    paint();
    addEventListener('otea:theme', paint);
    const move = (id, x, y) => {
      const to = env.phone
        ? [clamp(x, 0, 364), clamp(y, 0, 390)]
        : [clamp(x, -60, 788), clamp(y, -30, 350)];
      moved[id] = to;
      model.move(id, ...to);
    };
    host.addEventListener('pointerdown', (e) => {
      const box = e.target.closest('.dl-box');
      if (!box) return;
      e.preventDefault();
      const id = box.dataset.id;
      held = { id, box, px: e.clientX, py: e.clientY, x: model.boxes[id].x, y: model.boxes[id].y };
      box.classList.add('held');
      host.setPointerCapture(e.pointerId);
    });
    host.addEventListener('pointermove', (e) => {
      if (!held) return;
      const unit = env.k * scale();
      move(held.id, held.x + (e.clientX - held.px) / unit, held.y + (e.clientY - held.py) / unit);
    });
    const release = () => {
      held?.box.classList.remove('held');
      held = null;
    };
    host.addEventListener('pointerup', release);
    host.addEventListener('pointercancel', release);
    host.addEventListener('keydown', (e) => {
      const box = e.target.closest('.dl-box');
      const step = {
        ArrowLeft: [-16, 0],
        ArrowRight: [16, 0],
        ArrowUp: [0, -16],
        ArrowDown: [0, 16],
      }[e.key];
      if (!box || !step) return;
      e.preventDefault();
      const b = model.boxes[box.dataset.id];
      move(box.dataset.id, b.x + step[0], b.y + step[1]);
    });
    return {
      render(t) {
        const staged = env.mode === 'stage';
        // gone before the desk arrives: two screens of the app are never read through each other
        const exit = staged ? seg(t, 0.905, 0.965) : 0;
        const enter = smooth(seg(t, -0.08, 0.22));
        const said = staged ? 1 - seg(t, 0.9, 0.975) : 1;
        fade(title, seg(t, 0, 0.1) * said);
        fade(line, smooth(seg(t, 0.34, 0.44)) * said);
        // the layer of the delivery turns to face you and becomes the page
        put(
          page,
          `perspective(1800px) translate3d(0,${((1 - enter) * 70).toFixed(1)}px,0) rotateY(${((1 - enter) * 34).toFixed(2)}deg) scale(${lerp(0.56, 1, enter).toFixed(4)})`,
        );
        fade(page, seg(t, -0.045, 0.045) * (1 - exit));
        fade(file, 1 - seg(t, 0.26, 0.34));
        for (const part of chrome) fade(part, smooth(seg(t, 0.3, 0.44)));
        fade(actions, smooth(seg(t, 0.36, 0.46)) * (1 - exit));
        // one box steps aside with the scroll, to show the arrows follow; a hand takes over from there
        const id = 'mail';
        if (model.boxes[id] && !moved[id]) {
          const k = smooth(seg(t, 0.5, 0.74));
          if (scripted !== k) {
            scripted = k;
            const from = env.phone
              ? window.CANVAS[`down_${window.Otea.theme()}`].boxes
              : window.CANVAS[window.Otea.theme()].boxes;
            const b = from.find((q) => q.id === id);
            model.move(id, b.x - k * (env.phone ? 0 : 92), b.y + k * (env.phone ? 40 : 62));
          }
        }
      },
    };
  };

  // 7. Everything goes back to one place: the cords gather the pieces, the phone approves, the row changes lane.
  SCENES.finale = (el) => {
    const title = $(el, '.f-title');
    const desk = $(el, '.f-desk');
    const svg = $(el, '.f-cords');
    const cords = $$(svg, 'path').map((p) => new Tie(p, 24));
    const pieces = $$(el, '.f-piece');
    const phone = $(el, '.f-phone');
    const toast = $(phone, '.f-toast');
    const install = $(el, '.f-install');
    // the approval, told the same way on both devices. `size` is the screen in the capture's own pixels, `row`
    // the line that folds, `node` its dot and `land` where it arrives in the agents' lane
    const approval = (screen, size, row, node, land, tail) => {
      const [w, h] = size;
      const [rx, ry, rw, rh] = row;
      const [nx, ny] = node;
      const [ax, ay] = land;
      const part = (c) => $(screen, c);
      const hole = part('.f-hole');
      const ko = part('.f-ko');
      const copy = part('.f-row');
      const after = part('.f-after');
      const light = part('.f-light');
      const trace = $(light, '.f-trace');
      const pulse = $(light, '.f-pulse');
      const pct = (v, of) => `${((v / of) * 100).toFixed(2)}%`;
      hole.style.clipPath =
        copy.style.clipPath = `inset(${pct(ry, h)} ${pct(w - rx - rw, w)} ${pct(h - ry - rh, h)} ${pct(rx, w)})`;
      copy.style.transformOrigin = `50% ${pct(ny, h)}`;
      Object.assign(ko.style, {
        left: pct(nx - 11, w),
        top: pct(ny - 11, h),
        width: pct(22, w),
        height: pct(22, h),
      });
      // along the row, down your lane, and over to the agents'
      const flat = rx + rw - 12 - (nx + 12);
      trace.setAttribute(
        'd',
        `M${rx + rw - 12} ${ny}H${nx + 12}C${nx + 5} ${ny} ${nx} ${ny + 4} ${nx} ${ny + 12}V${ay - 36}C${nx} ${ay - 16} ${ax} ${ay - 20} ${ax} ${ay}`,
      );
      const reach = trace.getTotalLength();
      // the new state comes in two whole pieces, cut between rows: where the line lands, then the rest
      const below = `inset(${pct(ry - 2, h)} 0 0 0)`;
      return {
        render(t) {
          fade(hole, t >= 0.645 ? 1 : 0);
          fade(copy, t >= 0.645 ? 1 - seg(t, 0.69, 0.705) : 0);
          put(copy, `scaleY(${lerp(1, 0.015, smooth(seg(t, 0.645, 0.7))).toFixed(4)})`);
          fade(ko, t >= 0.705 ? 1 : 0);
          const run = seg(t, 0.7, 0.775);
          fade(light, seg(t, 0.688, 0.702) * (1 - seg(t, 0.79, 0.815)));
          const head = lerp(flat, reach, F.drift(run));
          const long = lerp(flat * 0.94, tail, smooth(seg(run, 0, 0.6)));
          trace.style.strokeDasharray = `${long.toFixed(1)} ${(reach + 40).toFixed(1)}`;
          trace.style.strokeDashoffset = (long - head).toFixed(1);
          const at = trace.getPointAtLength(head);
          pulse.setAttribute('cx', at.x.toFixed(1));
          pulse.setAttribute('cy', at.y.toFixed(1));
          light.style.setProperty('--lit', `${Math.round((1 - smooth(seg(run, 0.45, 1))) * 100)}%`);
          fade(after, t >= 0.772 ? 1 : 0);
          after.style.clipPath = t >= 0.8 ? 'none' : below;
        },
      };
    };
    const G = window.GEO;
    const mid = ([x, y, w, h]) => [x + w / 2, y + h / 2];
    const devices = [
      approval(desk, [1440, 900], G.turnDesk.row, mid(G.turnDesk.node), mid(G.turnAfter.node), 46),
      approval(
        $(phone, '.f-screen'),
        [390, 844],
        [68, G.turnPhone.row[1], 306, G.turnPhone.row[3]],
        mid(G.turnPhone.node),
        [32.5, mid(G.approvedPhone.coming)[1]],
        26,
      ),
    ];
    // where each piece stands before it is gathered: centre and width, in the board's units
    const FROM = [
      [186, 462, 236],
      [1262, 326, 150],
      [1232, 690, 360],
      [252, 790, 320],
      [806, 778, 330],
      [1180, 500, 300],
    ];
    // each piece goes home through the nearest point of the desk's edge (80, 172, 940 wide, 587 tall)
    const EDGE = FROM.map(([x, y]) =>
      x > 80 && x < 1020 && y > 172 && y < 759 ? [80, y] : [clamp(x, 80, 1020), clamp(y, 172, 759)],
    );
    const nodes = $$(el, '.f-nodes circle');
    nodes.forEach((node, i) => {
      node.setAttribute('cx', EDGE[i][0]);
      node.setAttribute('cy', EDGE[i][1]);
      node.setAttribute('r', '5');
    });
    let sizes = [];
    let past = null;
    return {
      layout() {
        sizes = pieces.map((p, i) => {
          p.style.width = `${env.phone ? FROM[i][2] * 0.42 : FROM[i][2]}px`;
          return { w: p.offsetWidth, h: p.offsetHeight };
        });
        for (const c of cords) c.ends = null;
      },
      render(t, dt) {
        fade(title, seg(t, 0, 0.1));
        const come = smooth(seg(t, -0.08, 0.1));
        fade(desk, seg(t, -0.04, 0.04));
        put(desk, `scale(${lerp(0.95, 1, come).toFixed(4)})`);
        const jump = past === null || Math.abs(t - past) > 0.25;
        past = t;
        let moving = false;
        pieces.forEach((piece, i) => {
          const [fx, fy] = FROM[i];
          const [dx, dy] = EDGE[i];
          const early = 1 - smooth(seg(t, -0.02, 0.13));
          const pull = F.glide(seg(t, 0.2 + i * 0.022, 0.45 + i * 0.022));
          const x = lerp(fx + (fx - 720) * 0.7 * early, dx, pull);
          const y = lerp(fy + (fy - 480) * 0.7 * early, dy, pull);
          const s = lerp(1, 0.04, pull);
          const o = seg(t, -0.01, 0.04) * (1 - seg(pull, 0.55, 0.86));
          fade(piece, env.phone ? 0 : o);
          put(
            piece,
            `${shift(x - sizes[i].w / 2, y - sizes[i].h / 2)} perspective(1400px) rotateY(${((1 - pull) * (fx < 720 ? 14 : -14)).toFixed(2)}deg) scale(${s.toFixed(4)})`,
          );
          const cord = cords[i];
          const shownCord = env.phone ? 0 : seg(t, 0.1, 0.18) * (1 - seg(pull, 0.86, 0.99));
          fade(cord.path, shownCord * 0.75);
          // the first piece starts over the desk: its cord is all behind it, and a lone node would say nothing
          fade(nodes[i], env.phone || i === 0 ? 0 : seg(t, 0.1, 0.18) * (1 - seg(pull, 0.9, 1)));
          if (!shownCord) {
            cord.ends = null;
            return;
          }
          // slack until the pull begins, then drawn tight
          cord.hold(dx, dy, x, y, lerp(70, 4, seg(pull, 0, 0.4)), jump);
          moving = cord.step(dt || 16) || moving;
        });

        // on a phone there are no pieces to wait for: it rises at once
        const q = F.glide(env.phone ? seg(t, 0.02, 0.3) : seg(t, 0.46, 0.58));
        fade(phone, env.phone ? seg(t, -0.08, 0.04) : seg(t, 0.46, 0.5));
        put(phone, shift(env.phone ? 0 : (1 - q) * 430, env.phone ? (1 - q) * 140 : 0));
        // approve: the notice comes in over the list as it was, then the row folds into light and changes lane,
        // on the phone and on the desk in the same gesture
        fade(toast, t >= 0.59 ? 1 : 0);
        put(toast, `translateY(${(-(1 - F.glide(seg(t, 0.59, 0.638))) * 140).toFixed(1)}%)`);
        for (const d of devices) d.render(t);
        fade(install, smooth(seg(t, 0.84, 0.92)));
        return moving;
      },
    };
  };

  /* ── the engine ──────────────────────────────────────────────────────────────────────────────── */
  const narrow = window.OteaNarrow; // Home.astro, which sets the mode before the first paint
  const journey = document.querySelector('.journey');
  const sky = document.querySelector('.sky');
  const head = document.querySelector('.site-head');

  env.mode = reduced.matches ? 'still' : narrow.matches ? 'hand' : 'stage';
  env.phone = narrow.matches;
  root.dataset.mode = env.mode;
  root.classList.toggle('is-phone', env.phone);
  reduced.addEventListener('change', () => location.reload());
  narrow.addEventListener('change', () => location.reload());

  // still: a scene that says several things is laid out once for each
  if (env.mode === 'still') {
    for (const el of $$(document, '.scene')) {
      const stills = el.dataset.still.split(',').map(Number);
      let after = el;
      stills.forEach((t, i) => {
        const node = i === 0 ? el : el.cloneNode(true);
        node.dataset.at = String(t);
        if (i > 0) {
          node.removeAttribute('id');
          node.classList.add('again');
          after.after(node);
          after = node;
        }
      });
    }
    pictures();
  }

  const scenes = $$(document, '.scene').map((el) => {
    const api = SCENES[el.dataset.scene](el);
    return {
      el,
      api,
      name: el.dataset.scene,
      len: Number(el.dataset.len),
      hand: Number(el.dataset.hand),
      start: 0,
      top: 0,
      live: null,
    };
  });
  // How much of the page's scroll each moment takes. A scene is written in its own t; here the scroll is
  // handed out over it: every movement gets SLOW times its length, and what is there to be read or looked at
  // rests: [from, to, screens of scroll] more between those two t. A rest never stands where two scenes meet
  // (they are timed to each other), so there both run at the same pace.
  const SLOW = env.mode === 'hand' ? 1.5 : 1.25;
  const RESTS = {
    stage: {
      plan: [
        [0.075, 0.1, 0.16], // the sentence, enormous
        [0.285, 0.3, 0.1],
        [0.42, 0.49, 0.2], // written in the box
        [0.69, 0.72, 0.3], // your message and the answer
        [0.92, 0.93, 0.28], // the task and its route
      ],
      explode: [
        [0.075, 0.085, 0.1],
        [0.55, 0.8, 0.3], // the five layers
      ],
      look: [
        [0.13, 0.18, 0.2], // side by side
        [0.235, 0.325, 0.25], // the slider
        [0.43, 0.478, 0.22], // the difference
        [0.57, 0.64, 0.35], // your note, and the task sent back
        [0.745, 0.815, 0.35], // the code and the text
        [0.885, 0.89, 0.08],
        [0.96, 0.975, 0.32], // round 2 and its answer
      ],
      widths: [
        [0.14, 0.8, 0.3],
        [0.8, 0.9, 0.28], // the report, on the width it names
      ],
      diagrams: [
        [0.46, 0.5, 0.12],
        [0.5, 0.74, 0.12],
        [0.75, 0.89, 0.2],
      ],
      finale: [
        [0.15, 0.2, 0.18], // the pieces, before they are gathered
        [0.2, 0.5, 0.12],
        [0.638, 0.645, 0.18], // the notice
        [0.645, 0.8, 0.28], // the row changes lane
        [0.815, 0.84, 0.12],
        [0.92, 1, 0.2],
      ],
    },
    hand: {
      plan: [
        [0.075, 0.1, 0.12],
        [0.42, 0.49, 0.18],
        [0.69, 0.72, 0.28],
        [0.92, 1, 0.22],
      ],
      explode: [
        [0.08, 0.167, 0.14], // each layer in its turn
        [0.303, 0.357, 0.16],
        [0.493, 0.547, 0.16],
        [0.683, 0.737, 0.16],
        [0.873, 1, 0.16],
      ],
      look: [
        [0.13, 0.18, 0.16],
        [0.235, 0.325, 0.2],
        [0.43, 0.478, 0.18],
        [0.57, 0.64, 0.3],
        [0.745, 0.815, 0.3],
        [0.96, 1, 0.28],
      ],
      finale: [
        [0.02, 0.3, 0.15],
        [0.638, 0.645, 0.15],
        [0.645, 0.8, 0.3],
        [0.92, 1, 0.15],
      ],
    },
  };
  // `to`: the screens of scroll from a scene's start to its t; `at`: the t that many screens in
  const course = (length, rests = []) => {
    const base = length * SLOW;
    const to = (t) => base * t + rests.reduce((sum, [a, b, more]) => sum + more * seg(t, a, b), 0);
    const knots = [0, ...rests.flatMap(([a, b]) => [a, b]), 1].map((t) => [to(t), t]);
    const long = to(1);
    const at = (d) => {
      if (!base || d <= 0) return base ? d / base : 0;
      if (d >= long) return 1 + (d - long) / base;
      const i = knots.findIndex(([y]) => y > d);
      const [y0, t0] = knots[i - 1];
      const [y1, t1] = knots[i];
      return lerp(t0, t1, (d - y0) / (y1 - y0));
    };
    return { to, at, long };
  };
  let total = 0; // in the scenes' own lengths, which time them to each other
  let screens = 0; // and in screens of scroll
  for (const s of scenes) {
    s.course = course(env.mode === 'hand' ? s.hand : s.len, RESTS[env.mode]?.[s.name]);
    s.start = total;
    s.begin = screens;
    total += s.len;
    screens += s.course.long;
  }
  // where the stage is, in the scenes' own lengths, when the page stands at y
  const stageAt = (y) => {
    const d = (y - journeyTop) / vh;
    const s = scenes.findLast((q) => d >= q.begin) ?? scenes[0];
    return s.start + s.course.at(d - s.begin) * s.len;
  };
  const find = (name) => scenes.find((s) => s.name === name);

  let vw = 0;
  let vh = 0;
  let journeyTop = 0;
  let journeyEnd = 0;
  function layout() {
    vw = root.clientWidth;
    vh = innerHeight;
    env.k = env.phone
      ? Math.min(vw / 390, vh / 780)
      : env.mode === 'still'
        ? Math.min(vw / 1440, 1.2)
        : Math.min(vw / 1440, vh / 900);
    root.style.setProperty('--k', env.k.toFixed(5));
    if (env.mode === 'stage') journey.style.height = `${(screens + 1) * vh}px`;
    if (env.mode === 'hand') {
      journey.style.height = 'auto';
      for (const s of scenes) s.el.style.height = `${Math.round((s.course.long + 1) * vh)}px`;
    }
    journeyTop = journey.getBoundingClientRect().top + scrollY;
    journeyEnd = journeyTop + journey.offsetHeight;
    for (const s of scenes) {
      s.top = s.el.getBoundingClientRect().top + scrollY;
      s.live = null;
      s.api.layout?.();
    }
    if (env.mode === 'still') fit();
  }

  // still: each scene takes the height of what it shows, no more
  function fit() {
    for (const s of scenes) {
      s.api.render(Number(s.el.dataset.at), 1000);
      // the first one keeps the room the header takes
      if (s.name === 'hero') continue;
      const board = $(s.el, '.board');
      const zero = board.getBoundingClientRect().top;
      let top = Infinity;
      let bottom = -Infinity;
      const look = (node, from, to) => {
        const css = getComputedStyle(node);
        if (css.display === 'none' || css.visibility === 'hidden' || Number(css.opacity) < 0.05)
          return;
        const ink =
          node.matches('img, path, circle, rect, line, input, button') ||
          [...node.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        const clips = css.overflowY === 'hidden' || css.overflowY === 'clip';
        // a window cut with `clip-path: inset()` ends where the cut does, not where its picture does
        const cut = node.offsetHeight
          ? /^inset\(([^)]*?)(?: round [^)]*)?\)/.exec(css.clipPath)?.[1].split(' ')
          : null;
        const r = ink || clips || cut ? node.getBoundingClientRect() : null;
        let lo = from;
        let hi = to;
        if (clips) {
          lo = Math.max(lo, r.top);
          hi = Math.min(hi, r.bottom);
        }
        if (cut) {
          const px = (v) =>
            ((v.endsWith('%') ? (parseFloat(v) / 100) * node.offsetHeight : parseFloat(v)) *
              r.height) /
            node.offsetHeight;
          lo = Math.max(lo, r.top + px(cut[0]));
          hi = Math.min(hi, r.bottom - px(cut[2] ?? cut[0]));
        }
        if (ink && r.width && r.height && Math.max(r.top, lo) < Math.min(r.bottom, hi)) {
          top = Math.min(top, Math.max(r.top, lo) - zero);
          bottom = Math.max(bottom, Math.min(r.bottom, hi) - zero);
        }
        for (const child of node.children) look(child, lo, hi);
      };
      for (const child of board.children) look(child, -Infinity, Infinity);
      if (bottom <= top) continue;
      const pad = 44 * env.k;
      // the comparison's buttons are read with the pictures under them, not as the foot of those above
      const above = s.name === 'look' && s.el.classList.contains('again') ? pad * 2 : pad;
      board.style.marginTop = `${(above - top).toFixed(1)}px`;
      $(s.el, '.pin').style.height = `${Math.ceil(bottom - top + above + pad)}px`;
    }
    for (const s of scenes) s.top = s.el.getBoundingClientRect().top + scrollY;
    journeyEnd = journeyTop + journey.offsetHeight;
  }

  let cur = null;
  let target = 0;
  let ptx = 0;
  let pty = 0;
  let raf = 0;
  let then = 0;
  let dirty = true;
  wake = () => {
    dirty = true;
    if (!raf) raf = requestAnimationFrame(frame);
  };

  function frame(stamp) {
    raf = 0;
    const dt = Math.min(48, then ? stamp - then : 16);
    then = stamp;
    target = scrollY;
    // the wheel moves in steps; the page follows within a few frames and rests
    if (cur === null || env.mode !== 'stage' || Math.abs(target - cur) > vh * 1.5) cur = target;
    else cur += (target - cur) * (1 - Math.exp(-dt / 70));
    if (Math.abs(target - cur) < 0.4) cur = target;
    const ease = 1 - Math.exp(-dt / 180);
    env.px += (ptx - env.px) * ease;
    env.py += (pty - env.py) * ease;
    if (Math.abs(ptx - env.px) + Math.abs(pty - env.py) < 0.004) {
      env.px = ptx;
      env.py = pty;
    }
    let moving = cur !== target || env.px !== ptx || env.py !== pty;
    dirty = false;

    if (env.mode === 'stage') {
      const at = stageAt(cur);
      for (const s of scenes) {
        const t = (at - s.start) / s.len;
        const before = at - s.start;
        const past = at - (s.start + s.len);
        const live = (s.start === 0 || before > -0.1) && (s.name === 'finale' || past < 0.02);
        if (live !== s.live) {
          s.live = live;
          s.el.classList.toggle('live', live);
        }
        if (live) moving = s.api.render(t, dt) || moving;
      }
      const deep = find('explode').start;
      const light = find('widths').start;
      sky.style.opacity = (
        smooth(seg(at, deep - 0.13, deep + 0.03)) *
        (1 - smooth(seg(at, light - 0.06, light + 0.1)))
      ).toFixed(3);
    } else {
      for (const s of scenes) {
        const top = s.top - cur;
        const near = top < vh * 1.4 && top + s.el.offsetHeight > -vh * 0.4;
        if (near !== s.live) {
          s.live = near;
          s.el.classList.toggle('live', near);
        }
        if (!near) continue;
        // a scene nothing scrubs on a phone rests finished; the first one rests as it opens
        const t =
          env.mode === 'still'
            ? Number(s.el.dataset.at)
            : s.hand
              ? clamp(s.course.at((cur - s.top) / vh))
              : s.name === 'hero'
                ? 0
                : 1;
        moving = s.api.render(t, dt) || moving;
      }
    }
    // over the stage the header has no ground, so the last scene stands whole under it
    head.classList.toggle('solid', env.mode === 'stage' ? cur > journeyEnd - vh + 4 : cur > 8);
    if (moving || dirty) {
      if (!raf) raf = requestAnimationFrame(frame);
    } else then = 0;
  }

  // the place to scroll to so that a scene stands at t
  const placeOf = (s, t) =>
    env.mode === 'stage'
      ? journeyTop + (s.begin + s.course.to(t)) * vh
      : env.mode === 'hand'
        ? s.top + s.course.to(t) * vh
        : s.top;
  const go = (y) => scrollTo({ top: y, behavior: reduced.matches ? 'auto' : 'smooth' });
  addEventListener('goto', (e) =>
    go(
      placeOf(
        scenes.find((s) => s.el.contains(e.target)),
        e.detail,
      ),
    ),
  );
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-goto]');
    if (!link) return;
    e.preventDefault();
    const s = find(link.dataset.goto);
    go(placeOf(s, env.phone ? 0.75 : 0.62));
  });
  // the addresses the old home gave (#what, #talk, #handoff, #phone) and «#como-funciona» stand for a moment of a
  // scene: the reader is taken there, not to where the stacked stage would put the bare anchor
  const PLACES = {
    what: 'plan',
    talk: 'plan',
    'como-funciona': 'plan',
    handoff: 'explode',
    phone: 'finale',
  };
  function toHash() {
    const name = PLACES[location.hash.slice(1)];
    if (name) scrollTo({ top: placeOf(find(name), env.phone ? 0.75 : 0.62), behavior: 'instant' });
  }
  addEventListener('hashchange', toHash);
  // the keyboard reaches what is seen: a control it comes to brings its scene to where that scene rests
  document.addEventListener('focusin', (e) => {
    const s = scenes.find((q) => q.el.contains(e.target));
    if (!s || !e.target.matches(':focus-visible')) return;
    const stills = s.el.dataset.still.split(',').map(Number);
    const at = env.mode === 'stage' ? stageAt(scrollY) : null;
    // the diagram's rest is where it is leaving: a focused box is shown a little before
    // (the comparison's slider is an unseen input over the split: it is shown where the split is)
    const slider = e.target.matches('.k-range');
    const rest = slider
      ? 0.29
      : s.name === 'hero'
        ? 0
        : s.name === 'diagrams'
          ? 0.75
          : stills[0] || 0.14;
    // out of its scene, or in it and not come in yet (or already gone): go where the scene stands complete
    let seen = 1;
    if (slider) seen = Math.abs(at - s.start - rest * s.len) < 0.04 * s.len ? 1 : 0;
    else
      for (let n = e.target; n && n !== s.el; n = n.parentElement)
        seen *= Number(getComputedStyle(n).opacity);
    // (a scene never drawn yet says nothing of itself by its opacity: where the page is says it)
    const away = scrollY < placeOf(s, 0) - 4 || scrollY > placeOf(s, 1) + 4;
    if (env.mode !== 'still' && (away || seen < 0.9)) scrollTo({ top: placeOf(s, rest) });
  });

  // the commands are copied; where the browser will not, the text stays there to select
  document.addEventListener('click', (e) => {
    const button = e.target.closest('[data-copy]');
    if (!button) return;
    navigator.clipboard?.writeText(button.dataset.copy).then(() => {
      button.textContent = window.T.copied;
      setTimeout(() => {
        button.textContent = window.T.copy;
      }, 1600);
    });
  });
  // the list of what else there is: pointing at a line, or focusing or tapping it, shows its picture
  const more = $$(document, '.more-list button');
  const pics = $$(document, '.more-pics figure');
  const choose = (button) => {
    for (const b of more) b.setAttribute('aria-pressed', String(b === button));
    for (const [i, p] of pics.entries()) p.classList.toggle('on', i === Number(button.dataset.pic));
  };
  // on a phone the picture opens under its line: the line stays where the finger or the eye has it
  const held = (button) => {
    const top = button.getBoundingClientRect().top;
    choose(button);
    const moved = button.getBoundingClientRect().top - top;
    if (moved) scrollBy({ top: moved, behavior: 'instant' });
  };
  for (const button of more) {
    // a finger's «enter» comes before its tap and would move the list under it
    button.addEventListener(
      'pointerenter',
      (e) => e.pointerType === 'mouse' && !env.phone && choose(button),
    );
    button.addEventListener('focus', () => button.matches(':focus-visible') && held(button));
    button.addEventListener('click', () => held(button));
  }

  addEventListener('scroll', wake, { passive: true });
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse' || env.mode !== 'stage') return;
      ptx = clamp((e.clientX / vw) * 2 - 1, -1, 1);
      pty = clamp((e.clientY / vh) * 2 - 1, -1, 1);
      const x = 720 + (e.clientX - vw / 2) / env.k;
      const y = 450 + (e.clientY - vh / 2) / env.k;
      for (const s of scenes) if (s.live) s.api.pointer?.(x, y);
      wake();
    },
    { passive: true },
  );
  let timer = 0;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      layout();
      wake();
    }, 80);
    wake();
  });
  addEventListener('otea:theme', wake);

  // The graphics card builds each effect the first time it meets it, which cost the first scroll long frames.
  // So each scene is drawn beforehand, unseen, at the states it will show: one scene at a time, a state each
  // two frames, only while the reader is still at the top; then it is put back as it was.
  // Only on the stage: on a phone a scene has to leave its block to be drawn, which the browser counts as the
  // page moving under the reader (and takes its picture for the page's largest one).
  function warm() {
    if (env.mode !== 'stage' || scrollY > 4) return;
    // the costliest first: a reader who starts before this ends has at least those
    const queue = ['widths', 'explode', 'look', 'finale', 'diagrams', 'plan'].flatMap((name) =>
      [-0.02, 0, 0.04, 0.4, 0.55, 0.78, 0.93].map((t) => [find(name), t]),
    );
    let held = null;
    const release = () => {
      held.el.classList.remove('warm-one');
      held.el.inert = false;
      held.api.render(0, 16);
      held.api.layout?.();
      held = null;
    };
    const next = () => {
      const [s, t] = scrollY > 4 ? [] : (queue.shift() ?? []);
      if (held && held !== s) release();
      if (!s) {
        wake();
        return;
      }
      if (!held) {
        held = s;
        s.el.classList.add('warm-one');
        s.el.inert = true; // drawn for the graphics card, not for the person
      }
      // a long step: what eases toward its place (the gallery, the cords) is drawn there, not on the way
      s.api.render(t, 1000);
      // two frames alone can run ahead of the graphics card: it is given time to draw what it was handed
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(next, 40)));
    };
    next();
  }

  // for the captures and checks: where to scroll so that a scene stands at t
  window.OteaHome = { placeOf: (name, t) => placeOf(find(name), t) };

  layout();
  wake();
  document.fonts.ready.then(() => {
    layout();
    wake();
  });
  addEventListener('load', () => {
    root.classList.add('loaded');
    layout();
    toHash();
    wake();
    // On the stage every scene stands over the others: decode what the next ones show before the reader gets
    // there. A phone takes each picture as the reader comes near it, and no sooner.
    if (env.mode !== 'stage') return;
    const soon = window.requestIdleCallback ?? ((f) => setTimeout(f, 300));
    soon(() => {
      for (const img of $$(document, 'img')) {
        img.loading = 'eager';
        img.decode?.().catch(() => {});
      }
      warm();
    });
  });
})();
