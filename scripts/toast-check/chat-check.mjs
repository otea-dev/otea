// The chat's small faults, measured on the real page over the harness's fixture (scenes.ts
// `chatCase`), desk at 1280x800 and phone at 390x844:
//   notes    one note over the conversation, and the thread keeps its room
//   pill     the agents pill says its words whole
//   cards    a phone's item cards say their titles whole, in two lines at most
//   list     a question with a list reads line by line in Te toca
//   status   the assistant's state is whole on a phone beside a button of its line
//
//   pending  a message's menu stays on its first line while the message waits
//   fewer    after «N más» opens the cards, the button that closes them is in sight
//
//   node scripts/toast-check/chat-check.mjs [--shots <dir> <tag>] [--only a,b] [--themes light,dark]
//
// Starts its own Vite dev server on a free port and stops it by its process id.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, count = 1) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args.slice(i + 1, i + 1 + count);
};
const [shots, tag = 'now'] = opt('shots', 2) ?? [];
const only = opt('only')?.[0]?.split(',');
const themes = opt('themes')?.[0]?.split(',') ?? (shots ? ['light', 'dark'] : ['light']);
if (shots) mkdirSync(resolve(shots), { recursive: true });

const DESK = { name: 'desk', width: 1280, height: 800, phone: false };
const PHONE = { name: 'phone', width: 390, height: 844, phone: true };

// Each case: the scene, what to do before it is judged, and what must hold.
const CASES = [
  {
    name: 'notes',
    scene: 'hablar',
    flag: 'notes',
    sizes: [DESK],
    wait: '.hb-top > .phonenote',
    measure: () => {
      const height = (sel) => document.querySelector(sel)?.getBoundingClientRect().height ?? 0;
      return {
        notes: [...document.querySelectorAll('.hb-top > .phonenote')].filter(
          (each) => each.getBoundingClientRect().height > 0,
        ).length,
        noteHeight: Math.round(height('.hb-top > .phonenote')),
        strip: Math.round(height('.hb-te')),
        thread: Math.round(height('.hb-chat')),
        // the conversation: from the thread's top to the foot of the page, its box included
        conversation: Math.round(
          document.querySelector('.hb-main').getBoundingClientRect().bottom -
            document.querySelector('.hb-chat').getBoundingClientRect().top,
        ),
        main: Math.round(height('.hb-main')),
      };
    },
    holds: (m) => [
      [m.notes === 1, `one note in sight (${m.notes})`],
      [m.noteHeight <= 200, `the note is short (${m.noteHeight} px)`],
      [
        m.conversation >= m.main * 0.5,
        `the conversation keeps most of the height (${m.conversation} of ${m.main} px, thread ${m.thread})`,
      ],
    ],
  },
  {
    // the next note comes once the first is answered
    name: 'notes-next',
    scene: 'hablar',
    flag: 'notes',
    sizes: [DESK],
    wait: '.paperwork-card button',
    act: async (page) => {
      await page.click('.paperwork-card .pn-acts button');
      await page.waitForSelector('.phonenote[data-stage]', { timeout: 5000 });
    },
    measure: () => ({
      notes: document.querySelectorAll('.hb-top > .phonenote').length,
      noteHeight: Math.round(
        document.querySelector('.hb-top > .phonenote')?.getBoundingClientRect().height ?? 0,
      ),
      conversation: Math.round(
        document.querySelector('.hb-main').getBoundingClientRect().bottom -
          document.querySelector('.hb-chat').getBoundingClientRect().top,
      ),
      main: Math.round(document.querySelector('.hb-main').getBoundingClientRect().height),
    }),
    holds: (m) => [
      [m.notes === 1, `one note in sight (${m.notes})`],
      [m.noteHeight <= 140, `the note is short (${m.noteHeight} px)`],
      [
        m.conversation >= m.main * 0.5,
        `the conversation keeps most of the height (${m.conversation} of ${m.main} px)`,
      ],
    ],
  },
  {
    name: 'pill',
    scene: 'hablar',
    flag: 'pill',
    sizes: [DESK],
    wait: '.apill small',
    measure: () => ({
      words: document.querySelector('.apill').textContent,
      cut: [
        ...document.querySelectorAll(
          '.apill > span:not(.amw):not(.visually-hidden):not(.ap-who), .apill > small',
        ),
      ]
        .filter((each) => each.scrollWidth > each.clientWidth + 0.5)
        .map((each) => each.textContent),
    }),
    holds: (m) => [[m.cut.length === 0, `no words cut (${m.cut.join(', ') || 'none'})`]],
  },
  {
    name: 'cards',
    scene: 'hablar-sides',
    flag: 'many',
    sizes: [PHONE],
    wait: '.hb-chip',
    act: async (page) => {
      await page.evaluate(() =>
        document.querySelector('.hb-chip').scrollIntoView({ block: 'center' }),
      );
    },
    measure: () => {
      const titles = [...document.querySelectorAll('.hb-branch:not([data-joined]) .hb-ttl')]
        .slice(0, 2)
        .map((each) => ({
          text: each.textContent,
          cut:
            each.scrollWidth > each.clientWidth + 0.5 ||
            each.scrollHeight > each.clientHeight + 0.5,
          lines: Math.round(
            each.getBoundingClientRect().height /
              Number.parseFloat(getComputedStyle(each).lineHeight),
          ),
        }));
      return {
        titles,
        card: Math.round(document.querySelector('.hb-chip').getBoundingClientRect().height),
      };
    },
    holds: (m) => [
      [m.titles.every((t) => !t.cut), `titles whole (${m.titles.filter((t) => t.cut).length} cut)`],
      [m.card <= 90, `the card stays compact (${m.card} px)`],
    ],
  },
  {
    name: 'list',
    scene: 'toca',
    flag: 'list',
    sizes: [DESK, PHONE],
    wait: '.mpt[data-asks]',
    measure: () => {
      const said = [...document.querySelectorAll('.mpt[data-asks] > span:last-child')].find(
        (each) => each.textContent.includes('dejarlos'),
      );
      const range = document.createRange();
      const node = said.firstChild;
      // Where each item of the list starts: each on a line of its own.
      const tops = [...said.textContent.matchAll(/^- /gm)].map((match) => {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + 1);
        return Math.round(range.getBoundingClientRect().top);
      });
      // no line starts left of the item's title, where the lane and the row's edge would cover it
      const title = said.closest('.main-c').querySelector('.tt') ?? said;
      range.selectNodeContents(said);
      const lefts = [...range.getClientRects()].map((r) => r.left);
      return {
        items: tops.length,
        lines: new Set(tops).size,
        over: Math.round(title.getBoundingClientRect().left - Math.min(...lefts)),
      };
    },
    holds: (m) => [
      [m.items === 3 && m.lines === 3, `each item on its line (${m.lines} of 3)`],
      [m.over <= 0, `no line starts left of the title (${m.over} px)`],
    ],
  },
  {
    name: 'status',
    scene: 'hablar-sides',
    sizes: [PHONE],
    wait: '.hb-status button',
    measure: () => {
      const said = document.querySelector('.hb-status > span');
      return { cut: said.scrollHeight - said.clientHeight, lines: said.getClientRects().length };
    },
    holds: (m) => [[m.cut <= 1, `the assistant's state whole beside its button (${m.cut} px cut)`]],
  },
  {
    name: 'pending',
    scene: 'hablar-sides',
    sizes: [PHONE, DESK],
    wait: '.hb-pend',
    act: async (page) => {
      await page.evaluate(() => {
        const box = document.querySelector('.hb-chat');
        box.scrollTop = box.scrollHeight;
      });
    },
    measure: () => {
      const who = [...document.querySelectorAll('.hb-who')].find((each) =>
        each.querySelector('.hb-pend'),
      );
      const top = who.querySelector('.mk').getBoundingClientRect().top;
      const dots = who.querySelector('.tm-dots').getBoundingClientRect();
      const mark = who.querySelector('.mk').getBoundingClientRect();
      return {
        off: Math.round(dots.top + dots.height / 2 - (top + mark.height / 2)),
        words: who.textContent,
      };
    },
    holds: (m) => [[Math.abs(m.off) <= 6, `the menu on the first line (${m.off} px off)`]],
  },
  {
    name: 'fewer',
    scene: 'hablar-sides',
    flag: 'many',
    sizes: [DESK, PHONE],
    wait: '.hb-branch-more',
    act: async (page) => {
      // «N más» read low in the thread, as at the foot of a conversation
      await page.evaluate(() => {
        const box = document.querySelector('.hb-chat');
        const button = document.querySelector('.hb-branch-more');
        box.scrollTop +=
          button.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + 12;
      });
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        window.__at = document.querySelector('.hb-chat').scrollTop;
      });
      await page.click('.hb-branch-more');
      await page.waitForTimeout(1400);
    },
    measure: () => {
      const box = document.querySelector('.hb-chat').getBoundingClientRect();
      const button = document.querySelector('.hb-branch-more').getBoundingClientRect();
      const first = document.querySelector('.hb-branch-rest li').getBoundingClientRect();
      return {
        below: Math.round(button.bottom - box.bottom),
        moved: Math.round(document.querySelector('.hb-chat').scrollTop - window.__at),
        firstOpened: Math.round(first.top - box.top),
      };
    },
    holds: (m) => [
      [m.below <= 0, `«ver menos» in sight (${m.below} px past the foot)`],
      [m.firstOpened >= 0, `the first card opened stays in sight (${m.firstOpened} px)`],
    ],
  },
];

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
let failed = 0;
let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const each of CASES) {
    if (only && !only.includes(each.name)) continue;
    for (const size of each.sizes) {
      for (const theme of themes) {
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          deviceScaleFactor: size.phone ? 2 : 1,
          colorScheme: theme,
          reducedMotion: 'reduce',
          isMobile: size.phone,
          hasTouch: size.phone,
          locale: 'es',
        });
        await context.addInitScript(() => localStorage.setItem('otea.languageNote', 'seen'));
        const page = await context.newPage();
        const label = `${each.name} ${size.name} ${theme}`;
        try {
          await page.goto(
            `${url}?scene=${each.scene}&case=${each.flag ?? ''}&off=1${size.phone ? '&phone=1' : ''}`,
          );
          await page.waitForSelector(each.wait, { timeout: 20000 });
          await page.waitForTimeout(1800);
          await each.act?.(page);
          await page.waitForTimeout(500);
          if (shots)
            await page.screenshot({
              path: join(resolve(shots), `${tag}-${each.name}-${size.name}-${theme}.png`),
            });
          const measured = await page.evaluate(each.measure);
          for (const [ok, what] of each.holds(measured)) {
            if (!ok) failed++;
            console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${what}`);
          }
        } catch (error) {
          failed++;
          console.log(`FAIL ${label}: ${String(error).split('\n')[0]}`);
        }
        await context.close();
      }
    }
  }
} finally {
  await browser?.close();
  child.kill();
}
console.log(failed ? `${failed} failed` : 'all ok');
process.exitCode = failed ? 1 : 0;
