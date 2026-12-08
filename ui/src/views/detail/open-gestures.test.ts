// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { notesParts } from './notes-parts.ts';
import { openParts } from './open-parts.ts';

const rect = (top: number, height = 0) =>
  ({ top, height, left: 0, width: 100, bottom: top + height, right: 100 }) as DOMRect;

// A sheet with its notes form open and a block below it, laid out by hand (happy-dom has no layout).
function sheetWithNotes(detailsTop: number) {
  document.body.innerHTML = `<div class="sheet-in"><div class="d-details"></div>
    <div class="notes"><i class="nline"></i><div class="nsurf"></div><span data-i></span><span data-i></span></div></div>`;
  const node = document.querySelector<HTMLElement>('.notes') as HTMLElement;
  const details = document.querySelector<HTMLElement>('.d-details') as HTMLElement;
  node.getBoundingClientRect = () => rect(100, 150);
  details.getBoundingClientRect = () => rect(detailsTop, 40);
  return { node, details };
}
const below = (parts: ReturnType<typeof notesParts>, details: Element) =>
  parts.find((p) => p.el === details)?.from.transform;

describe('the notes form opens as the app opens it', () => {
  it('moves what is below from where it sat before the form came in', () => {
    const { node, details } = sheetWithNotes(300);
    expect(below(notesParts(node, null, 220), details)).toBe('translateY(-80px)');
  });

  it('moves it by the form’s own height when it is not known where it sat', () => {
    const { node, details } = sheetWithNotes(300);
    expect(below(notesParts(node, null, null), details)).toBe('translateY(-172px)');
  });

  it('inks its line from the centre of the button that was pressed', () => {
    const { node } = sheetWithNotes(300);
    const button = document.createElement('button');
    button.getBoundingClientRect = () => ({ ...rect(0, 20), left: 40, width: 60 }) as DOMRect;
    notesParts(node, button, null);
    expect(node.querySelector<HTMLElement>('.nline')?.style.transformOrigin).toBe('70px 0');
  });
});

describe('the sheet opens as the app opens it', () => {
  const sheet = () => {
    document.body.innerHTML =
      '<article class="sheet"><div class="sheet-in"><i data-c></i><i data-c></i></div><div class="sheet-in sheet-old"><i data-c></i></div></article><div class="divider"><i class="dl"></i></div>';
    return {
      sheet: document.querySelector<HTMLElement>('.sheet') as HTMLElement,
      divider: document.querySelector<HTMLElement>('.divider') as HTMLElement,
    };
  };

  it('beside the list: the divider draws down, the sheet slides in, the content of the new page resolves', () => {
    const { sheet: s, divider } = sheet();
    const { frame, inner } = openParts(s, divider, { phone: false, mainHeight: 900 });
    expect(frame.map((p) => p.el)).toEqual([divider.querySelector('.dl'), s, s]);
    // two parts for each of the two blocks of the page that comes in, none for the one that leaves
    expect(inner).toHaveLength(4);
  });

  it('on the phone: the page slides in and the view moves away under it', () => {
    const { sheet: s, divider } = sheet();
    const view = document.createElement('div');
    const { frame } = openParts(s, divider, { phone: true, view });
    expect(frame.find((p) => p.el === view)?.to.transform).toBe('translateX(-24%)');
  });
});
