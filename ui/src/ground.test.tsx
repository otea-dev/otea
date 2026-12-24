// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AppTestProvider } from './app/context.tsx';
import { applyGround } from './ground.ts';
import { setLanguage } from './i18n/i18n.ts';
import { QuickPrefs } from './shell/Preferences.tsx';
import { testApp } from './shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press } from './test-dom.tsx';

let page: Mounted | undefined;
const root = document.documentElement;

beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  localStorage.clear();
  applyGround();
});

it('is dotted until the person chooses Plain, and this browser keeps the choice', async () => {
  applyGround();
  expect(root.dataset.ground).toBeUndefined();
  page = mount(
    <AppTestProvider value={testApp()}>
      <QuickPrefs whole />
    </AppTestProvider>,
  );
  await press(buttonNamed(page.root, 'Plain'));
  expect(root.dataset.ground).toBe('plain');
  // the next time the page opens
  delete root.dataset.ground;
  applyGround();
  expect(root.dataset.ground).toBe('plain');
  await press(buttonNamed(page.root, 'Dotted'));
  expect(root.dataset.ground).toBeUndefined();
});

it('reaches every dotted ground: none draws its dots past the choice', () => {
  const past: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.css'))
        for (const pattern of readFileSync(path, 'utf8').match(/radial-gradient\([^;]*/g) ?? [])
          if (/var\(--dot\)/.test(pattern) && !pattern.includes('--ground-dot')) past.push(path);
    }
  };
  walk(import.meta.dirname);
  expect(past).toEqual([]);
});
