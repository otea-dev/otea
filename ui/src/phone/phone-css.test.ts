import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The phone's sheet (phone.css): the heading on the page's gutter, rows that never clip, and the
// bottom bar (Te toca · Nuevo · Panel) in place of the topbar's panel button.

const sheet = (name: string) =>
  readFileSync(new URL(`../styles/${name}`, import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
const phoneCss = sheet('phone.css');
// Everything from the first phone media query on.
const phone = phoneCss.slice(phoneCss.indexOf('@media (max-width: 720px)'));

// Every declaration block whose selector list holds `selector` exactly, joined.
function rules(css: string, selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const sels = (m[1] ?? '').split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (sels.includes(selector)) out.push(m[2] ?? '');
  }
  return out.join(';');
}

describe('the phone heading', () => {
  it('sits on the content’s left gutter, not indented by the lanes', () => {
    for (const sel of ['.head', '.bhead', '.tools', '.ftoks']) {
      expect(rules(phone, sel), sel).toMatch(/padding-left:\s*0/);
      expect(rules(phone, sel), sel).not.toMatch(/padding-left:\s*60px/);
    }
  });
});

describe('a row on the phone', () => {
  it('lets the meta line run under the age and wrap instead of clipping', () => {
    expect(rules(phone, '.row .main-c')).toMatch(/display:\s*contents/);
    expect(rules(phone, '.row .m')).toMatch(/grid-column:\s*1 \/ -1/);
    expect(rules(phone, '.row .m')).toMatch(/flex-wrap:\s*wrap/);
    expect(rules(phone, '.row .m')).toMatch(/overflow:\s*visible/);
    expect(rules(phone, '.row .age')).toMatch(/grid-column:\s*2/);
  });

  it('wraps a child’s title on the item page, its id and step on a line under it', () => {
    expect(rules(phone, '.krow')).toMatch(/grid-template-columns:\s*22px minmax\(0, 1fr\) auto/);
    expect(rules(phone, '.krow')).toMatch(/height:\s*auto/);
    expect(rules(phone, '.krow .kt')).toMatch(/white-space:\s*normal/);
    expect(rules(phone, '.krow .id')).toMatch(/grid-row:\s*2/);
    expect(rules(phone, '.krow .ks')).toMatch(/grid-row:\s*2/);
  });

  it('wraps a long board name in the nav sheet', () => {
    expect(rules(phoneCss, '.nsheet .nav .lb')).toMatch(/white-space:\s*normal/);
    expect(rules(phoneCss, '.nsheet .nav > .nrow')).toMatch(/min-height:\s*44px/);
  });
});

// The bottom bar's size and the docked buttons' wrapping are measured in a real browser (the
// layout is not computed in a test DOM); a regex over their rules would only restate them.
describe('the bottom buttons', () => {
  it('gives the step chips on a board a thumb’s height', () => {
    expect(rules(phone, '.stepchips button')).toMatch(/min-height:\s*44px/);
  });

  it('keeps the last row clear of them on every page', () => {
    expect(rules(phone, '.view > *')).toMatch(
      /padding-bottom:\s*calc\(var\(--tabbar-h\) \+ 16px\)/,
    );
    // The tab bar's height is one number: the pages share it.
    expect(rules(phone, '.tabbar')).toMatch(/min-height:\s*var\(--tabbar-h\)/);
  });

  // Field study 5 (D2): the install card lay over the rows of Te toca and the foot of Hablar, and no
  // rule could keep it off every page (P7-F1 hid it behind a list of what it must not cover). It is
  // a note in the page's flow, in Te toca's header, and a phone on its side has no room for it.
  it('never lies over a page: the install note is in the flow and gone on a short screen', () => {
    expect(rules(phone, '.install-banner')).not.toMatch(/position:\s*(fixed|absolute|sticky)/);
    expect(rules(phone, '.install-banner')).toMatch(/display:\s*none/);
    expect(phoneCss).not.toMatch(/body:has\([^)]*\) \.install-banner/);
  });
});

describe('a finger’s size: every control on the phone is at least 44 px (#34)', () => {
  it('draws the buttons the 390 sweep found short at 44 px, as the mobile mock does', () => {
    for (const sel of [
      '.btn',
      '.ghost-btn',
      '.tri .thd .back',
      '.sec .sact',
      '.addbtn',
      '.plink',
      '.chipb',
      '.mi',
      '.rd-earlier summary',
      '.ffield input[type="text"]',
      '.ffield select',
      // «Rellenar» beside a handoff part was 60×24 (UI-24)
      '.hn .lnk',
    ])
      expect(rules(phone, sel), sel).toMatch(/min-height:\s*44px/);
    for (const sel of ['.rel-remove', '.prow .x']) {
      expect(rules(phone, sel), sel).toMatch(/width:\s*44px/);
      expect(rules(phone, sel), sel).toMatch(/height:\s*44px/);
    }
  });

  it('gives Preferences’ segments and their knob 44 px', () => {
    expect(rules(sheet('prefs.css'), '.pgroup .seg2 > button')).toMatch(/height:\s*44px/);
    expect(rules(sheet('prefs.css'), '.pgroup .seg2 .knob')).toMatch(/height:\s*44px/);
  });

  it('reaches 44 px around a link inside a line of text, without moving the line', () => {
    const finger = phoneCss.slice(phoneCss.indexOf('(pointer: coarse)'));
    const list = finger.slice(0, finger.indexOf('::after'));
    for (const sel of ['.d-head .lnk', 'a.id', '.rchip .x']) expect(list, sel).toContain(sel);
  });
});

describe('the phone reader', () => {
  it('sits on the keyboard, so the note box and Dejar nota stay above the keys (DR2-10)', () => {
    const read = rules(phoneCss, '.nsheet.p-read');
    expect(read).toMatch(/bottom:\s*var\(--kb, 0px\)/);
    expect(read).toMatch(/height:\s*calc\(94dvh - var\(--kb, 0px\)\)/);
  });

  it('keeps the note and the moves in one sticky foot, the note never under them', () => {
    expect(rules(phoneCss, '.p-read .ev-reader-foot')).toMatch(/position:\s*sticky/);
    expect(rules(phoneCss, '.p-read .ev-reader-note')).not.toMatch(/position:\s*sticky/);
    expect(rules(phoneCss, '.p-read .ev-reader-decide')).not.toMatch(/position:\s*sticky/);
  });
});

describe('the paired page', () => {
  it('sets the home-screen hint as a padded card with its steps inside it (DR2-17)', () => {
    const pairing = sheet('pairing.css');
    expect(rules(pairing, '.pair-hint')).toMatch(/padding:/);
    expect(rules(pairing, '.pair-hint-steps')).toMatch(/padding:\s*0 0 0 \d+px/);
    expect(rules(pairing, '.pair-hint-steps li')).toMatch(/font:/);
  });

  it('breaks a long fallback link inside the pair dialog (DR2-16)', () => {
    expect(rules(sheet('pairing.css'), '.lan-fall')).toMatch(/overflow-wrap:\s*anywhere/);
  });
});

// The toast has one place on the phone, under the top bar and never at the foot, where the dock,
// the composer and the tab bar are (P7-R2-1, rc16 D-e448ca). What a page keeps under the bar is
// the page's to mark (`data-toast-clear`, measured by ToastHost), not a rule per page here.
describe('the phone’s one place for a toast', () => {
  it('is under the top bar, from the top, in one rule', () => {
    const r = rules(phone, '.toast');
    expect(r).toMatch(/top:\s*calc\(56px \+ 8px \+ env\(safe-area-inset-top, 0px\)\)/);
    expect(r).not.toMatch(/bottom:/);
  });

  it('has no rule of its own for a page (no body:has on the toast)', () => {
    expect(phone).not.toMatch(/body:has\([^)]*\)\s+\.toast/);
  });
});

// P5-R3-7: in the reader, the note box and the moves took 45% of a 412 x 784 phone, so a picture
// compared showed as a strip. Untouched, the note box folds to one line; touched, it opens.
describe('the phone reader’s note box, untouched', () => {
  const idle = '.p-read .ev-reader-note[data-idle]:not(:focus-within)';

  it('is one line: what it is on, and its button, wait for a tap', () => {
    expect(rules(phoneCss, `${idle} .ev-reader-on`)).toMatch(/display:\s*none/);
    expect(rules(phoneCss, `${idle} .btn`)).toMatch(/display:\s*none/);
    expect(rules(phoneCss, `${idle} textarea`)).toMatch(/height:\s*44px/);
    expect(rules(phoneCss, `${idle}`)).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/);
  });

  it('leaves the pictures compared the room of what a comment does, and the sheet its height', () => {
    expect(rules(phoneCss, '.p-read .ev-reader:has(.ev-compare) .ev-reader-notice')).toMatch(
      /display:\s*none/,
    );
    // The reader is a note sheet too (p-sb), whose own max-height comes later in the file.
    expect(rules(phoneCss, '.nsheet.p-sb.p-read')).toMatch(
      /max-height:\s*calc\(94dvh - var\(--kb, 0px\)\)/,
    );
  });
});

// The bar was laid out for four (Hablar, Te toca, Nuevo, Panel); it holds three now, the assistant
// in the middle. A fourth column left the mark off centre: every rule on .tabbar in the phone's
// sheets must give three columns, the middle one the mark's.
describe('the bottom bar', () => {
  const orbPhone = sheet('orb.css');
  const columns = (css: string) =>
    [...rules(css, '.tabbar').matchAll(/grid-template-columns:\s*([^;]+)/g)].map((m) =>
      (m[1] ?? '').trim(),
    );
  it('has three columns, as many as its tabs, so the assistant sits in the middle', () => {
    const portrait = [
      ...columns(phone.slice(0, phone.indexOf('@media (max-height: 500px)'))),
      ...columns(orbPhone),
    ];
    expect(portrait.length).toBeGreaterThan(0);
    for (const c of portrait) expect(c).not.toMatch(/repeat\(4/);
    expect(portrait.at(-1)).toMatch(/^minmax\(0, 1fr\) \S+ minmax\(0, 1fr\)$/);
  });
});

// The mark (44 px) is wider than its disc (40 px): left to the disc's grid, the track grew to the mark
// and it sat 2 px right and 2 px down (owner, 2026-11-29, on the logo's moment). It is centred on the
// disc by position, whatever the sizes.
describe('the assistant’s disc', () => {
  it('centres the mark on the disc by position, not by the grid it overflows', () => {
    const disc = rules(sheet('orb.css'), '.tabbar .orb-btn .orb-disc .orb');
    expect(disc).toMatch(/position:\s*absolute/);
    expect(disc).toMatch(/left:\s*50%/);
    expect(disc).toMatch(/top:\s*50%/);
    // the half is the `translate` property, never `transform: translate(...)`: the lower bars shrink the
    // mark with `scale`, which applies before `transform` and shrank that half with it (down and right)
    expect(disc).toMatch(/(^|[\s;])translate:\s*-50%\s+-50%/);
    expect(disc).not.toMatch(/transform:\s*translate/);
  });
});

// The disc follows the theme like every surface (owner, 2026-11-29: a night disc in the light theme
// was the only dark ground there). Its ground is the theme's sheet, with the assistant's tint, never a
// fixed colour.
describe('the assistant’s disc ground', () => {
  it('is drawn from the theme’s tokens, not a fixed dark colour', () => {
    const disc = rules(sheet('orb.css'), '.tabbar .orb-btn .orb-disc');
    expect(disc).toMatch(/background:[^;]*var\(--sheet\)/);
    expect(disc).not.toMatch(/background:[^;]*oklch\(0\.(1|2|3)/);
  });
});

// Hablar's mark sat on the centre of the title's box, which holds the descenders, so it looked low
// against the letters (owner, 2026-11-29): 8 px on the desk (56 px), 5 px on the phone (34 px), both
// ~0.145 of the size. The title's size is set once, on .hb-title, and the mark is lifted in proportion.
describe('Hablar’s title and its mark', () => {
  const orbCss = sheet('orb.css');
  it('lifts the mark by a share of the title’s own size, set once', () => {
    expect(rules(orbCss, '.hb-title')).toMatch(/--title-size:\s*56px/);
    expect(rules(orbCss, '.hb-title .display')).toMatch(/font-size:\s*var\(--title-size\)/);
    expect(rules(orbCss, '.hb-title .orb')).toMatch(
      /translate:\s*0 calc\(var\(--title-size\) \* -0\.145\)/,
    );
    expect(rules(phone + orbCss, '.hb-top > .head .hb-title')).toMatch(/--title-size:\s*34px/);
  });
});
