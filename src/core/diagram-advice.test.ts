import { describe, expect, it } from 'vitest';
import { readDiagramJson } from './diagram.ts';
import { diagramAdvice } from './diagram-advice.ts';
import { exampleFile, GUIDE_FORMS } from './diagram-guide.ts';

const advice = (file: Record<string, unknown>) => {
  const read = readDiagramJson(JSON.stringify({ format: 1, title: 'What it says', ...file }));
  if (!read.ok) throw new Error(read.why);
  return diagramAdvice(read.doc);
};

const boxes = (count: number, more: (n: number) => Record<string, string> = () => ({})) =>
  Array.from({ length: count }, (_, n) => ({ id: `n${n}`, label: `Box ${n}`, ...more(n) }));

describe('the examples of otea diagram', () => {
  it.each(GUIDE_FORMS)('%s reads and draws no advice', (form) => {
    const read = readDiagramJson(exampleFile(form));
    if (!read.ok) throw new Error(read.why);
    expect(read.doc.looksDropped).toBeUndefined();
    expect(diagramAdvice(read.doc)).toEqual([]);
  });
});

describe('advice on a diagram', () => {
  it.each<[string, Record<string, unknown>, RegExp]>([
    ['too many boxes', { nodes: boxes(16) }, /16 boxes: past 15/],
    ['a long label', { nodes: [{ id: 'a', label: 'x'.repeat(41) }] }, /over 40 characters \(a\)/],
    [
      'messages with no words',
      { view: 'sequence', nodes: boxes(2), edges: [{ id: 'm1', from: 'n0', to: 'n1' }] },
      /no words \(m1\)/,
    ],
    [
      'moments with no date',
      {
        view: 'timeline',
        nodes: boxes(2, (n): Record<string, string> => (n ? {} : { when: 'May' })),
      },
      /no "when" \(n1\)/,
    ],
    [
      'a comparison of one',
      { view: 'compare', zones: [{ id: 'a', label: 'A' }], nodes: boxes(2, () => ({ zone: 'a' })) },
      /fewer than two options/,
    ],
    [
      'a comparison with a hole',
      {
        view: 'compare',
        zones: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        nodes: [
          { id: '1', label: 'x', zone: 'a', row: 'Cost' },
          { id: '2', label: 'y', zone: 'b', row: 'Care' },
        ],
      },
      /Holes \(«Cost» for b, «Care» for a\)/,
    ],
    [
      'every colour different',
      { nodes: boxes(4, (n) => ({ color: ['amber', 'teal', 'plum', 'rose'][n] as string })) },
      /a colour of its own/,
    ],
    [
      'a story that repeats the labels',
      { nodes: boxes(2), story: [{ id: 's', say: 'Box 1.', nodes: ['n1'] }] },
      /only repeats labels/,
    ],
    [
      'dates a flow does not show',
      { nodes: boxes(2, () => ({ when: 'May' })) },
      /2 boxes with "when"/,
    ],
    [
      'a row outside a comparison',
      { nodes: boxes(1, () => ({ row: 'Cost' })) },
      /1 box with "row"/,
    ],
    [
      'two answers of which one happens',
      {
        view: 'sequence',
        nodes: boxes(2),
        edges: ['Yes', 'No'].map((label, n) => ({
          id: `m${n}`,
          from: 'n1',
          to: 'n0',
          label,
          style: 'async',
        })),
      },
      /Answers m0 and m1 .*"either"/,
    ],
    [
      'a straight line with no story',
      {
        nodes: boxes(4),
        edges: [0, 1, 2].map((n) => ({ id: `e${n}`, from: `n${n}`, to: `n${n + 1}` })),
      },
      /straight line.*"story"/,
    ],
    ['no title', { title: undefined, nodes: boxes(2) }, /No "title"/],
    [
      'boxes left to fill in',
      { nodes: boxes(3, () => ({ description: 'Tareas: por completar' })) },
      /left to fill in \(n0, n1, n2\)/,
    ],
    [
      'one group round everything',
      { zones: [{ id: 'all', label: 'All' }], nodes: boxes(3, () => ({ zone: 'all' })) },
      /One group \(all\)/,
    ],
    ['a view Otea does not have', { view: 'gantt', nodes: boxes(2) }, /view «gantt»/],
  ])('says %s', (_, file, said) => {
    const lines = advice(file);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(said);
  });

  it("takes the guide's own word for boxes with no arrows", () => {
    expect(advice({ view: 'map', nodes: boxes(2) })).toEqual([]);
  });

  it('takes a step that says «completar» for a step', () => {
    const labels = ['Completar el pago', 'Completar datos', 'Things to do today'];
    expect(advice({ nodes: boxes(3, (n: number) => ({ label: labels[n] as string })) })).toEqual(
      [],
    );
  });

  it('leaves an answer to each question alone', () => {
    const say = (id: string, from: string, to: string, style?: string) => ({
      id,
      from,
      to,
      label: id,
      ...(style ? { style } : {}),
    });
    const edges = [
      say('m1', 'n0', 'n1'),
      say('m2', 'n1', 'n0', 'async'),
      say('m3', 'n0', 'n1'),
      say('m4', 'n1', 'n0', 'async'),
    ];
    expect(advice({ view: 'sequence', nodes: boxes(2), edges })).toEqual([]);
  });

  it('leaves colour that groups, and a story that says more', () => {
    expect(
      advice({
        nodes: boxes(4, (n) => ({ color: n < 2 ? 'amber' : 'teal' })),
        story: [{ id: 's', say: 'Box 1', nodes: ['n1'], carries: 'order' }],
      }),
    ).toEqual([]);
  });
});
