// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openWriter } from './writer.ts';

// The browser's editing types wherever the focus is: it is used only when the focus is the box.

let edits: string[] = [];
beforeEach(() => {
  edits = [];
  Object.assign(document, {
    execCommand: (command: string, _ui: boolean, value: string) => {
      if (command === 'insertText')
        edits.push(`${(document.activeElement as Element).id}:${value}`);
      return true;
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(document, 'execCommand');
  document.body.textContent = '';
});

const two = () => {
  const box = document.body.appendChild(document.createElement('textarea'));
  box.id = 'box';
  const other = document.body.appendChild(document.createElement('textarea'));
  other.id = 'other';
  return { box, other };
};
const into = (box: HTMLTextAreaElement, change = vi.fn()) =>
  openWriter(
    { field: () => box, here: () => true, same: () => true, change, keep: () => undefined },
    { value: '', start: 0, end: 0 },
  );
const say = [{ text: 'hola', firm: true }];

it('never types into another field: the box takes no focus', () => {
  const { box, other } = two();
  // A box that cannot take the focus (a sheet on its way out is inert).
  box.focus = () => undefined;
  other.focus();
  const change = vi.fn();
  into(box, change).hear(say);
  expect(edits).toEqual([]);
  expect(change).toHaveBeenCalledTimes(1);
  expect(box.value).toBe('hola');
});

it('never takes the focus from a field the person went on to', () => {
  const { box, other } = two();
  const writer = into(box);
  other.focus();
  writer.hear(say);
  expect(edits).toEqual([]);
  expect(box.value).toBe('hola');
  expect(document.activeElement).toBe(other);
});

it('types into the box when the focus was on nothing to write in', () => {
  const { box } = two();
  into(box).hear(say);
  expect(edits).toEqual(['box:hola']);
});
