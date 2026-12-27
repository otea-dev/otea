import { describe, expect, it } from 'vitest';
import {
  compareDiagrams,
  type DiagramDoc,
  diagramChangeText,
  diagramText,
  docOfMermaid,
  parseDiagram,
  readDiagramJson,
} from './diagram.ts';
import { sinceFacts } from './diagram-since.ts';

const read = (value: unknown): DiagramDoc => {
  const found = readDiagramJson(JSON.stringify(value));
  if (!found.ok) throw new Error(found.why);
  return found.doc;
};

const why = (value: unknown): string => {
  const found = readDiagramJson(JSON.stringify(value));
  return found.ok ? 'it was read' : found.why;
};

const sequence = (...lines: string[]): DiagramDoc => {
  const parsed = parseDiagram(['sequenceDiagram', ...lines].join('\n'));
  if (!parsed.ok) throw new Error(`line ${parsed.line}: ${parsed.message}`);
  return docOfMermaid(parsed.diagram);
};

const stops = (...lines: string[]) => parseDiagram(['sequenceDiagram', ...lines].join('\n'));

const changes = (before: DiagramDoc, after: DiagramDoc) =>
  compareDiagrams(before, after).map(diagramChangeText);

const talk = {
  format: 1,
  view: 'sequence',
  why: 'Who asks whom, in order',
  nodes: [
    { id: 'app', label: 'App', image: 'app.png' },
    { id: 'api', label: 'API' },
  ],
  edges: [
    { id: 'm1', from: 'app', to: 'api', label: 'token?' },
    { id: 'm2', from: 'api', to: 'api', label: 'check' },
    { id: 'm3', from: 'api', to: 'app', label: 'token', style: 'async' },
  ],
  frames: [
    { id: 'retry', label: 'until it works', kind: 'loop', from: 'm1', to: 'm3' },
    {
      id: 'valid',
      label: 'it is valid',
      kind: 'either',
      from: 'm2',
      to: 'm3',
      branches: [{ from: 'm3', label: 'it is not' }],
    },
  ],
  story: [
    { id: 's1', say: 'The app asks', edges: ['m1'], carries: 'password' },
    { id: 's2', say: 'The API turns it into a token', nodes: ['api'], becomes: 'token' },
  ],
};

describe('the forms of a diagram in Otea’s format', () => {
  it('keeps the new keys, and reads a file without them as before', () => {
    const doc = read(talk);

    expect(doc).toMatchObject({ view: 'sequence', why: talk.why });
    expect(doc.nodes[0]?.image).toBe('app.png');
    expect(doc.frames).toEqual(talk.frames);
    expect(doc.story).toEqual(talk.story);
    expect(
      read({ format: 1, view: 'compare', nodes: [{ id: 'a', row: 'Price', when: 'May' }] })
        .nodes[0],
    ).toMatchObject({ row: 'Price', when: 'May' });
    const plain = { format: 1, nodes: [{ id: 'a' }] };
    expect(read({ ...plain, view: 'flow', frames: [], story: [] })).toStrictEqual(read(plain));
    expect(Object.keys(read(plain))).toEqual(['format', 'zones', 'nodes', 'edges']);
  });

  it('draws a form it does not have as a flow, and says so', () => {
    const doc = read({ ...talk, view: 'gantt' });

    expect(doc).not.toHaveProperty('view');
    expect(doc.looksDropped).toEqual(['view «gantt» (drawn as flow)']);
    expect(diagramText(doc).join('\n')).toContain('view: flow, sequence, timeline, compare');
  });

  const step = { id: 's1', say: 'x' };
  const frame = { id: 'f', kind: 'loop', from: 'm1', to: 'm2' };
  it.each([
    ['a long why', { why: 'x'.repeat(201) }, 'the diagram: "why" is over 200'],
    [
      'a picture by path',
      { nodes: [{ id: 'app', image: 'a/b.png' }, talk.nodes[1]] },
      'node app: "image"',
    ],
    [
      'a picture by URL',
      { nodes: [{ id: 'app', image: 'https:x.png' }, talk.nodes[1]] },
      'node app: "image"',
    ],
    [
      'a picture above',
      { nodes: [{ id: 'app', image: '..\\x.png' }, talk.nodes[1]] },
      'node app: "image"',
    ],
    ['a long when', { nodes: [{ id: 'app', when: 'x'.repeat(41) }] }, 'node app: "when"'],
    ['a row that is no text', { nodes: [{ id: 'app', row: 2 }] }, 'node app: "row"'],
    ['another kind of frame', { frames: [{ ...frame, kind: 'maybe' }] }, 'frame f: "kind"'],
    [
      'a frame to nowhere',
      { frames: [{ ...frame, to: '__proto__' }] },
      'frame f: "to" names __proto__',
    ],
    [
      'a frame backwards',
      { frames: [{ ...frame, from: 'm2', to: 'm1' }] },
      'frame f: "to" comes before',
    ],
    [
      'frames that cross',
      { frames: [frame, { ...frame, id: 'g', from: 'm2', to: 'm3' }] },
      'frame g: it crosses frame f',
    ],
    [
      'a branch outside its frame',
      { frames: [{ ...frame, kind: 'either', branches: [{ from: 'm3' }] }] },
      'frame f branch 1: "from"',
    ],
    [
      'branches on a loop',
      { frames: [{ ...frame, branches: [{ from: 'm2' }] }] },
      'frame f: only an either',
    ],
    [
      'a branch inside a nested frame',
      {
        frames: [
          { id: 'f', kind: 'either', from: 'm1', to: 'm3', branches: [{ from: 'm3' }] },
          { id: 'g', kind: 'loop', from: 'm2', to: 'm3' },
        ],
      },
      'frame f branch 1: "from" is inside frame g',
    ],
    ['a step that says nothing', { story: [{ id: 's1' }] }, 'step s1: it needs "say"'],
    [
      'a step on no box',
      { story: [{ ...step, nodes: ['gone'] }] },
      'step s1: "nodes" names «gone»',
    ],
    [
      'a step on no connection',
      { story: [{ ...step, edges: ['app'] }] },
      'step s1: "edges" names «app»',
    ],
    ['two steps of one id', { story: [step, step] }, 'step s1: the id is used twice'],
    [
      'too many steps',
      { story: Array.from({ length: 21 }, (_, n) => ({ id: `s${n}`, say: 'x' })) },
      'at most 20',
    ],
  ])('refuses %s, naming the place', (_, over, said) => {
    expect(why({ ...talk, frames: [], story: [], ...over })).toContain(said);
  });

  it('says the messages in order inside their frames, the dates, the rows and the story', () => {
    const text = diagramText(read(talk)).join('\n');
    expect(text).toContain('Form: sequence\nWhy this form: «Who asks whom, in order»');
    expect(text).toContain(
      [
        'Messages, in order:',
        '  loop «until it works»',
        '    1. m1 app -> api «token?»',
        '    either «it is valid»',
        '      2. m2 api -> api «check»',
        '    or «it is not»',
        '      3. m3 api -> app «token» (async)',
        '    end',
        '  end',
        'Story:',
        '  1. s1 «The app asks» · connections: m1 · carries «password»',
        '  2. s2 «The API turns it into a token» · boxes: api · becomes «token»',
      ].join('\n'),
    );
    const compared = diagramText(
      read({
        format: 1,
        view: 'compare',
        zones: [
          { id: 'x', label: 'Plan A' },
          { id: 'y', label: 'Plan B' },
        ],
        nodes: [
          { id: 'a', label: '5 USD', zone: 'x', row: 'Price' },
          { id: 'b', label: '9 USD', zone: 'y', row: 'Price' },
          { id: 'c', label: 'Launch', when: '3 May' },
        ],
      }),
    ).join('\n');
    expect(compared).toContain(
      'By row:\n  «Price»: «Plan A» -> «5 USD» [a]; «Plan B» -> «9 USD» [b]',
    );
    expect(compared).toContain('when: «3 May»');
  });

  it('counts what changes the meaning between rounds, and nothing else', () => {
    const before = read(talk);
    expect(
      changes(
        before,
        read({ ...talk, why: 'Other', nodes: [{ id: 'app', label: 'App' }, talk.nodes[1]] }),
      ),
    ).toEqual([]);

    const [m1, m2, m3] = talk.edges;
    const after = read({
      ...talk,
      edges: [m2, m1, m3],
      frames: [{ ...talk.frames[0], from: 'm2', label: 'twice' }],
      story: [talk.story[1], { ...talk.story[0], carries: 'key' }],
    });
    expect(changes(before, after)).toEqual([
      // Of two that swapped, one is said to have moved.
      expect.stringMatching(/^moved message (m1 in the order: 1 -> 2|m2 in the order: 2 -> 1)$/),
      expect.stringMatching(/^changed frame retry: «loop until it works, m1 to m3» -> /),
      expect.stringMatching(/^removed frame valid: /),
      expect.stringMatching(/^changed story step s1: «carries password.*» -> «carries key/),
      expect.stringMatching(/^moved story step s[12] in the order: /),
    ]);
    expect(changes(before, read({ ...talk, view: 'flow' }))).toEqual([
      'changed form: «sequence» -> «flow»',
    ]);
    const told = (say: string) =>
      read({ format: 1, nodes: [{ id: 'a' }], story: [{ id: 's1', say }] });
    expect(changes(told('1'), told('2'))).toEqual(['changed story step s1: «1» -> «2»']);
    const dated = (when: string) => read({ format: 1, nodes: [{ id: 'a', when, row: 'r' }] });
    expect(changes(dated('May'), dated('June'))).toEqual(['changed box a: when «May» -> «June»']);
  });

  it('counts the order of the boxes where the order places them: a timeline and a comparison', () => {
    const of = (view: string | undefined, ids: string[]) =>
      read({ format: 1, ...(view ? { view } : {}), nodes: ids.map((id) => ({ id })) });
    for (const view of ['timeline', 'compare']) {
      expect(changes(of(view, ['a', 'b', 'c']), of(view, ['b', 'c', 'a']))).toEqual([
        'moved box a in the order: 1 -> 3',
      ]);
      // One added before the others moves none of them.
      expect(changes(of(view, ['a', 'b']), of(view, ['z', 'a', 'b']))).toEqual(['added box z «z»']);
    }
    expect(changes(of(undefined, ['a', 'b']), of(undefined, ['b', 'a']))).toEqual([]);
  });
});

describe('a Mermaid sequence', () => {
  it('reads participants, messages, blocks and notes into the same model', () => {
    const doc = sequence(
      '  %% a comment',
      '  autonumber',
      '  actor U as The user',
      '  participant A as API<br/>gateway',
      '  U->>+A: ask',
      '  activate A',
      '  Note over U,A: over TLS',
      '  A->A: check',
      '  loop every second',
      '    alt valid',
      '      A-->>-U: token',
      '    else not valid',
      '      A-xU: lost',
      '    end',
      '  end',
      '  opt logging',
      '    A-)Log: note it;',
      '  end',
      '  par one',
      '    A-->U: a',
      '  and two',
      '    A--xU: b',
      '  end',
      '  note right of U: done',
      '  deactivate A',
    );

    expect(doc.view).toBe('sequence');
    expect(doc.nodes.map(({ id, label, icon }) => [id, label, icon])).toEqual([
      ['U', 'The user', 'person'],
      ['A', 'API gateway', undefined],
      ['Log', 'Log', undefined],
    ]);
    expect(doc.edges.map(({ id, label, style, arrow }) => [id, label, style, arrow])).toEqual([
      ['U->A', 'ask', undefined, undefined],
      ['A->A', 'check', undefined, 'none'],
      ['A->U', 'token', 'async', undefined],
      ['A->U#2', 'lost', undefined, 'cross'],
      ['A->Log', 'note it', undefined, 'open'],
      ['A->U#3', 'a', 'async', 'none'],
      ['A->U#4', 'b', 'async', 'cross'],
    ]);
    expect(doc.frames).toEqual([
      { id: 'f1', kind: 'loop', label: 'every second', from: 'A->U', to: 'A->U#2' },
      {
        id: 'f2',
        kind: 'either',
        label: 'valid',
        from: 'A->U',
        to: 'A->U#2',
        branches: [{ from: 'A->U#2', label: 'not valid' }],
      },
      { id: 'f3', kind: 'optional', label: 'logging', from: 'A->Log', to: 'A->Log' },
      {
        id: 'f4',
        kind: 'together',
        label: 'one',
        from: 'A->U#3',
        to: 'A->U#4',
        branches: [{ from: 'A->U#4', label: 'two' }],
      },
    ]);
    expect(doc.notes).toEqual([
      { text: 'over TLS', over: ['U', 'A'], after: 'U->A' },
      { text: 'done', over: ['U'], after: 'A->U#4' },
    ]);
    const text = diagramText(doc).join('\n');
    expect(text).toContain('note over U, A: «over TLS»');
    expect(text).toContain('(lost)');
  });

  it.each([
    ['a construct it does not read', ['a->>b: x', 'rect rgb(0,0,0)'], 3, 'rect rgb'],
    ['an end with no block', ['end'], 2, 'end'],
    ['an else outside an alt', ['loop x', 'a->>b: y', 'else z', 'end'], 4, 'else z'],
    ['a block with no end', ['a->>b: x', 'loop y', 'a->>b: z'], 3, 'loop'],
    ['a block with no message', ['loop y', 'Note over a: hi', 'end'], 4, 'no message'],
    ['nothing at all', [], 1, 'no participant'],
  ])('stops at %s, with its line', (_, lines, line, said) => {
    const parsed = stops(...lines);
    expect(parsed).toMatchObject({ ok: false, line });
    expect(!parsed.ok && parsed.message).toContain(said);
  });

  it('follows its arrows between rounds, and a renamed participant', () => {
    const before = sequence('A->>B: one', 'loop x', 'A->>B: two', 'end', 'Note over A: n');
    // A message before them renumbers the arrows: the frame and the note are still the same ones.
    const added = sequence(
      'A->>B: zero',
      'A->>B: one',
      'loop x',
      'A->>B: two',
      'end',
      'Note over A: n',
    );
    expect(changes(before, added)).toEqual(['added connection A->B («A» -> «B» «zero»)']);
    const swapped = sequence('loop x', 'A->>B: two', 'end', 'A->>B: one', 'Note over A: n');
    expect(changes(before, swapped)).toContainEqual(
      expect.stringMatching(/^moved message .* in the order/),
    );

    const renamed = sequence(
      'participant Z as A',
      'Z->>B: one',
      'loop x',
      'Z->>B: two',
      'end',
      'Note over Z: n',
    );
    const facts = sinceFacts(before, renamed);
    expect(facts.followed).toMatchObject([{ from: 'A', to: 'Z' }]);
    expect(facts.changes).toEqual([]);
  });

  it('keeps each note in the frame and branch it stands in', () => {
    const doc = sequence(
      'alt yes',
      'Note over a: first',
      'a->>b: one',
      'else no',
      'Note over a: second',
      'loop x',
      'a->>b: two',
      'Note over a: deep',
      'end',
      'Note over a: under no',
      'end',
      'Note over a: out',
      'a->>b: three',
    );

    expect(doc.notes).toEqual([
      { text: 'first', over: ['a'], frame: 'f1' },
      { text: 'second', over: ['a'], after: 'a->b', frame: 'f1', branch: 1 },
      { text: 'deep', over: ['a'], after: 'a->b#2', frame: 'f2' },
      { text: 'under no', over: ['a'], after: 'a->b#2', frame: 'f1', branch: 1 },
      { text: 'out', over: ['a'], after: 'a->b#2' },
    ]);
    expect(diagramText(doc).join('\n')).toContain(
      [
        '  either «yes»',
        '    note over a: «first»',
        '    1. a->b a -> b «one»',
        '  or «no»',
        '    note over a: «second»',
        '    loop «x»',
        '      2. a->b#2 a -> b «two»',
        '      note over a: «deep»',
        '    end',
        '    note over a: «under no»',
        '  end',
        '  note over a: «out»',
        '  3. a->b#3 a -> b «three»',
      ].join('\n'),
    );
  });

  it('counts a note that crosses the end of a block, or its else', () => {
    const moved = (before: string[], after: string[]) =>
      changes(sequence(...before), sequence(...after));
    const note = 'Note over a: n';

    expect(
      moved(['loop l', 'a->>b: x', note, 'end'], ['loop l', 'a->>b: x', 'end', note]),
    ).toHaveLength(2);
    expect(
      moved(
        ['alt p', 'a->>b: x', note, 'else q', 'a->>b: y', 'end'],
        ['alt p', 'a->>b: x', 'else q', note, 'a->>b: y', 'end'],
      ),
    ).toHaveLength(2);
  });

  it('ends a statement at `;`, but not the one that closes an entity', () => {
    const doc = sequence('a->>b: hi; b->>a: yo;', 'a->>b: n #35; m #quot;x#quot;; b->>a: z');

    expect(doc.edges.map(({ label }) => label)).toEqual([
      'hi',
      'yo',
      'n #35; m #quot;x#quot;',
      'z',
    ]);
    const oneLine = parseDiagram('sequenceDiagram; a->>b: x');
    expect(oneLine.ok && oneLine.diagram.edges).toHaveLength(1);
    expect(stops('a->>b: x; rect y')).toMatchObject({ ok: false, line: 2 });
  });

  it('reads any foreign text in linear time', () => {
    const space = ' '.repeat(120_000);
    const hostile = [
      `a->>${space}!`,
      `a${space}->>b${space}x`,
      `a->>+${space}!`,
      `note over${space}x`,
      `participant a${space}as${space}b\u2028`,
      `loop${space}x\u2028y`,
      `a->>b: ${'<br'.repeat(60_000)}`,
      'loop x\n'.repeat(30_000),
      'a->>b: x\n'.repeat(20_000),
      'activate a\n'.repeat(20_000),
      'x'.repeat(250_000),
      ';'.repeat(250_000),
      '#aaaaaaaa'.repeat(27_000),
    ];
    const started = performance.now();
    for (const text of hostile) stops(text);
    expect(performance.now() - started).toBeLessThan(3000);
    expect(stops('a->>b: x\n'.repeat(401))).toMatchObject({ ok: false, why: 'limit' });
  });
});
