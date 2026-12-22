// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeWords } from './write.ts';

// The browser's editing types wherever the focus is: it is used only when the focus is the box.

let edits: string[] = [];
beforeEach(() => {
  edits = [];
  Object.assign(document, {
    execCommand: (_command: string, _ui: boolean, value: string) => {
      edits.push(`${(document.activeElement as HTMLElement).id}:${value}`);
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

it('never types into another field: the box takes no focus', () => {
  const { box, other } = two();
  // A box that cannot take the focus (a sheet on its way out is inert).
  box.focus = () => undefined;
  other.focus();
  const change = vi.fn();
  writeWords(box, change, { start: 0, end: 0 }, 'hola');
  expect(edits).toEqual([]);
  expect(change).toHaveBeenCalledTimes(1);
});

it('never takes the focus from a field the person went on to', () => {
  const { box, other } = two();
  other.focus();
  const change = vi.fn();
  writeWords(box, change, { start: 0, end: 0 }, 'hola');
  expect(edits).toEqual([]);
  expect(change).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(other);
});

it('types into the box when the focus was on nothing to write in', () => {
  const { box } = two();
  writeWords(box, vi.fn(), { start: 0, end: 0 }, 'hola');
  expect(edits).toEqual(['box:hola']);
});
