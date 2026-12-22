import { describe, expect, it } from 'vitest';
import {
  compareDiagrams,
  DIAGRAM_LIMITS,
  type DiagramDoc,
  diagramChangeText,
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
      'changed zone back: label "Backend" -> "Core"',
      'added box cache "Cache"',
      'removed box worker "Worker"',
      'changed box api: label "API" -> "Gateway"',
      'moved box db "Postgres": zone data -> zone back',
      'removed connection e2 (API -> Worker)',
      'changed connection e1: label "reads" -> "writes"',
    ]);
    expect(changes(read(base), read(base))).toEqual([]);
  });

  it('pairs Mermaid’s unnamed arrows by their ends and label, so one taken out is the one said', () => {
    const before = mermaid('a -->|one| b', 'a -->|two| b');

    expect(changes(before, mermaid('a -->|two| b'))).toEqual([
      'removed connection a->b (a -> b "one")',
    ]);
  });
});
