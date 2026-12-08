// The header's behaviour on the landing: the light/dark switch (scripts/theme.ts, the app's own circle that grows from
// the button), the compact menu on a narrow screen, the block the visitor is reading marked in the nav, and the bar's
// hairline firming once the page has moved.
import './zoom.ts';
import './theme.ts';

const bar = document.querySelector<HTMLElement>('.bar');
const nav = document.getElementById('nav');
const menuBtn = document.getElementById('menu-btn') as HTMLButtonElement | null;

// ── the compact menu ────────────────────────────────────────────────────────────────────────────────────────
const setOpen = (open: boolean, focusButton = false) => {
  if (!bar || !menuBtn) return;
  bar.dataset.open = String(open);
  menuBtn.setAttribute('aria-expanded', String(open));
  if (!open && focusButton) menuBtn.focus();
};
menuBtn?.addEventListener('click', () => setOpen(menuBtn.getAttribute('aria-expanded') !== 'true'));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && bar?.dataset.open === 'true') setOpen(false, true);
});
nav?.addEventListener('click', (e) => {
  if ((e.target as Element).closest('a')) setOpen(false);
});
addEventListener('pointerdown', (e) => {
  if (bar?.dataset.open === 'true' && !bar.contains(e.target as Node)) setOpen(false);
});
// the links stand in the bar from this width; under it they are the menu (styles/landing.css and styles/quiet.css say
// the same number, where it was measured: the centre and both sides fit the page's measure from there)
const MENU = '(max-width: 1099px)';
matchMedia(MENU).addEventListener('change', (e) => !e.matches && setOpen(false));

// ── where the visitor is ────────────────────────────────────────────────────────────────────────────────────
// The scenes are the example block; the link of the block being read says so (aria-current, its ink, and the disc on the
// bar's hairline under it, so it is not only a colour).
const BLOCKS: Record<string, string> = {
  what: 'what',
  talk: 'how',
  handoff: 'how',
  phone: 'how',
  install: 'install',
  not: 'not',
};
const links = [...document.querySelectorAll<HTMLAnchorElement>('[data-nav]')];
const sections = Object.keys(BLOCKS)
  .map((id) => document.getElementById(id))
  .filter((el): el is HTMLElement => !!el);
let marked = '';
let queued = false;

// The disc on the bar's hairline stands under the label of the block being read, and slides to the next one. It is
// placed from the label's own box (in the bar's coordinates), so it follows the language, the font and the width; on a
// narrow screen the menu's rows carry their own disc (styles/quiet.css) and this one rests.
const here = document.getElementById('here');
let shown = false;
const place = () => {
  if (!bar || !here) return;
  const a = links.find((l) => l.dataset.nav === marked);
  const wide = a && a.getClientRects().length > 0 && !matchMedia(MENU).matches;
  if (!a || !wide) {
    here.removeAttribute('data-on');
    shown = false;
    return;
  }
  const br = bar.getBoundingClientRect();
  const ar = a.getBoundingClientRect();
  here.style.setProperty('--here-x', `${ar.left - br.left + ar.width / 2}px`);
  // the first time it appears it is already under its label: only the next moves slide
  if (!shown) {
    here.setAttribute('data-jump', '');
    void here.offsetWidth;
    here.removeAttribute('data-jump');
  }
  here.setAttribute('data-on', '');
  shown = true;
};
const read = () => {
  queued = false;
  const barH = bar?.getBoundingClientRect().height ?? 0;
  const line = barH + innerHeight * 0.3;
  let now = '';
  for (const s of sections) if (s.getBoundingClientRect().top <= line) now = BLOCKS[s.id] ?? '';
  // the foot of the page is no block's: once it is reached (its top at the reading line, or the page at its end) none is marked
  const foot = document.querySelector('footer.foot');
  if (
    (foot && foot.getBoundingClientRect().top <= line) ||
    innerHeight + scrollY >= document.documentElement.scrollHeight - 4
  )
    now = '';
  if (now !== marked) {
    marked = now;
    for (const a of links) {
      if (a.dataset.nav === now) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    }
    place();
  }
  if (bar) bar.dataset.scrolled = String(scrollY > 4);
};
const queue = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(read);
};
addEventListener('scroll', queue, { passive: true });
addEventListener('resize', () => {
  queue();
  shown = false;
  place();
});
read();
document.fonts?.ready.then(() => {
  shown = false;
  place();
});

// ── a link with a hash, once the page has settled ──────────────────────────────────────────────────────────
// The browser scrolls to the hash when the page loads; the fonts and the scenes' stages then settle and can move the
// block, so it is put under the bar once more, unless the visitor has moved on by then.
const hash = decodeURIComponent(location.hash.slice(1));
const target = hash ? document.getElementById(hash) : null;
if (target) {
  // Where the page stood when it was last put under the bar. It is not read when this script runs: the browser may not have
  // scrolled to the hash yet (a block far down would then look like a page the visitor has scrolled on), so the first look takes
  // what the browser did, and a later one yields only if the page has been moved since by something other than the layout.
  let last = -1;
  let moved = false;
  addEventListener('wheel', () => (moved = true), { once: true, passive: true });
  addEventListener('touchmove', () => (moved = true), { once: true, passive: true });
  const again = () => {
    if (moved || (last >= 0 && Math.abs(scrollY - last) > 80)) return;
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
    last = scrollY;
  };
  document.fonts?.ready.then(again);
  addEventListener('load', () => setTimeout(again, 300));
}
