// Measures a list row's meta line (id · step · queue note) when the line is too narrow for all of
// it: the step word must stay readable, never squeezed to nothing between two dots (D-eb85ec: an
// approved item waiting behind an agent at work read «CHA-2 · · queued: claude-a-changes is
// working»). The row's markup is the one listaBlocks writes (ui/src/views/board/rows.tsx) set in the
// real lanes.css, at the widths the list has beside an open item's panel. Exit code 1 when the step
// shows fewer than STEP_MIN_CHARS of its characters.
//
//   node scripts/toast-check/rowmeta.mjs [--out <dir>]
//
// Needs no server: the page is the stylesheet and the row, set in Chromium.
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const i = args.indexOf('--out');
const out = resolve(i >= 0 ? (args[i + 1] ?? '') : join(tmpdir(), 'otea-rowmeta-check'));
mkdirSync(out, { recursive: true });

const css = ['tokens.css', 'lanes.css']
  .map((name) => {
    try {
      return readFileSync(join(here, '..', '..', 'ui', 'src', 'styles', name), 'utf8');
    } catch {
      return '';
    }
  })
  .join('\n');

// How many characters of the step word must show at the least (more than its first word).
const STEP_MIN_CHARS = 8;
// The width of the line itself: the list's column beside an open panel (about 490 px at 1280) less
// the columns that follow the line (who, age: about 150 px) and the row's padding.
const WIDTHS = [260, 300, 340, 420];
const STEPS = ['Approved · not landed yet', 'Aprobado · falta integrar'];
const NOTE = 'queued: claude-a-changes is working';

const page = (width, step) => `<!doctype html><meta charset="utf-8"><style>${css}
body{margin:0;font:13px system-ui;--gap:12px}
.list{container-type:inline-size;container-name:list;width:${width}px}
.row{display:block;padding:0}</style>
<div class="list"><div class="row"><div class="main-c"><div class="m">
<span class="id">CHA-2</span>
<span class="mpt"><span class="sep">·</span><span class="stp">${step}</span></span>
<span class="mpt" data-unheard="calm"><span class="sep">·</span><span class="calm">${NOTE}</span></span>
</div></div></div></div>`;

const browser = await chromium.launch({ channel: 'chromium' });
let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 700, height: 200 } });
  for (const step of STEPS) {
    for (const width of WIDTHS) {
      const p = await ctx.newPage();
      await p.setContent(page(width, step));
      const got = await p.evaluate(() => {
        const el = document.querySelector('.stp');
        const box = el?.parentElement;
        const whole = el?.scrollWidth ?? 0;
        const shown = box?.getBoundingClientRect().width ?? 0;
        // The characters that show: the step's width the line gives, over its width whole.
        return { whole, shown: Math.round(shown), text: el?.textContent ?? '' };
      });
      const share = got.whole === 0 ? 0 : Math.min(1, got.shown / (got.whole + 7 + 4));
      const chars = Math.floor(got.text.length * share);
      const bad = chars < STEP_MIN_CHARS;
      if (bad) failed = true;
      await p.screenshot({ path: join(out, `rowmeta__${width}__${step.length}.png`) });
      console.log(
        `${width}px «${step}»: step box ${got.shown}px of ${got.whole}px, about ${chars} of ${got.text.length} characters${bad ? '  <- FAILS' : ''}`,
      );
      await p.close();
    }
  }
} finally {
  await browser.close();
}
console.log(`screenshots in ${out}`);
process.exit(failed ? 1 : 0);
