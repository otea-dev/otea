import { describe, expect, it } from 'vitest';
import { type DiagramDoc, readDiagramDoc, readDiagramJson } from './diagram.ts';
import { sinceFacts } from './diagram-since.ts';

// When a new id is the same box: only where nothing else could be meant.

// Boxes as `id:label`, arrows as `from>to`, numbered in order.
function doc(boxes: string[], arrows: string[] = []): DiagramDoc {
  const read = readDiagramJson(
    JSON.stringify({
      format: 1,
      nodes: boxes.map((said) => {
        const [id, label] = said.split(':');
        return { id, label };
      }),
      edges: arrows.map((said, at) => {
        const [from, to] = said.split('>');
        return { id: `e${at}`, from, to };
      }),
    }),
  );
  if (!read.ok) throw new Error(read.why);
  return read.doc;
}

const pairs = (list: readonly { from: string; to: string }[]) =>
  list.map(({ from, to }) => `${from}>${to}`).sort();

describe('a box under another id', () => {
  it('follows it when the words and the arrows are the same, its arrows with it', () => {
    const facts = sinceFacts(
      doc(['a:API', 'db:Database'], ['a>db']),
      doc(['a:API', 'store:Database'], ['a>store']),
    );

    expect(pairs(facts.followed)).toEqual(['db>store']);
    expect(facts.changedIds).toEqual([]);
    expect(facts.changes).toEqual([]);
  });

  it('follows none of two boxes with the same words', () => {
    const facts = sinceFacts(
      doc(['a:API', 'b:Worker', 'c1:Cache', 'c2:Cache'], ['a>c1', 'b>c2']),
      doc(['a:API', 'b:Worker', 'c1:Cache', 'x:Cache'], ['a>c1', 'b>x']),
    );

    expect(facts.followed).toEqual([]);
    expect(pairs(facts.changedIds)).toEqual(['c2>x']);
  });

  it('follows none when ids swapped hands, and says both changed', () => {
    const facts = sinceFacts(
      doc(['n1:API', 'n2:Database'], ['n1>n2']),
      doc(['n2:API', 'n1:Database'], ['n2>n1']),
    );

    expect(facts.followed).toEqual([]);
    expect(pairs(facts.changedIds)).toEqual(['n1>n2', 'n2>n1']);
  });

  it('does not follow one whose arrows changed too', () => {
    const facts = sinceFacts(
      doc(['a:API', 'b:Worker', 'db:Database'], ['a>db']),
      doc(['a:API', 'b:Worker', 'store:Database'], ['b>store']),
    );

    expect(facts.followed).toEqual([]);
    expect(pairs(facts.changedIds)).toEqual(['db>store']);
  });

  // Every box renamed and none told apart by its words: each is weighed against each.
  it('answers at once for the largest diagram', () => {
    const boxes = (id: string) => Array.from({ length: 200 }, (_, at) => `${id}${at}:Box`);
    const arrows = (id: string) =>
      Array.from({ length: 400 }, (_, at) => `${id}${at % 200}>${id}${(at * 7 + 1) % 200}`);
    const before = doc(boxes('a'), arrows('a'));
    const after = doc(boxes('b'), arrows('b'));
    const started = performance.now();

    sinceFacts(before, after);

    // Room for a busy runner: what it catches is every arrow walked again for every pair of boxes,
    // tens of millions of visits.
    expect(performance.now() - started).toBeLessThan(700);
  });

  it('names a Mermaid arrow again with the box it follows', () => {
    const mermaid = (text: string) => {
      const read = readDiagramDoc(`flowchart LR\n${text}`, 'a.mmd');
      if (!read.ok) throw new Error(read.why);
      return read.doc;
    };

    const facts = sinceFacts(
      mermaid('a[API] --> db[Database]'),
      mermaid('a[API] --> store[Database]'),
    );

    expect(facts.changes).toEqual([]);
    expect(facts.was.edges.map(({ id }) => id)).toEqual(['a->store']);
  });
});
