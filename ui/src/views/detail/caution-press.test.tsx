// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '../../test-dom.tsx';
import { ARM_GUARD_MS, type Caution, useCaution } from './caution.ts';
import type { MoveChoice } from './moves.ts';

// The second press of a held move (Aprobar with files not seen, notes not sent or a group short) is a
// deliberate one: not the second click of a double-click, not a held Enter, not a press so soon after
// the question that nobody could have read it. A press that goes through clears the question (a
// server's refusal must not leave Aprobar armed), and the sentence is read afresh at every press.

const approve = { move: { to: 'sanimate' } } as MoveChoice;
const back = { move: { to: 'sconcept' } } as MoveChoice;
let now = 0;
let out: { current: Caution | null };
let line: string | null;

let bump: () => void = () => undefined;

let rekey: (k: string) => void = () => undefined;

function Probe({ first }: { first: string }) {
  const [, tick] = useState(0);
  const [k, setKey] = useState(first);
  rekey = setKey;
  bump = () => tick((n) => n + 1);
  out.current = useCaution(k, () => line);
  return null;
}

const draw = (k = 'CRI-1:a') => {
  const page = mount(<Probe first={k} />);
  return page;
};
const press = (choice = approve, how?: { detail?: number; held?: boolean }) => {
  let result: string | null = 'unset';
  act(() => {
    result = (out.current as Caution).press(choice, how);
  });
  return result;
};
const later = (ms: number) => {
  now += ms;
  vi.setSystemTime(now);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  now = Date.UTC(2026, 11, 21, 12);
  vi.setSystemTime(now);
  out = { current: null };
  line = 'You did not review 1 of 1 file';
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the second press of a held move', () => {
  it('asks at the first press and approves at a deliberate second one', () => {
    draw();
    expect(press()).toBe(line);
    expect(out.current?.line).toBe(line);
    later(ARM_GUARD_MS + 100);
    expect(press()).toBeNull();
  });

  it('ignores a press so soon after the question that it could not have been read', () => {
    draw();
    press();
    later(ARM_GUARD_MS - 100);
    expect(press()).toBe(line);
    // Still asking: the question stands, and a press after the guard approves.
    expect(out.current?.line).toBe(line);
    later(200);
    expect(press()).toBeNull();
  });

  it('ignores the second click of a double-click and a held key, whatever the time', () => {
    draw();
    press();
    later(ARM_GUARD_MS + 500);
    expect(press(approve, { detail: 2 })).toBe(line);
    expect(press(approve, { held: true })).toBe(line);
    expect(press(approve, { detail: 1 })).toBeNull();
  });

  it('clears the question once a press goes through, so a refusal leaves nothing armed', () => {
    draw();
    press();
    later(ARM_GUARD_MS + 100);
    expect(press()).toBeNull();
    expect(out.current?.line).toBe('');
    // The move was refused by the server: the next press asks again instead of going through.
    later(ARM_GUARD_MS + 100);
    expect(press()).toBe(line);
  });

  it('lets through the page’s own button right after the reader’s second press', () => {
    draw();
    press();
    later(ARM_GUARD_MS + 100);
    expect(press()).toBeNull();
    // The reader presses the page's button for it: that one is the same press, not a new question.
    act(() => (out.current as Caution).letThrough(approve.move.to));
    expect(press()).toBeNull();
    expect(press()).toBe(line);
  });

  it('reads the sentence afresh: when what it says changed, the old question is forgotten', () => {
    draw();
    press();
    expect(out.current?.line).toBe(line);
    // A file was opened meanwhile: the sentence is no longer the one asked, and nothing stays armed.
    line = 'You did not review 0 of 1 file';
    act(() => bump());
    expect(out.current?.line).toBe('');
    later(ARM_GUARD_MS + 100);
    // The next press asks the sentence that stands now, never approves on the old one.
    expect(press()).toBe(line);
    expect(out.current?.line).toBe(line);
  });

  it('forgets a question that no longer has anything to ask', () => {
    draw();
    press();
    line = null;
    act(() => bump());
    expect(out.current?.line).toBe('');
    later(ARM_GUARD_MS + 100);
    expect(press()).toBeNull();
  });

  it('forgets the question when another move is pressed in between', () => {
    draw();
    press();
    later(ARM_GUARD_MS + 100);
    press(back);
    later(ARM_GUARD_MS + 100);
    expect(press()).toBe(line);
  });

  it('forgets the question when the item changed between the presses', () => {
    draw('CRI-1:a');
    press();
    later(ARM_GUARD_MS + 100);
    // The same mount, the same sentence: only the item as it stands is another.
    act(() => rekey('CRI-1:b'));
    expect(out.current?.line).toBe('');
    expect(press()).toBe(line);
    expect(out.current?.line).toBe(line);
  });
});
