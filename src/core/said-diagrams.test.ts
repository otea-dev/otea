import { describe, expect, it } from 'vitest';
import { messageSnippet } from './conversation.ts';
import { drawingsOf, withoutDrawings } from './said-diagrams.ts';

// A quote or a notice of a message with a drawing says so and its words, never its source.

const block = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``;
const titled = block(
  'diagram',
  JSON.stringify({ format: 1, title: 'Cómo entra tu clave', nodes: [{ id: 'a', label: 'Clave' }] }),
);

describe('a short line of a message with a drawing', () => {
  it('leads with the word and the words around the drawing', () => {
    expect(messageSnippet(`Pasa esto:\n\n${titled}`, 100, 'diagrama')).toBe('Diagrama: Pasa esto');
  });

  it('uses the drawing’s own title when the message is only the drawing', () => {
    expect(messageSnippet(titled, 100, 'diagrama')).toBe('Diagrama: Cómo entra tu clave');
  });

  it('says the word alone for a Mermaid block and for one not yet closed', () => {
    expect(messageSnippet(block('mermaid', 'flowchart LR\n a-->b'))).toBe('Diagram');
    expect(messageSnippet('```diagram\n{ "format": 1, "nodes"')).toBe('Diagram');
  });

  it('leaves another block, and a fence inside one, as they were', () => {
    const code = `\`\`\`\`md\n${titled}\n\`\`\`\``;
    expect(withoutDrawings(code, 'diagrama')).toBe(code);
    expect(withoutDrawings('```js\nlet a\n```', 'diagrama')).toBe('```js\nlet a\n```');
  });

  it('says each drawing where it stood, keeping the words between', () => {
    expect(withoutDrawings(`Uno\n${titled}\nDos\n${block('mermaid', 'pie')}`, 'diagrama')).toBe(
      'Uno\n(diagrama: Cómo entra tu clave)\nDos\n(diagrama)',
    );
  });

  it('reads a long line of spaces after a fence at once', () => {
    const from = performance.now();
    expect(drawingsOf(`\`\`\`${' '.repeat(19_000)}\``)).toEqual([]);
    // It takes no time at all; the pattern it replaced never ended. The rest is room for a loaded runner.
    expect(performance.now() - from).toBeLessThan(3_000);
  });

  it('says which blocks the page shows as source: in a list, or in HTML still open', () => {
    const inside = (text: string) => drawingsOf(text).map((block) => block.inside);
    const indented = titled.replace(/^/gm, '  ');
    expect(inside(`- paso\n\n${indented}`)).toEqual([true]);
    expect(inside(`<details>\n${titled}`)).toEqual([true]);
    expect(inside(`- paso\n\nSigue:\n\n${indented}`)).toEqual([false]);
    expect(inside(`- paso\n${titled}`)).toEqual([false]);
    expect(inside(`<details>\n\n${titled}`)).toEqual([false]);
  });
});
