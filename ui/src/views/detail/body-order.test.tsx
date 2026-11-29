import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { officialType } from '../../derive/fixtures.ts';
import { testApp } from '../../shell/test-app.ts';
import type { ItemView, Layout, TypeView } from '../../types.ts';
import { bodySections } from './Body.tsx';
import { type Facts, factsOf } from './facts.ts';

const EMPTY: Layout = {
  header: [],
  evidence: [],
  body: [],
  side: [],
  row: [],
  phone: [],
  intake: [],
};

// A board's type as Studio compiles it: Rondas first in the main column, then the deliverable.
const type = {
  name: 'change',
  label: 'Change',
  initial: 'sdo',
  states: [],
  fields: [{ name: 'title', module: 'text', required: 'create' }],
  layout: {
    ...EMPTY,
    body: [{ module: 'rounds' }, { id: 'pdiff', module: 'diff', label: 'Diff' }],
  },
} as unknown as TypeView;

const item = {
  id: 'CHA-1',
  collection: 'Changes',
  type: 'change',
  state: 'sdo__review',
  turn: 'human',
  fields: { title: 'Fix the header' },
  evidence: [],
  events: [],
} as unknown as ItemView;

describe('the item page body', () => {
  it('shows the deliverable before the rounds', () => {
    const keys = bodySections({
      item,
      type,
      facts: {} as Facts,
      canWrite: false,
      now: 0,
    }).map(({ key }) => key);

    const deliverable = keys.indexOf('evidence');
    const rounds = keys.findIndex((key) => key.startsWith('r:rounds'));
    expect(deliverable).toBeGreaterThanOrEqual(0);
    expect(rounds).toBeGreaterThan(deliverable);
  });

  // U3 (field study 4): the approved outline came before the draft under review, which sat well
  // below the fold. What the step in review handed in comes first; what was settled earlier follows.
  it('puts what the step under review handed in before what was approved earlier', () => {
    const content = {
      ...type,
      fields: [
        { name: 'Sections', module: 'markdown' },
        { name: 'Draft', module: 'markdown' },
      ],
      layout: { ...EMPTY, body: [{ field: 'Sections' }, { field: 'Draft' }] },
    } as unknown as TypeView;
    const keys = bodySections({
      item: { ...item, fields: { Sections: 'one\ntwo', Draft: 'the whole text' } },
      type: content,
      facts: {} as Facts,
      canWrite: false,
      now: 0,
      board: {
        options: new Set(),
        rounds: null,
        roundsAfter: false,
        sections: [],
        steps: {
          step: 'swrite',
          def: {
            parts: { fdraft: { name: 'Draft' }, foutline: { name: 'Sections' } },
            steps: [
              { id: 'soutline', hand: [{ ref: 'foutline', req: 'always' }] },
              { id: 'swrite', hand: [{ ref: 'fdraft', req: 'always' }] },
            ],
          },
        },
      },
    } as unknown as Parameters<typeof bodySections>[0]).map(({ key }) => key);

    expect(keys.filter((key) => key.startsWith('f:'))).toEqual(['f:Draft', 'f:Sections']);
  });

  // D-f4a538 (real-n4-r1): a board's agent hands in with a note (ANSWER, CHANGED, TESTED, LEFT OUT),
  // and the item's page only read a handoff's reason: the review led with metadata and a diff of
  // 2,678 lines, and the agent's result was nowhere on it.
  describe('a board’s review', () => {
    const agent = { kind: 'agent', name: 'gold-kit' } as const;
    const handedIn = (data: object) =>
      ({
        ...item,
        state: 'sdo__review',
        turn: 'human',
        createdAt: '2026-11-29T14:00:00.000Z',
        createdBy: { kind: 'human', name: 'fede' },
        events: [
          {
            id: 1,
            type: 'transitioned',
            actor: agent,
            at: '2026-11-29T14:40:00.000Z',
            data: { from: 'sdo', to: 'sdo__review', ...data },
          },
        ],
      }) as unknown as ItemView;
    const sections = (view: ItemView, facts: Facts) =>
      bodySections({
        item: view,
        type,
        facts,
        canWrite: true,
        now: Date.parse('2026-11-29T15:00Z'),
        board: {
          options: new Set(),
          rounds: null,
          roundsAfter: false,
          sections: [],
          steps: { step: 'sdo', def: { parts: {}, steps: [{ id: 'sdo', hand: [] }] } },
        },
      } as unknown as Parameters<typeof bodySections>[0]);

    it('leads with what the agent handed in: its note, which a board keeps apart from the reason', () => {
      const note =
        'ANSWER: n is 401.\nCHANGED: keeps the latest duplicate.\nTESTED: refit matches.';
      const view = handedIn({ note });
      const keys = sections(view, factsOf(view, type, 0));

      expect(keys[0]?.key).toBe('say');
      expect(JSON.stringify(keys[0]?.node)).toContain('CHANGED: keeps the latest duplicate.');
    });

    // The diff of a branch (2,678 lines, a whole CSV among them) stood open under the metadata: it is
    // folded below, one tap away, so what the agent says and what changed come first.
    it('folds a big diff behind «Technical details», and shows a small one as it is', () => {
      const diff = (size: number) => ({
        id: 7,
        itemId: item.id,
        role: 'after',
        module: 'pdiff',
        kind: 'diff',
        filename: 'otea-branch.diff',
        contentType: 'text/x-diff',
        size,
        sha256: 'a'.repeat(64),
        caption: null,
        createdAt: '2026-11-29T14:39:00.000Z',
        actor: agent,
        channel: 'cli',
      });
      const drawn = (size: number) => {
        const view = { ...handedIn({}), evidence: [diff(size)] } as unknown as ItemView;
        const evidence = sections(view, factsOf(view, type, 0)).find(
          ({ key }) => key === 'evidence',
        );
        return renderToStaticMarkup(
          <AppTestProvider value={testApp()}>{evidence?.node}</AppTestProvider>,
        );
      };

      const big = drawn(400_000);
      // Folded: the diff's own module is inside the fold, none stands outside it.
      expect(big).toContain('<details class="tech"');
      expect(big.slice(0, big.indexOf('<details class="tech"'))).not.toContain(
        'data-module="diff"',
      );
      const small = drawn(2_000);
      expect(small).not.toContain('<details class="tech"');
      expect(small).toContain('data-module="diff"');
    });

    it('says nothing of a handoff that came with no words', () => {
      const view = handedIn({});
      expect(sections(view, factsOf(view, type, 0)).map(({ key }) => key)).not.toContain('say');
    });
  });

  // The old detail's empty boxes, gone: a long text nobody wrote is no section at all.
  it('draws a field section only for a value that is there', () => {
    const bug = officialType('bug-triage');
    const keys = bodySections({
      item: {
        ...item,
        type: bug.name,
        fields: {
          title: 'Los lobos no cruzan',
          description: 'Se paran en el puente.',
          steps: '',
          expected: 'Que crucen.',
          actual: '',
        },
      },
      type: bug,
      facts: {} as Facts,
      canWrite: false,
      now: 0,
    }).map(({ key }) => key);

    expect(keys.filter((key) => key.startsWith('f:'))).toEqual(['f:description', 'f:expected']);
  });
});
