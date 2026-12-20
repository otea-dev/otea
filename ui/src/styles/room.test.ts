import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROOM_QUERY, ROOM_TIGHT } from './phone-media.ts';

// The phone's room (L7): what room.css promises, kept in the sheet itself (the page's own numbers are
// measured on the real page by scripts/toast-check/room-check.mjs).

const css = readFileSync(new URL('./room.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);
const hablar = readFileSync(new URL('./hablar.css', import.meta.url), 'utf8');

// Every rule `selector { body }` of the sheet whose selector satisfies `which`.
function rules(which: (selector: string) => boolean): { selector: string; body: string }[] {
  return [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)]
    .map((m) => ({ selector: (m[1] ?? '').trim(), body: m[2] ?? '' }))
    .filter(({ selector }) => which(selector));
}

describe('the media of the sheet are the page’s one definition of a short phone page', () => {
  it('opens at the query the page reads in script, and lowers the bars at the tight limit', () => {
    expect(ROOM_QUERY).toBe('(max-width: 720px) and (min-height: 501px) and (max-height: 960px)');
    expect(css).toContain(`@media ${ROOM_QUERY}`);
    expect(css).toContain(
      `@media (max-width: 720px) and (min-height: 501px) and (max-height: ${ROOM_TIGHT}px)`,
    );
  });

  it('draws nothing for a tall page or the desk: the block and the button are neutral there', () => {
    // outside every media block
    const outside = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    expect(outside).toMatch(/\.hb-more\s*\{\s*display:\s*none/);
    expect(outside).toMatch(/\.hb-top\s*\{\s*display:\s*contents/);
  });
});

describe('reading folds the top without taking room from the thread', () => {
  const folding = rules((s) => s.includes('[data-reading]') && !s.includes('data-motion'));

  it('moves the block and the bar by transform and hides them, nothing else', () => {
    expect(folding.length).toBeGreaterThan(0);
    for (const { selector, body } of folding) {
      if (/\.hb-chat/.test(selector)) {
        // the thread: only where its fade starts
        expect(body.replace(/\s/g, ''), selector).toMatch(/^--hb-mask-top:[^;]+;?$/);
        continue;
      }
      for (const property of body.split(';').map((d) => d.split(':')[0]?.trim())) {
        if (!property) continue;
        expect(['transform', 'visibility', 'transition'], `${selector}: ${property}`).toContain(
          property,
        );
      }
    }
  });

  it('keeps the thread’s room under the block at a constant, folded or not', () => {
    const chat = rules(
      (s) => /\.hb-chat$/.test(s) && !s.includes('data-reading') && !s.includes('talk-keys'),
    );
    expect(chat.map((r) => r.body).join('')).toMatch(/padding-top:\s*var\(--hb-top-h/);
  });

  it('keeps a topic’s way back in sight: only the bar’s room above it leaves', () => {
    const topic = rules(
      (s) => s.includes('[data-reading]') && s.includes('[data-topic]') && /hb-top$/.test(s),
    );
    expect(topic.map((r) => r.body).join('')).toMatch(/translateY\(calc\(-1 \* var\(--bar-h\)\)\)/);
    expect(topic.map((r) => r.body).join('')).toMatch(/visibility:\s*visible/);
  });

  it('fades in place under less motion, in both of the app’s channels (nothing travels, nothing blinks)', () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\]\[data-reading\]/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root:not\(\[data-motion="full"\]\)\[data-reading\]/,
    );
    const calm = rules(
      (s) => s.includes('data-motion') && s.includes('[data-reading]') && /hb-top|topbar/.test(s),
    );
    expect(calm.length).toBeGreaterThanOrEqual(3);
    for (const { body } of calm) {
      if (/opacity/.test(body)) expect(body).toMatch(/transform:\s*none/);
    }
  });

  it('hides what it folds from the keys and a reader, after the motion', () => {
    const block = rules(
      (s) =>
        s.includes('[data-reading]') &&
        /\.hb-top$/.test(s) &&
        !s.includes('data-topic') &&
        !s.includes('data-motion'),
    );
    expect(block.map((r) => r.body).join('')).toMatch(/visibility:\s*hidden/);
  });
});

describe('the strip, the state and the box keep what they say', () => {
  it('opens the strip’s rows over the thread: they push nothing down', () => {
    const list = rules((s) => /\.hb-te-list$/.test(s) && !s.includes('talk-keys'));
    expect(list.map((r) => r.body).join('')).toMatch(/position:\s*absolute/);
  });

  it('keeps the count and the state in the keyboard’s one line, and the way to the rows', () => {
    const keys = rules((s) => s.includes('data-talk-keys'));
    const hidden = keys
      .filter(({ body }) => /display:\s*none/.test(body))
      .map(({ selector }) => selector)
      .join(' ');
    expect(hidden).not.toMatch(/hb-te-n|hb-status|hb-te-head/);
    // the bottom bar goes with the keyboard (hablar.css), and the top bar
    expect(hablar).toMatch(/:root\[data-talk-keys\] \.tabbar/);
    expect(hidden).toMatch(/topbar/);
  });

  it('puts the suggestions behind a button that is 44 px, and brings them back whole when it is open', () => {
    const more = rules((s) => s === '.hb-more');
    const phone = more.map((r) => r.body).join('');
    expect(phone).toMatch(/width:\s*44px/);
    expect(phone).toMatch(/height:\s*44px/);
    // closed they are out of the way; open (`data-more`) the rule that hides them no longer applies
    expect(css).toMatch(/\.hb-composer:not\(\[data-more\]\) \.hb-suggs/);
    expect(css).toMatch(/\.hb-composer:not\(\[data-more\]\) \.tm-resume/);
    // what the box carries (the topic, the quote) is never behind the button
    expect(css).toMatch(/\.tm-chips:not\(:has\(\.tm-chip\)\)/);
  });

  it('gives the strip’s words back to a reader when the pill is only its mark', () => {
    const calm = css.slice(css.indexOf('@container hbtop'));
    expect(calm).toMatch(/\.hb-te-title\s*\{[^}]*clip-path:\s*inset\(50%\)/);
    expect(calm).not.toMatch(/\.hb-te-n\s*\{[^}]*display:\s*none/);
  });
});
