// What stands under the site's bar on «Diagramas» and on the guide's page. The text is all in the
// HTML; the scripts only copy the guide, say where the person is and move the figure. The classes
// of its own start with `dg-`: the site's styles and the app's are on these pages too.

import { exampleOf, FILE, linesOf } from './example.ts';
import { escaped, render } from './md.mjs';
import { PAGES, WORDS } from './words.mjs';

const COPY = `<svg class="dg-ic dg-ic-copy" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.8"></rect><path d="M10.5 3.2V3A1.5 1.5 0 0 0 9 1.5H3.5A1.5 1.5 0 0 0 2 3v5.5A1.5 1.5 0 0 0 3.5 10h.2"></path></svg><svg class="dg-ic dg-ic-done" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.6l3 3 6.6-7"></path></svg>`;

const copyButton = (label, kind) =>
  `<button type="button" class="${kind}" data-copy-guide><span>${label}</span>${COPY}</button>`;

const said = () => `<p class="dg-said" role="status" data-said></p>`;

// The bar of the parts, the same on both pages: from any of them to the others and to the playground.
function parts(w, at, current, action) {
  const part = (id, label) =>
    `<a href="${at.section}#${id}" data-part="${id}"${current === id ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<nav class="dg-nav" aria-label="${w.onPage}"><div class="wrap">
<a class="dg-name" href="${at.section}">${w.name}</a>
<div class="dg-parts">${part('como', w.how)}${part('agente', w.agent)}${part('otea', w.with)}</div>
<div class="dg-do">${action}</div>
</div></nav>`;
}

const fileBlock = (lines, version) =>
  `<pre class="dg-code" data-version="${version}" tabindex="0"><code>${lines
    .map(
      (l) =>
        `<span class="dg-line"${l.mark ? ` data-mark="${l.mark}"` : ''}>${escaped(l.text) || ' '}</span>`,
    )
    .join('')}</code></pre>`;

export function sectionPage(lang, guide) {
  const w = WORDS[lang];
  const at = PAGES[lang];
  const { before, after } = exampleOf(lang);
  const list = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
  const read = render(guide);
  return `${parts(w, at, undefined, `<a class="dg-try" href="${at.play}">${w.playShort}</a>`)}
<header class="wrap dg-hero" id="top">
<div><h1>${w.name}</h1><p>${w.lede}</p></div>
<div class="dg-acts" id="acts">
<a class="cta" href="${at.play}">${w.play}</a>
${copyButton(w.copyForAgent, 'chip')}
</div>
</header>
<section class="wrap dg-sec dg-how" id="como" data-beat="0">
<h2 class="sec-title">${w.how}</h2>
<div class="dg-how-grid">
<div class="dg-view">
<div class="dg-stage">
<div id="fig" class="dg-fig" role="img" aria-label="${w.figure}"></div>
<button type="button" class="dg-play" id="fig-play" data-pause="${w.pause}" data-resume="${w.resume}" hidden>${w.pause}</button>
</div>
<p class="dg-caption" data-caption aria-hidden="true">${w.beats[0][0]}</p>
</div>
<div class="dg-side">
<ol class="dg-beats">${w.beats
    .map(
      ([title, text], i) =>
        `<li><button type="button" data-go="${i}"${i ? '' : ' aria-current="step"'}><b>${title}</b><span>${text}</span></button></li>`,
    )
    .join('')}</ol>
<figure class="dg-file">
<figcaption><code>${FILE[lang]}</code><span data-note data-notes='${escaped(JSON.stringify(w.notes))}'>${w.notes[0]}</span></figcaption>
${fileBlock(linesOf(before), 'before')}
${fileBlock(linesOf(after, before), 'after')}
</figure>
</div>
</div>
</section>
<section class="wrap dg-sec dg-agent" id="agente">
<div class="dg-agent-say">
<h2 class="sec-title">${w.agent}</h2>
<p class="body-line">${w.agentText}</p>
<div class="dg-acts">${copyButton(w.copy, 'cta')}<a class="plain dg-read" href="${at.guide}">${w.read}</a></div>
<p class="fine">${w.agentHow}</p>
</div>
<div class="dg-paper" aria-hidden="true"><div class="dg-prose"><p class="dg-paper-title">${escaped(read.title)}</p>${read.body.replaceAll(/ (id|tabindex)="[^"]*"/g, '')}</div></div>
</section>
<section class="wrap dg-sec dg-with" id="otea">
<h2 class="sec-title">${w.with}</h2>
<div class="dg-with-grid">
<div class="dg-browser">
<h3>${w.browser}</h3>
<p class="fine">${w.browserSays}</p>
${list(w.browserList)}
<a class="plain" href="${at.play}">${w.play}</a>
</div>
<div class="dg-otea">
<h3>${w.otea}</h3>
<p class="fine">${w.oteaSays}</p>
${list(w.oteaList)}
<a class="plain" href="${at.home}">${w.what}</a>
</div>
</div>
</section>
${said()}`;
}

export function guidePage(lang, guide) {
  const w = WORDS[lang];
  const at = PAGES[lang];
  const { title, headings, body } = render(guide);
  return `${parts(w, at, 'agente', `${copyButton(w.copyShort, 'dg-copy')}<a class="dg-try" href="${at.play}">${w.playShort}</a>`)}
<header class="wrap dg-hero dg-guide-head" id="top">
<div><h1>${escaped(title)}</h1><p>${w.agentHow}</p></div>
<div class="dg-acts" id="acts">
${copyButton(w.copy, 'cta')}
<a class="chip" href="${at.play}">${w.play}</a>
</div>
</header>
<div class="wrap dg-guide">
<nav class="dg-toc" aria-label="${w.contents}">${headings.map((h) => `<a class="plain" href="#${h.id}">${escaped(h.text)}</a>`).join('')}</nav>
<article class="dg-prose">${body}</article>
</div>
${said()}`;
}

// Copying the guide, and saying in the parts' bar where the person is.
export function pageScript(lang, guide) {
  const w = WORDS[lang];
  const literal = (v) => JSON.stringify(v).replaceAll('<', '\\u003c');
  return `
(() => {
const GUIDE = ${literal(guide)};
const SAY = ${literal({ copied: w.copied, not: w.notCopied })};
const copy = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const field = document.createElement('textarea');
  field.value = text; field.style.position = 'fixed'; field.style.opacity = '0';
  document.body.append(field); field.select();
  const done = document.execCommand('copy');
  field.remove();
  return done;
};
const said = document.querySelector('[data-said]');
let hush;
for (const b of document.querySelectorAll('[data-copy-guide]'))
  b.addEventListener('click', async () => {
    const done = await copy(GUIDE);
    if (done) b.dataset.copied = '';
    said.textContent = done ? SAY.copied : SAY.not;
    clearTimeout(hush);
    hush = setTimeout(() => {
      said.textContent = '';
      for (const x of document.querySelectorAll('[data-copied]')) delete x.dataset.copied;
    }, 4500);
  });
const nav = document.querySelector('.dg-nav');
const acts = document.getElementById('acts');
if (nav && acts && 'IntersectionObserver' in window) {
  nav.dataset.atTop = '';
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) nav.dataset.atTop = '';
    else delete nav.dataset.atTop;
  }, { rootMargin: '-108px 0px 0px 0px' }).observe(acts);
}
const sections = [...document.querySelectorAll('.dg-sec[id]')];
if (sections.length) {
  const links = [...document.querySelectorAll('[data-part]')];
  const read = () => {
    const line = innerHeight * 0.45;
    let now = '';
    for (const s of sections) if (s.getBoundingClientRect().top <= line) now = s.id;
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) now = sections.at(-1).id;
    for (const a of links) {
      if (a.dataset.part === now) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    }
  };
  addEventListener('scroll', read, { passive: true });
  addEventListener('resize', read);
  read();
}
})();
`;
}
