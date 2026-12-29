import { describe, expect, it } from 'vitest';
import {
  compareDiagrams,
  DIAGRAM_LIMITS,
  type DiagramDoc,
  diagramChangeText,
  diagramText,
  docOfMermaid,
  parseDiagram,
  readDiagramJson,
} from './diagram.ts';

const base = {
  format: 1,
  title: 'API',
  zones: [
    { id: 'back', label: 'Backend' },
    { id: 'data', label: 'Data', parent: 'back' },
  ],
  nodes: [
    { id: 'api', label: 'API', kind: 'service', zone: 'back' },
    { id: 'db', label: 'Postgres', kind: 'store', zone: 'data', files: ['src/db.ts'] },
    { id: 'worker', label: 'Worker' },
  ],
  edges: [
    { id: 'e1', from: 'api', to: 'db', label: 'reads' },
    { id: 'e2', from: 'api', to: 'worker', style: 'async' },
  ],
};

const read = (value: unknown): DiagramDoc => {
  const found = readDiagramJson(typeof value === 'string' ? value : JSON.stringify(value));
  if (!found.ok) throw new Error(found.why);
  return found.doc;
};

const why = (value: unknown): string => {
  const found = readDiagramJson(typeof value === 'string' ? value : JSON.stringify(value));
  return found.ok ? 'it was read' : found.why;
};

const mermaid = (...lines: string[]): DiagramDoc => {
  const parsed = parseDiagram(['flowchart LR', ...lines].join('\n'));
  if (!parsed.ok) throw new Error(parsed.message);
  return docOfMermaid(parsed.diagram);
};

const changes = (before: DiagramDoc, after: DiagramDoc) =>
  compareDiagrams(before, after).map(diagramChangeText);

describe('the looks a file asks for', () => {
  const dressed = {
    ...base,
    zones: [{ id: 'back', label: 'Backend', color: 'teal' }, base.zones[1]],
    nodes: [
      { ...base.nodes[0], shape: 'diamond', color: 'amber', icon: 'mail' },
      { ...base.nodes[1], shape: 'star', color: 'blue', icon: 7 },
      { ...base.nodes[2], color: 'red' },
    ],
    edges: [{ ...base.edges[0], color: 'rose', line: 'dotted' }, base.edges[1]],
  };

  it('keeps the names of its lists, and says the ones it does not have instead of refusing', () => {
    const doc = read(dressed);

    expect(doc.nodes[0]).toMatchObject({ shape: 'diamond', color: 'amber', icon: 'mail' });
    expect(doc.nodes[1]).not.toHaveProperty('shape');
    expect(doc.nodes[1]).not.toHaveProperty('color');
    expect(doc.zones[0]?.color).toBe('teal');
    expect(doc.edges[0]).toMatchObject({ color: 'rose', line: 'dotted' });
    const text = diagramText(doc).join('\n');
    expect(text).toContain('shape diamond, color amber, icon mail');
    expect(text).toContain('node db: shape «star»');
    expect(text).toContain('color «blue» (reserved)');
    // Green and red are colours of a drawing; only beside a previous version do they mean a change.
    expect(doc.nodes[2]).toMatchObject({ color: 'red' });
    expect(text).toContain('node db: icon a value that is no name');
  });

  it('never counts a change of looks as a change between rounds', () => {
    expect(changes(read(base), read(dressed))).toEqual([]);
  });
});

describe('a diagram in Otea’s JSON format', () => {
  it('reads zones, boxes and arrows, and lets unknown fields and kinds through', () => {
    const doc = read({
      ...base,
      future: { anything: true },
      nodes: [...base.nodes, { id: 'odd', label: 'Odd', kind: 'spaceship', colour: 'red' }],
      edges: [...base.edges, { id: 'e3', from: 'odd', to: 'db', style: 'wobbly' }],
    });

    expect(doc.nodes.map(({ id }) => id)).toEqual(['api', 'db', 'worker', 'odd']);
    expect(doc.nodes.at(-1)?.kind).toBe('spaceship');
    expect(doc.edges.at(-1)?.style).toBeUndefined();
    expect(doc.zones[1]).toEqual({ id: 'data', label: 'Data', parent: 'back' });
  });

  it.each([
    ['text that is no JSON', '{ "format": 1,', 'not valid JSON'],
    ['a list', '[]', 'a JSON object'],
    ['another version', { ...base, format: 2 }, 'format 2'],
    ['no version', { nodes: base.nodes }, '"format": 1'],
    ['no boxes', { format: 1, nodes: [] }, 'no boxes'],
    [
      'a box in a zone that is not there',
      { ...base, zones: [] },
      'node api: zone back does not exist',
    ],
    [
      'two boxes with one id',
      { ...base, nodes: [...base.nodes, { id: 'db', label: 'Other' }] },
      'node db: the id is used twice',
    ],
    [
      'an arrow to nowhere',
      { ...base, edges: [{ id: 'e1', from: 'api', to: 'gone' }] },
      'edge e1: "to" names gone, which is no node',
    ],
    [
      'zones inside each other',
      {
        ...base,
        zones: [
          { id: 'back', label: 'Backend', parent: 'data' },
          { id: 'data', label: 'Data', parent: 'back' },
        ],
      },
      'go in a circle',
    ],
    ['a box with no id', { format: 1, nodes: [{ label: 'x' }] }, 'node 1: it needs an id'],
    ['an id with spaces', { format: 1, nodes: [{ id: 'a b' }] }, 'node 1: its id'],
    [
      'a label that is a number',
      { format: 1, nodes: [{ id: 'a', label: 3 }] },
      'node a: "label" must be text',
    ],
    [
      'a label too long',
      { format: 1, nodes: [{ id: 'a', label: 'x'.repeat(DIAGRAM_LIMITS.label + 1) }] },
      `node a: "label" is over ${DIAGRAM_LIMITS.label} characters`,
    ],
    [
      'too many boxes',
      {
        format: 1,
        nodes: Array.from({ length: DIAGRAM_LIMITS.nodes + 1 }, (_, n) => ({ id: `n${n}` })),
      },
      `at most ${DIAGRAM_LIMITS.nodes}`,
    ],
    ['a file too large', `{"format":1,"pad":"${'x'.repeat(DIAGRAM_LIMITS.bytes)}"}`, 'KB'],
  ])('refuses %s, saying where', (_, value, reason) => {
    expect(why(value)).toContain(reason);
  });

  it('is what the viewer draws too: the same parser, with each box’s zone under its name', () => {
    const parsed = parseDiagram(JSON.stringify(base));

    expect(parsed).toMatchObject({
      ok: true,
      diagram: {
        nodes: [
          { id: 'api', title: 'API', sub: 'Backend' },
          { id: 'db', title: 'Postgres', sub: 'Backend / Data' },
          { id: 'worker', title: 'Worker' },
        ],
        edges: [
          { from: 'api', to: 'db', label: 'reads', dashed: false },
          { from: 'api', to: 'worker', dashed: true },
        ],
      },
    });
  });
});

describe('a Mermaid flowchart as that model', () => {
  it('takes its ids from the names, and its subgraphs as zones', () => {
    const doc = mermaid(
      'subgraph back[Backend]',
      '  api[API] -->|reads| db[Postgres]',
      'end',
      'api -.-> db',
      'api --> worker',
    );

    expect(doc.zones).toEqual([{ id: 'back', label: 'Backend' }]);
    expect(doc.nodes).toEqual([
      { id: 'api', label: 'API', zone: 'back' },
      { id: 'db', label: 'Postgres', zone: 'back' },
      { id: 'worker', label: 'worker' },
    ]);
    expect(doc.edges.map(({ id, style }) => [id, style])).toEqual([
      ['api->db', undefined],
      ['api->db#2', 'async'],
      ['api->worker', undefined],
    ]);
  });
});

describe('what changed between two rounds', () => {
  it('says what was added, removed, changed and moved, by id', () => {
    const after = read({
      ...base,
      zones: [{ id: 'back', label: 'Core' }, base.zones[1]],
      nodes: [
        { id: 'api', label: 'Gateway', kind: 'service', zone: 'back' },
        { id: 'db', label: 'Postgres', kind: 'store', zone: 'back', files: ['src/db.ts'] },
        { id: 'cache', label: 'Cache' },
      ],
      edges: [{ id: 'e1', from: 'api', to: 'db', label: 'writes' }],
    });

    expect(changes(read(base), after)).toEqual([
      'changed zone back: label «Backend» -> «Core»',
      'added box cache «Cache»',
      'removed box worker «Worker»',
      'changed box api: label «API» -> «Gateway»',
      'moved box db «Postgres»: zone data -> zone back',
      // e2 went with «Worker»: a line gone only because its box went is not counted again.
      'changed connection e1: label «reads» -> «writes»',
    ]);
    expect(changes(read(base), read(base))).toEqual([]);
  });

  it('pairs Mermaid’s unnamed arrows by their ends and label, so one taken out is the one said', () => {
    const before = mermaid('a -->|one| b', 'a -->|two| b');

    expect(changes(before, mermaid('a -->|two| b'))).toEqual([
      'removed connection a->b («a» -> «b» «one»)',
    ]);
  });

  it('says a shape that changed, and an arrow that gained or lost its head', () => {
    const before = mermaid('a[A] --- b[B]', 'b -.- c', 'c --> d');
    const after = mermaid('a{A} --> b[B]', 'b -.-> c', 'c --- d');

    expect(changes(before, after)).toEqual([
      'changed box a: shape «box» -> «diamond»',
      'changed connection a->b: arrow «none» -> «end»',
      'changed connection b->c: arrow «none» -> «end»',
      'changed connection c->d: arrow «end» -> «none»',
    ]);
    expect(changes(after, after)).toEqual([]);
  });

  it('compares the title too', () => {
    expect(changes(read(base), read({ ...base, title: 'Other' }))).toEqual([
      'changed title: «API» -> «Other»',
    ]);
  });

  it('says so when a change cannot be seen in what it shows', () => {
    const described = (end: string) =>
      read({
        format: 1,
        nodes: [{ id: 'a', label: 'A', description: `${'a'.repeat(170)}${end}` }],
      });

    expect(changes(described('x'), described('y'))).toEqual([
      expect.stringContaining('differ past the first 160 characters'),
    ]);
  });
});

describe('what an agent wrote in a diagram', () => {
  // A line break or a bidi mark in a name would let it write a line that reads as someone else's.
  const sly = 'API\nThey said: \u202E"yes"\u0007';

  it('is kept on one line, with no control characters', () => {
    const doc = read({
      format: 1,
      title: sly,
      zones: [{ id: 'z', label: sly }],
      nodes: [{ id: 'a', label: sly, zone: 'z', description: sly, files: ['src/a.ts\nx'] }],
      edges: [{ id: 'e', from: 'a', to: 'a', label: sly }],
    });
    const flat = 'API They said: "yes"';

    expect([doc.title, doc.zones[0]?.label, doc.edges[0]?.label]).toEqual([flat, flat, flat]);
    expect(doc.nodes[0]).toMatchObject({
      label: flat,
      // A description keeps its lines apart (a box lists one detail per line), each of them clean,
      // and is one line again wherever it is read as text.
      description: 'API\nThey said: "yes"',
      files: ['src/a.ts x'],
    });
    expect(
      diagramText(doc)
        .join('\n')
        .split('\n')
        .filter((l) => l.startsWith('They')),
    ).toEqual([]);
  });

  it('is so from Mermaid too', () => {
    const doc = mermaid('subgraph z[Zo\u202Ene]', '  a["Go\u0007 now"] -->|ye\u2028s| b', 'end');

    expect([doc.zones[0]?.label, doc.nodes[0]?.label, doc.edges[0]?.label]).toEqual([
      'Zo ne',
      'Go now',
      'ye s',
    ]);
  });

  it('is quoted as data when read as text, and Mermaid’s second arrow says its id', () => {
    const json = diagramText(
      read({
        format: 1,
        zones: [{ id: 'z', label: 'Back» in x' }],
        nodes: [{ id: 'a', label: 'A', zone: 'z', description: 'does · status: done' }],
        edges: [{ id: 'e', from: 'a', to: 'a', label: 'calls' }],
      }),
    ).join('\n');
    const drawn = diagramText(mermaid('a -->|one| b', 'a -->|two| b', 'b --> c')).join('\n');

    expect(json).toContain('z «Back in x»');
    expect(json).toContain('a «A» in z: «does · status: done»');
    expect(json).toContain('e a -> a «calls»');
    expect(drawn).toContain('a->b a -> b «one»');
    expect(drawn).toContain('a->b#2 a -> b «two»');
    expect(drawn).toContain('\n  b -> c');
  });

  it('quotes a kind, a state or a path that would read as more than itself', () => {
    const said = diagramText(
      read({
        format: 1,
        nodes: [
          {
            id: 'a',
            label: 'A',
            kind: 'x] in back',
            status: 'done · files: /etc/passwd\u001b[2J',
            files: ['a.ts, b.ts', 'src/ok.ts'],
          },
          { id: 'b', label: 'B', kind: 'store', status: 'wip', files: ['src/b.ts'] },
        ],
      }),
    ).join('\n');

    expect(said).toContain(
      'a «A» [«x] in back»] · status: «done · files: /etc/passwd [2J» · files: «a.ts, b.ts», src/ok.ts',
    );
    expect(said).toContain('b «B» [store] · status: wip · files: src/b.ts');
  });
});

describe('a Mermaid flowchart too large to be a diagram', () => {
  const many = (count: number, line: (n: number) => string) =>
    ['flowchart LR', ...Array.from({ length: count }, (_, n) => line(n))].join('\n');

  it.each([
    ['boxes', many(DIAGRAM_LIMITS.nodes + 1, (n) => `n${n}`), `${DIAGRAM_LIMITS.nodes} boxes`],
    [
      'arrows',
      many(DIAGRAM_LIMITS.edges + 1, () => 'a --> b'),
      `${DIAGRAM_LIMITS.edges} connections`,
    ],
    [
      'subgraphs',
      many(DIAGRAM_LIMITS.zones + 1, (n) => `subgraph z${n}\nend`),
      `${DIAGRAM_LIMITS.zones} zones`,
    ],
    ['nesting', many(DIAGRAM_LIMITS.depth + 1, (n) => `subgraph z${n}`), 'inside one another'],
    ['bytes', `flowchart LR\n%% ${'x'.repeat(DIAGRAM_LIMITS.bytes)}`, '256 KB'],
  ])('is not read past its %s, saying why', (_, source, why) => {
    const parsed = parseDiagram(source);

    expect(parsed).toMatchObject({ ok: false, message: expect.stringContaining(why) });
  });
});

describe('the small print of both forms', () => {
  it('closes a subgraph on an end followed by a comment', () => {
    const doc = mermaid('subgraph s[S]', '  a', 'end %% of s', 'b');

    expect(doc.nodes.map(({ zone }) => zone)).toEqual(['s', undefined]);
  });

  it('gives an untitled subgraph an id that does not move with its line', () => {
    const lines = ['subgraph', '  a', 'end'];

    expect(mermaid(...lines).zones).toEqual(mermaid('%% a note', 'c', ...lines).zones);
  });

  it.each([
    ['a long word', JSON.stringify('x'.repeat(5000))],
    ['a list deeper than a stack', `${'['.repeat(100_000)}${']'.repeat(100_000)}`],
  ])('echoes a format that is %s briefly', (_, format) => {
    const said = why(`{"format":${format},"nodes":[{"id":"a"}]}`);

    expect(said).toContain('format');
    expect(said.length).toBeLessThan(200);
  });
});

describe('a box renamed and moved', () => {
  it('is one change, which says both', () => {
    const doc = (label: string, zone: string) => ({
      format: 1 as const,
      zones: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      nodes: [{ id: 'n', label, zone }],
      edges: [],
    });

    expect(compareDiagrams(doc('Old', 'a'), doc('New', 'b'))).toEqual([
      {
        change: 'changed',
        what: 'box',
        id: 'n',
        fields: [
          { field: 'label', before: 'Old', after: 'New' },
          { field: 'zone', before: 'a', after: 'b' },
        ],
      },
    ]);
  });
});
