import type { GuideId } from '../../../src/core/guide.ts';

// What the guide's page asks of the engine, and what it leaves for itself when the person comes back:
// «Mostrarme dónde» names a moment (the engine goes there, waits for its thing and lights it, with
// «Volver a la guía» in place of the usual buttons), and «Volver a la guía» finds the page where it
// was, the moment's node answering once.

type Ask = { id: GuideId };
let asking: Ask | undefined;
const listeners = new Set<() => void>();

export const guideBus = {
  // The page asks to be shown where a moment is.
  show(id: GuideId): void {
    asking = { id };
    for (const fn of [...listeners]) fn();
  },
  // The engine takes what was asked, once.
  take(): Ask | undefined {
    const got = asking;
    asking = undefined;
    return got;
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

// Where the page of the guide stood when the person left it to see a moment.
export type Return = { id: GuideId; scroll: number };
let returning: Return | undefined;

export const guideReturn = {
  keep(at: Return): void {
    returning = at;
  },
  // The page reads it once when it opens again.
  take(): Return | undefined {
    const got = returning;
    returning = undefined;
    return got;
  },
  peek: () => returning,
};
