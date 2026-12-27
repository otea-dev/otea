import { describe, expect, it } from 'vitest';
import { addedLines, parseDiagram } from './diagram.ts';

const ROTATION = `flowchart LR
  web[browser · sid cookie] -->|sid token| api
  mobile[mobile app · caches 36 h]:::new -->|bearer| api
  api[api · verifySession] -->|verify with each| keys
  keys[keys.active] -.-> kms{KMS}
  %% the job runs at midnight
  job(rotation job) -- daily --> keys`;

const parsed = (source: string) => {
  const result = parseDiagram(source);
  if (!result.ok) throw new Error(result.message);
  return result.diagram;
};

describe('the diagram module', () => {
  it('reads nodes, labels with a second line, shapes and labelled edges', () => {
    const diagram = parsed(ROTATION);

    expect(diagram.direction).toBe('LR');
    expect(diagram.nodes.map(({ id }) => id)).toEqual([
      'web',
      'api',
      'mobile',
      'keys',
      'kms',
      'job',
    ]);
    expect(diagram.nodes.find(({ id }) => id === 'web')).toEqual({
      id: 'web',
      title: 'browser',
      sub: 'sid cookie',
      shape: 'box',
    });
    expect(diagram.nodes.find(({ id }) => id === 'kms')?.shape).toBe('diamond');
    expect(diagram.nodes.find(({ id }) => id === 'job')?.shape).toBe('round');
    expect(diagram.edges).toEqual([
      { from: 'web', to: 'api', dashed: false, label: 'sid token' },
      { from: 'mobile', to: 'api', dashed: false, label: 'bearer' },
      { from: 'api', to: 'keys', dashed: false, label: 'verify with each' },
      { from: 'keys', to: 'kms', dashed: true },
      { from: 'job', to: 'keys', dashed: false, label: 'daily' },
    ]);
  });

  it('reads a chain of edges on one line and TB as TD', () => {
    const diagram = parsed('graph TB\n  a --> b --> c');
    expect(diagram.direction).toBe('TD');
    expect(diagram.edges.map(({ from, to }) => `${from}${to}`)).toEqual(['ab', 'bc']);
  });

  it('names the line that stops the parser, never drawing a half diagram', () => {
    expect(parseDiagram('classDiagram\n  a <|-- b')).toMatchObject({ ok: false, line: 1 });
    // A sequence is read too, a message to oneself and its answers included.
    const sequence = parsed('sequenceDiagram\n  a->>b: ask\n  b->>b: think\n  b-->>a: answer');
    expect(sequence.edges).toHaveLength(3);
    expect(parseDiagram('flowchart LR\n  a --> b\n  a ==> ')).toMatchObject({ ok: false, line: 3 });
    expect(parseDiagram('')).toMatchObject({ ok: false });
  });

  // The page words the failure in its own language: the English detail once showed inside a
  // Spanish sentence (IDEA-7).
  it('says why it stopped as data, for the page to word', () => {
    expect(parseDiagram('classDiagram\n  a <|-- b')).toMatchObject({ why: 'header' });
    expect(parseDiagram('flowchart LR\n  a --> b\n  a ==> ')).toMatchObject({ why: 'edgeEnd' });
    expect(parseDiagram('flowchart LR\n  a{{hex}} --> b')).toMatchObject({
      why: 'edge',
      at: '} --> b',
    });
    expect(parseDiagram('')).toMatchObject({ why: 'empty' });
  });

  it('marks the source lines a version adds to the one before', () => {
    const v1 = 'flowchart LR\n  web --> api\n  api --> keys';
    const v2 = 'flowchart LR\n  web --> api\n  mobile --> api\n  api --> keys';

    expect([...addedLines(v2, v1)]).toEqual([2]);
    expect([...addedLines(v2, undefined)]).toEqual([]);
  });
});
