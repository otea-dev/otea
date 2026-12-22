// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { type MdNode, type ProseBlock, redline } from './redline.ts';

// The merged tree written back as tags, to say in one line what the person sees.
const written = (node: MdNode | string): string => {
  if (typeof node === 'string') return node;
  const inner = node.kids.map(written).join('');
  if (node.tag === '#inline') return inner;
  const mark = node.attrs['data-mark'] ? ` ${node.attrs['data-mark']}` : '';
  const href = node.attrs.href ? ` ${node.attrs.href}` : '';
  return `<${node.tag}${mark}${href}>${inner}</${node.tag}>`;
};
const seen = (blocks: ProseBlock[]) => blocks.map((b) => `${b.kind} ${written(b.node)}`);
const read = (before: string, after: string) => seen(redline(before, after).blocks);

describe('a document with its changes marked in its own shape', () => {
  it('marks words inside a heading and keeps the heading', () => {
    expect(read('## The old price\n\nSame.', '## The new price\n\nSame.')).toEqual([
      'changed <h2>The <del>old</del><ins>new</ins> price</h2>',
      'same <p>Same.</p>',
    ]);
  });

  it('marks the item of a list that changed, and the one that was added or left', () => {
    const [list] = read(
      '- one apple\n- two pears\n- three figs',
      '- one apple\n- two ripe pears\n- three figs\n- four plums',
    );
    expect(list).toBe(
      'changed <ul><li>one apple</li><li>two <ins>ripe </ins>pears</li><li>three figs</li><li ins>four plums</li></ul>',
    );
  });

  it('marks a cell of a table without breaking its columns', () => {
    const table = (price: string) =>
      `| name | price |\n|---|---|\n| soap | ${price} |\n| oil | 9 |`;
    const [block] = read(table('14'), table('15'));
    expect(block).toContain('<tr><td>soap</td><td><del>14</del><ins>15</ins></td></tr>');
    expect(block).toContain('<tr><td>oil</td><td>9</td></tr>');
  });

  it('says a link that points somewhere else, though its words are the same', () => {
    expect(read('See [the guide](/a).', 'See [the guide](/b).')).toEqual([
      'changed <p>See <del><a /a>the guide</a></del><ins><a /b>the guide</a></ins>.</p>',
    ]);
  });

  it('marks the lines of a code block', () => {
    const [block] = read('```\nrun a\nrun b\n```', '```\nrun a\nrun c\n```');
    expect(block).toBe(
      'changed <pre><code>run a\n<del>run b\n</del><ins>run c\n</ins></code></pre>',
    );
  });

  it('places each block of the new document and keeps what left where it was', () => {
    const { blocks, changedShare } = redline(
      'Intro.\n\nA paragraph that leaves entirely now.\n\nEnd.',
      'Intro.\n\nEnd.\n\nAnother one with nothing in common.',
    );
    expect(blocks.map((b) => [b.kind, b.at, b.text])).toEqual([
      ['same', 0, 'Intro.'],
      ['removed', 1, 'A paragraph that leaves entirely now.'],
      ['same', 1, 'End.'],
      ['added', 2, 'Another one with nothing in common.'],
    ]);
    expect(changedShare).toBeGreaterThan(0.3);
  });

  it('says an image that points somewhere else, and shows where as text', () => {
    const [block] = read('![logo](/one.png)', '![logo](/two.png)');
    // The whole image left and another came, each with its address.
    expect(block).toMatch(/<del>.*\(\/one\.png\).*<\/del><ins>.*\(\/two\.png\).*<\/ins>/);
    // One with no words of its own is still there to be seen.
    expect(read('a', 'a ![](/x.png)')[0]).toContain('x.png');
  });

  it('keeps what the document only says as text as text', () => {
    const [block] = read('a', '<img src=x onerror=alert(1)> [x](javascript:alert(1))');
    expect(block).not.toContain('<img');
    expect(block).not.toContain('javascript:');
  });
});
