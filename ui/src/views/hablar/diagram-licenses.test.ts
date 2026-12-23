import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

type Lock = {
  packages: Record<string, { license?: string; dependencies?: Record<string, string> }>;
};

const PERMISSIVE = /^(MIT|ISC|0BSD|BSD-[23]-Clause|Apache-2\.0|Unlicense)$/;
// Its package.json names none; its license file is the MIT License.
const IN_ITS_FILE = ['node_modules/khroma'];

// The page ships the diagram library with all it brings, and Otea is also sold under a commercial
// license, which no copyleft code can go into. Mermaid 12 brings elkjs (EPL-2.0 or GPL-3.0).
it('the diagram library brings nothing under a copyleft license', () => {
  const { packages } = JSON.parse(
    readFileSync(new URL('../../../../package-lock.json', import.meta.url), 'utf8'),
  ) as Lock;
  // As npm looks for it: beside the package that asks, then outwards.
  const found = (from: string, name: string): string => {
    for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/node_modules/')))) {
      const path = `${at ? `${at}/` : ''}node_modules/${name}`;
      if (packages[path]) return path;
      if (!at) throw new Error(`${name}, which ${from} asks for, is not in the lockfile`);
    }
  };
  const brought = new Set<string>();
  const walk = (path: string) => {
    if (brought.has(path)) return;
    brought.add(path);
    for (const name of Object.keys(packages[path]?.dependencies ?? {})) walk(found(path, name));
  };
  walk('node_modules/mermaid');

  const permissive = (license = '') =>
    license
      .replace(/^\(|\)$/g, '')
      .split(' OR ')
      .some((each) => PERMISSIVE.test(each));
  const refused = [...brought].filter(
    (path) => !permissive(packages[path]?.license) && !IN_ITS_FILE.includes(path),
  );
  expect(brought.size).toBeGreaterThan(20);
  expect(refused.map((path) => `${path} ${packages[path]?.license}`)).toEqual([]);
});
