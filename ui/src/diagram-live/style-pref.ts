// How the person likes their diagrams, asked once and kept. Here it is kept by the browser; as a
// preference of the person it belongs on the server beside the guide's (machine.db), so that
// `otea next` can tell the agent.

import { useSyncExternalStore } from 'react';
import { DEFAULT_STYLE, type Style } from './looks.ts';

export const STYLE_KEY = 'otea.diagramStyle';

const listeners = new Set<() => void>();
let held: { raw: string | null; style: Style | undefined } | undefined;

function read(): Style | undefined {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STYLE_KEY);
  } catch {
    // Site data blocked: nothing kept.
  }
  if (held && held.raw === raw) return held.style;
  let style: Style | undefined;
  try {
    const said = raw ? (JSON.parse(raw) as Partial<Style>) : undefined;
    if (said)
      style = {
        colour: said.colour !== false,
        kinds: said.kinds !== false,
        icons: said.icons !== false,
      };
  } catch {
    // Not ours: as if nothing was said.
  }
  held = { raw, style };
  return style;
}

export function keepStyle(style: Style | undefined): void {
  try {
    if (style) window.localStorage.setItem(STYLE_KEY, JSON.stringify(style));
    else window.localStorage.removeItem(STYLE_KEY);
  } catch {
    // Holds for this visit only.
    held = { raw: null, style };
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

// What the person said they like, or nothing when they were never asked.
export const usePreferredStyle = (): Style | undefined =>
  useSyncExternalStore(subscribe, read, () => undefined);

export const useStyle = (): Style => usePreferredStyle() ?? DEFAULT_STYLE;
