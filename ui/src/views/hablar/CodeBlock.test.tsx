// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import { CodeBlock, wrapsWell } from './CodeBlock.tsx';

// The code a reply fenced: «Copiar» is always in sight, and what it copies is the text exactly as it
// was written, line breaks and indentation included, whatever way the screen wraps it.

let page: Mounted | undefined;
const written: string[] = [];
beforeEach(() => {
  setLanguage('es');
  written.length = 0;
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: {
      writeText: (text: string) => {
        written.push(text);
        return Promise.resolve();
      },
    },
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const SOURCE = [
  'Eres el trabajador del tablero Cambios.',
  '  1. Lee el item CAM-6 con `otea show CAM-6` y mira las notas de la ronda anterior, que son largas.',
  '  2. Si algo no está claro, pregunta con `otea ask`, no adivines.',
  '',
  'Termina con `otea handoff`.',
].join('\n');

describe('a fenced block', () => {
  it('has a Copiar button in sight that copies the text exactly, line breaks included', async () => {
    page = mount(<CodeBlock text={SOURCE} />);
    const button = page.root.querySelector<HTMLButtonElement>('.hb-ccopy');
    expect(button?.textContent).toContain('Copiar');
    await press(button);
    await settle();
    expect(written).toEqual([SOURCE]);
    expect(page.root.querySelector('.hb-ccopy')?.textContent).toContain('Copiado');
  });

  it('draws the text itself, never the button, in the pre', () => {
    page = mount(<CodeBlock text={SOURCE} />);
    expect(page.root.querySelector('pre')?.textContent).toBe(SOURCE);
  });

  it('wraps prose, and keeps the width of a diff or a table', () => {
    expect(wrapsWell(SOURCE)).toBe(true);
    expect(wrapsWell('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b')).toBe(false);
    expect(wrapsWell('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(false);
    page = mount(<CodeBlock text={'| a | b |\n|---|---|\n| 1 | 2 |'} />);
    expect(page.root.querySelector('.hb-codebox')?.hasAttribute('data-scroll')).toBe(true);
  });
});
