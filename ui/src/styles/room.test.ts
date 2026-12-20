// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ROOM_QUERY } from './phone-media.ts';

// The phone's room (L7): what room.css does to the page, on the cascade itself. happy-dom works the
// cascade out (specificity, `:not()`, attribute selectors), so the sheets are loaded as a browser
// loads them and the page is asked what each state looks like. The `@media` of the phone is opened
// (`phone`) or shut (`desk`) here; that a real phone's page matches it, and what the page measures
// once laid out, is scripts/toast-check/room-check.mjs on a real browser.

const read = (file: string) => readFileSync(join('ui/src/styles', file), 'utf8');
const room = read('room.css');
const hablar = read('hablar.css');

const PHONE = `@media ${ROOM_QUERY} {`;
const phoneSheet = (css: string) => css.replaceAll(PHONE, '@media all {');
const deskSheet = (css: string) => css.replaceAll(PHONE, '@media not all {');

type Look = 'phone' | 'desk';

// The page in a state (attributes of the root), drawn from the sheets of the look.
function page(look: Look, root: Record<string, string>, html: string): ParentNode {
  document.head.innerHTML = '';
  const style = document.createElement('style');
  const sheets = look === 'phone' ? phoneSheet : deskSheet;
  style.textContent = `${hablar}\n${sheets(room)}`;
  document.head.append(style);
  for (const key of Object.keys(document.documentElement.dataset))
    delete document.documentElement.dataset[key];
  for (const [key, value] of Object.entries(root)) document.documentElement.dataset[key] = value;
  document.body.innerHTML = html;
  return document.body;
}

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

const style = (el: Element | null) => getComputedStyle(el as Element);

const CONVERSATION = `<div class="app"><main class="view"><div class="hb"><div class="hb-main">
  <div class="hb-top"><div class="hb-tabs"></div><section class="hb-te"><button class="hb-te-head"></button><ul class="hb-te-list"></ul></section></div>
  <div class="hb-chat"><div class="hb-fold"><div class="hb-more"><p>the rest of a reply</p></div></div></div>
  <fieldset class="hb-composer"><div class="hb-input"><button class="hb-plus"></button></div></fieldset>
</div></div></main></div>`;
const TOPIC = CONVERSATION.replace('class="hb"', 'class="hb" data-topic');

describe('the sheet is the phone’s only, and by the screen', () => {
  it('opens at the query the page reads in script, and no media of it reads the height from above', () => {
    expect(ROOM_QUERY).toBe('(max-width: 720px) and (min-height: 501px) and (pointer: coarse)');
    expect(room).toContain(PHONE);
    // A browser's bar comes and goes as the page is read: a limit on the height flipped the whole
    // layout back and forth on a tall phone every time it did.
    expect(room.match(/@media[^{]*max-height/g)).toBeNull();
  });

  it('draws nothing on the desk: the block is the page’s own flow and the box’s button is not there', () => {
    page('desk', {}, CONVERSATION);
    expect(style(document.querySelector('.hb-top')).display).toBe('contents');
    expect(style(document.querySelector('.hb-plus')).display).toBe('none');
  });

  // The reply's folded tail is `.hb-more` (hablar.css): the box's button took that name once, and a
  // rule that hides the button hid every reply's tail, on the desk and on a phone.
  it('leaves the folded tail of a reply alone, on the desk and on a phone', () => {
    for (const look of ['desk', 'phone'] as const) {
      page(look, {}, CONVERSATION);
      expect(style(document.querySelector('.hb-fold .hb-more')).display, look).not.toBe('none');
    }
  });

  it('keeps every class it hides outside its media to the one thing that carries it', () => {
    const outside = deskSheet(room).replace(/@media not all \{[\s\S]*?\n\}\n/g, '');
    const hidden = [
      ...outside.matchAll(/(^|\n)((?:\.[\w-]+)(?:,\s*\.[\w-]+)*)\s*\{[^}]*display:\s*none/g),
    ].flatMap((m) => (m[2] ?? '').split(/,\s*/).map((s) => s.slice(1)));
    expect(hidden.length).toBeGreaterThan(0);
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
      );
    const all = files('ui/src').filter(
      (f) => /\.(tsx|css)$/.test(f) && !/\.test\./.test(f) && !f.endsWith('room.css'),
    );
    for (const name of hidden) {
      const uses = all.filter((f) =>
        new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`).test(readFileSync(f, 'utf8')),
      );
      // each is one component's own (a class a sheet of its own style, or another component's, is a collision)
      expect(uses.length, `.${name} is also used in ${uses.join(', ')}`).toBe(1);
      expect(uses[0]?.endsWith('.tsx'), `.${name} is styled elsewhere: ${uses}`).toBe(true);
    }
  });
});

describe('reading folds the top away, and the keyboard wins over it', () => {
  it('moves the block out and hides it from the keys and a reader, and lets go as it ends', () => {
    page('phone', {}, CONVERSATION);
    expect(style(document.querySelector('.hb-top')).position).toBe('absolute');
    expect(style(document.querySelector('.hb-top')).transform).not.toContain('translateY');
    page('phone', { reading: 'down' }, CONVERSATION);
    const top = style(document.querySelector('.hb-top'));
    expect(top.transform).toBe('translateY(-100%)');
    expect(top.visibility).toBe('hidden');
  });

  it('keeps an open topic’s way back in sight: only the bar’s room above it leaves', () => {
    page('phone', { reading: 'down' }, TOPIC);
    const top = style(document.querySelector('.hb-top'));
    // (the bar's own height and the 4 px of air under it, not the whole block)
    expect(top.transform).toMatch(
      /^translateY\(calc\(-1 \* \((var\(--bar-h\)|\d+px) \+ 4px\)\)\)$/,
    );
    expect(top.visibility).toBe('visible');
  });

  it('puts the line back in the flow, unmoved, once the keyboard is up, folded or not and in a topic too', () => {
    for (const html of [CONVERSATION, TOPIC]) {
      page('phone', { reading: 'down', talkKeys: '' }, html);
      const top = style(document.querySelector('.hb-top'));
      expect(top.position).not.toBe('absolute');
      expect(top.transform).toBe('none');
      expect(top.visibility).toBe('visible');
    }
  });

  // (under less motion the block fades where it stands: `:not(a, b)` is not worked out by happy-dom,
  // so that one is room-check.mjs's, on a real browser)
});

describe('the strip’s rows', () => {
  it('open over the thread under the pill, and under the line with the keyboard up (never above the screen)', () => {
    page('phone', {}, CONVERSATION);
    const rows = style(document.querySelector('.hb-te-list'));
    expect(rows.position).toBe('absolute');
    expect(rows.top).toBe('100%');
    page('phone', { talkKeys: '' }, CONVERSATION);
    const keys = style(document.querySelector('.hb-te-list'));
    expect(keys.top).toBe('100%');
    expect(keys.bottom).not.toBe('100%');
    // and the line they hang from is the one that holds them
    expect(style(document.querySelector('.hb-top')).position).toBe('relative');
  });
});
