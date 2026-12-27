// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { type AnswerBlock, answerBlocks } from './markdown.ts';
import { loadsOutside, mayLoad } from './views/hablar/diagram.ts';

const page = {
  known: new Set(['CAM-1']),
  picture: (path: string) => `/api/assistant/picture?path=${encodeURIComponent(path)}`,
  open: (name: string) => `Open ${name}`,
};
const blocks = (source: string): AnswerBlock[] => answerBlocks(source, page);
const html = (source: string) =>
  blocks(source)
    .map((block) => (block.kind === 'html' ? block.html : ''))
    .join('');
const drawn = (source: string) => {
  const box = document.createElement('div');
  box.innerHTML = html(source);
  return box;
};

describe('an answer of the assistant as blocks', () => {
  it('cuts it at its top-level blocks, so only the one that changed is drawn again', () => {
    const before = blocks('One.\n\n- a\n\n  still a\n- b\n\n| x |\n| - |\n| 1 |');
    const after = blocks('One.\n\n- a\n\n  still a\n- b\n\n| x |\n| - |\n| 1 |\n| 2 |');
    expect(before).toHaveLength(3);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(after[2]).not.toEqual(before[2]);
  });

  it('keeps a list numbered across the blank lines inside it', () => {
    expect(blocks('1. a\n\n2. b')).toHaveLength(1);
  });

  it('gives fenced code and a diagram apart, and says whether the diagram is whole', () => {
    expect(blocks('```sh\nnpm run x\n```')).toEqual([{ kind: 'code', text: 'npm run x' }]);
    expect(blocks('```mermaid\ngraph TD\n  a-->b\n```')).toEqual([
      { kind: 'diagram', lang: 'mermaid', text: 'graph TD\n  a-->b', whole: true },
    ]);
    expect(blocks('```mermaid\ngraph TD')).toEqual([
      { kind: 'diagram', lang: 'mermaid', text: 'graph TD', whole: false },
    ]);
    expect(blocks('```diagram\n{}\n```')).toEqual([
      { kind: 'diagram', lang: 'diagram', text: '{}', whole: true },
    ]);
  });

  it('never lets HTML of the model into the page', () => {
    const box = drawn(
      '<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\ntext <b onclick="x">b</b>\n\n| <iframe> |\n| - |\n| <a href="//evil">e</a> |',
    );
    expect(box.querySelector('img, script, b, iframe, a, [onclick], [onerror]')).toBeNull();
    expect(box.textContent).toContain('<script>');
  });

  it('opens web links outside and leaves any other address as words', () => {
    const box = drawn(
      '[web](https://a.b/x) [file](src/cola.ts) [bad](javascript:alert(1)) [root](/api/x) see https://c.d/y?a=1&b=2.',
    );
    const links = [...box.querySelectorAll('a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://a.b/x',
      'https://c.d/y?a=1&b=2',
    ]);
    for (const link of links) expect(link.rel).toBe('noopener noreferrer');
    for (const link of links) expect(link.target).toBe('_blank');
    expect(box.textContent).toContain('file bad root');
  });

  it('draws a picture of the project and never loads any other', () => {
    const box = drawn('![home](shots/a%20b.png)');
    expect(box.querySelector('img')?.getAttribute('src')).toBe(
      '/api/assistant/picture?path=shots%2Fa%20b.png',
    );
    expect(box.querySelector('button.md-pic')?.getAttribute('aria-label')).toBe('Open home');
    for (const address of [
      'https://evil.example/x.png',
      '//evil.example/x.png',
      '/etc/x.png',
      '../x.png',
      '%2e%2e/x.png',
      'C:\\\\x.png',
      'data:image/png;base64,AAAA',
      'a/..%5C..%5Cx.png',
    ]) {
      const out = drawn(`![p](${address})`);
      expect(out.querySelector('img'), address).toBeNull();
    }
    expect(drawn('![p](https://evil.example/x.png)').textContent).toBe(
      'https://evil.example/x.png',
    );
  });

  it('draws no diagram that would load something', () => {
    for (const code of [
      'flowchart LR\n  A@{ img: "https://evil.example/x.png" }',
      'flowchart LR\n  A["<img src=https://evil.example/x.png>"]',
      'flowchart LR\n  A\n  style A fill:url(https://evil.example/x.svg)',
      // The same said with the escapes of CSS.
      'flowchart LR\n  A\n  style A fill:u\\rl(https://evil.example/x.svg)',
      'flowchart LR\n  A\n  style A fill:\\75 rl(https://evil.example/x.svg)',
      'flowchart LR\n  A\n  style A fill:image-set("https://evil.example/x.png" 1x)',
    ])
      expect(mayLoad(code), code).toBe(true);
    // An old-style line break in a label is no escape of anything.
    expect(mayLoad('flowchart LR\n  A["one\\ntwo"] --> B')).toBe(false);
    expect(mayLoad('flowchart LR\n  C[config/timeouts.ts] --> P[pagos]')).toBe(false);
  });

  it('refuses a drawing that would load something, whatever its source said', () => {
    expect(loadsOutside('<svg><path marker-end="url(#a)" style="fill:url(\'#b\')"/></svg>')).toBe(
      false,
    );
    for (const inside of [
      '<style>.a{fill:url(https://evil.example/x)}</style>',
      '<style>.a{fill:u\\rl(https://evil.example/x)}</style>',
      '<image href="https://evil.example/x.png"/>',
      '<style>@import "https://evil.example/x.css";</style>',
    ])
      expect(loadsOutside(`<svg>${inside}</svg>`), inside).toBe(true);
  });

  it('gives a picture inside a link its own press, and the address its own', () => {
    const box = drawn('[![home](shots/a.png)](https://example.com/x)');
    expect(box.querySelector('a button, a img')).toBeNull();
    expect(box.querySelector('button.md-pic')).not.toBeNull();
    expect(box.querySelector('a')?.getAttribute('href')).toBe('https://example.com/x');
  });

  it("opens the project's items from the words, never from code", () => {
    const box = drawn('See (CAM-1), then CAM-1 again, and `CAM-1`, not CAM-9.');
    const buttons = [...box.querySelectorAll('button[data-item]')];
    expect(buttons.map((button) => button.getAttribute('data-item'))).toEqual(['CAM-1', 'CAM-1']);
    expect(box.querySelector('code')?.textContent).toBe('CAM-1');
    expect(box.textContent?.trim()).toBe('See (CAM-1), then CAM-1 again, and CAM-1, not CAM-9.');
  });
});
