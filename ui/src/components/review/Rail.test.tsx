// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { changeOf, pairRounds } from '../../../../src/core/pairing.ts';
import type { HandInView } from '../../api.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { mount, press } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { distinctFiles } from '../../views/detail/phone-review.ts';
import { reviewOf } from './model.ts';
import { Rail } from './Rail.tsx';

let next = 1;
const shot = (filename: string): Evidence =>
  ({
    id: next++,
    itemId: 'CAM-2',
    role: 'single',
    module: null,
    kind: 'image',
    filename,
    contentType: 'image/png',
    size: 10,
    sha256: `sha-${next}`,
    caption: null,
    createdAt: '2026-12-02T10:00:00Z',
    actor: { kind: 'agent', name: 'kit' },
  }) as unknown as Evidence;

const round1 = [shot('home-1280.png'), shot('home-390.png'), shot('cuadrada.png'), shot('b.png')];
const round2 = [shot('home-1280.png'), shot('home-390.png'), shot('cuadrada.png'), shot('new.png')];
const files = [...round2, ...round1];

const hand = {
  item: 'CAM-2',
  round: 2,
  earlier: 1,
  rounds: [1, 2],
  items: pairRounds(round1, round2).flatMap((pair) =>
    pair.after
      ? [
          {
            evidence: pair.after.id,
            sha256: pair.after.sha256,
            change: changeOf(pair),
            changed: true,
            ...(pair.before
              ? { counterpart: { evidence: pair.before.id, sha256: pair.before.sha256 } }
              : {}),
          },
        ]
      : [],
  ),
} as unknown as HandInView;

beforeAll(() => setLanguage('en'));
afterAll(() => setLanguage('en'));

describe('the reader’s list of files', () => {
  it('counts the files of the round and the rest as the item’s page does', () => {
    const html = renderToStaticMarkup(
      <Rail
        review={reviewOf(hand, files)}
        current={undefined}
        status={() => ({ verdict: null, unseen: [], unopened: [] }) as never}
        sizes={{}}
        noted={new Map()}
        onGo={() => undefined}
      />,
    );
    const here = new Set(round2.map((f) => f.sha256));
    const rest = distinctFiles(files.filter((f) => !here.has(f.sha256)));
    expect(rest).toBe(4);
    expect(html).toContain(`4 files this round · 8 in all`);
    expect(html).toContain(`Earlier rounds and other files · ${rest} not in this round`);
  });

  // The same bytes are one row, wherever they were handed in: a copy of one of the round's files is
  // that file's own card (which opens for it), so the fold's number is its rows and nothing is lost.
  it('counts the rows it holds, and every file has a card that opens it', async () => {
    const copy = { ...shot('copy.png'), sha256: (round2[3] as Evidence).sha256 };
    const again = { ...shot('again.png'), sha256: (round1[3] as Evidence).sha256 };
    for (const [all, inFold] of [
      [[...files, copy, again], 4],
      [[...round2, copy], 0],
    ] as const) {
      const alone = inFold
        ? hand
        : ({ ...hand, items: hand.items.map(({ counterpart: _, ...i }) => i) } as HandInView);
      const review = reviewOf(alone, all);
      const page = mount(
        <Rail
          review={review}
          current={undefined}
          status={() => ({ verdict: null, unseen: [], unopened: [] }) as never}
          sizes={{}}
          noted={new Map()}
          onGo={() => undefined}
        />,
      );
      const fold = [...page.root.querySelectorAll<HTMLButtonElement>('.rv-foldbtn')].find((b) =>
        b.textContent?.startsWith('Earlier rounds'),
      );
      expect(fold !== undefined).toBe(inFold > 0);
      if (fold) {
        await press(fold);
        expect(fold.nextElementSibling?.querySelectorAll('.rv-row').length).toBe(inFold);
        expect(fold.textContent).toContain(String(inFold));
      }
      const cards = [...review.changed, ...review.folded, ...review.others];
      const opened = new Set(
        cards.flatMap((i) => [
          ...i.files.map((f) => f.id),
          i.after.id,
          ...(i.before ? [i.before.id] : []),
          ...(i.pairs ?? []).flatMap((p) => (p.before ? [p.before.id] : [])),
          ...(i.also ?? []),
        ]),
      );
      expect(all.filter((f) => !opened.has(f.id)).map((f) => f.filename)).toEqual([]);
      page.unmount();
    }
  });
});
