// The few things asked of the browser: saving a file, the clipboard, the theme, the window's width.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { grow } from '../../../scripts/theme-circle.ts';
import type { Theme } from '../export/palette.ts';
import { say } from '../seams/lang.ts';

export function save(blob: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

// A file name from the diagram's title: letters and digits, the accents dropped.
export const slug = (title: string): string =>
  title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || say('diagrama', 'diagram');

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // A page opened from disk may not be given the clipboard: the old way.
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const done = document.execCommand('copy');
    field.remove();
    return done;
  }
}

export const storage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

// Whether these boxes are whole on screen, clear of the margins the controls take.
export const inSight = (
  ids: readonly string[],
  room: { top: number; right: number; bottom: number; left: number },
): boolean =>
  ids.every((id) => {
    // Ids are letters, digits and underscores: safe inside a selector.
    const r = document.querySelector(`.dl-box[data-id="${id}"]`)?.getBoundingClientRect();
    return (
      !!r &&
      r.left >= room.left &&
      r.top >= room.top &&
      r.right <= window.innerWidth - room.right &&
      r.bottom <= window.innerHeight - room.bottom
    );
  });

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', changed);
      return () => list.removeEventListener('change', changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

// The site's own key (the landing and the docs), so the person chooses once for all of them.
const THEME = 'starlight-theme';

const chosenTheme = (): Theme | undefined => {
  const said = storage()?.getItem(THEME);
  return said === 'light' || said === 'dark' ? said : undefined;
};

// The system's, until the person chooses.
export function useTheme(): [Theme, (from: Element) => void] {
  const dark = useMedia('(prefers-color-scheme: dark)');
  const [chosen, setChosen] = useState(chosenTheme);
  // Chosen meanwhile on another page of the site: read again on the way back, or from another tab.
  useEffect(() => {
    const again = () => setChosen(chosenTheme());
    window.addEventListener('pageshow', again);
    window.addEventListener('storage', again);
    return () => {
      window.removeEventListener('pageshow', again);
      window.removeEventListener('storage', again);
    };
  }, []);
  const theme = chosen ?? (dark ? 'dark' : 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const turning = useRef(false);
  const toggle = (from: Element) => {
    if (turning.current) return;
    turning.current = true;
    const next = theme === 'dark' ? 'light' : 'dark';
    grow(() => {
      document.documentElement.dataset.theme = next;
      flushSync(() => setChosen(next));
    }, from).finally(() => {
      turning.current = false;
    });
    try {
      storage()?.setItem(THEME, next);
    } catch {
      // A full or closed storage keeps the choice for this visit only.
    }
  };
  return [theme, toggle];
}
