import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cutPlace } from './terminal-real.ts';

const WIN = process.platform === 'win32';
const sep = WIN ? ';' : ':';
const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

// A prefix as npm lays it out, with a package folder holding `pkg` (a package.json text, or none).
function prefix(pkg?: string | null) {
  const root = mkdtempSync(join(tmpdir(), 'otea-cut-'));
  roots.push(root);
  const commands = WIN ? root : join(root, 'bin');
  mkdirSync(commands, { recursive: true });
  const folder = WIN
    ? join(root, 'node_modules', '@otea', 'cli')
    : join(root, 'lib', 'node_modules', '@otea', 'cli');
  if (pkg !== undefined) {
    mkdirSync(folder, { recursive: true });
    if (pkg !== null) writeFileSync(join(folder, 'package.json'), pkg);
  }
  return { root, commands, folder };
}
const ours = JSON.stringify({
  name: '@otea/cli',
  repository: { url: 'git+https://github.com/otea-dev/otea.git' },
});

describe('where an install cut half way is looked for', () => {
  it('is a prefix the PATH leads to, with no package folder at all (npm took it away)', () => {
    const p = prefix();
    expect(cutPlace(p.root, p.commands, process.platform)).toBe(true);
  });

  it('is one whose package folder is ours, or has no readable package.json (a cut leaves that)', () => {
    const a = prefix(ours);
    expect(cutPlace(a.root, a.commands, process.platform)).toBe(true);
    const b = prefix(null);
    expect(cutPlace(b.root, b.commands, process.platform)).toBe(true);
    const c = prefix('{ half');
    expect(cutPlace(c.root, c.commands, process.platform)).toBe(true);
  });

  it('is not a prefix the PATH does not lead to, or one given only as a relative entry', () => {
    const p = prefix();
    expect(cutPlace(p.root, undefined, process.platform)).toBe(false);
    expect(cutPlace(p.root, ['', '.', 'bin', 'relative'].join(sep), process.platform)).toBe(false);
    expect(cutPlace(p.root, join(tmpdir(), 'elsewhere'), process.platform)).toBe(false);
  });

  it("is not a package that is another's (another repository or name), nor a link to a checkout", () => {
    const fork = prefix(
      JSON.stringify({
        name: '@otea/cli',
        repository: { url: 'https://github.com/acme/otea.git' },
      }),
    );
    expect(cutPlace(fork.root, fork.commands, process.platform)).toBe(false);
    const other = prefix(JSON.stringify({ name: '@someone/cli' }));
    expect(cutPlace(other.root, other.commands, process.platform)).toBe(false);
    const linked = prefix();
    const checkout = mkdtempSync(join(tmpdir(), 'otea-cut-checkout-'));
    roots.push(checkout);
    mkdirSync(join(linked.folder, '..'), { recursive: true });
    symlinkSync(checkout, linked.folder, 'junction');
    expect(cutPlace(linked.root, linked.commands, process.platform)).toBe(false);
  });

  it('knows the PATH entry by any case and with quotes, as Windows writes them', () => {
    const p = prefix();
    if (WIN) {
      expect(cutPlace(p.root, `"${p.commands.toUpperCase()}"`, 'win32')).toBe(true);
    }
  });
});
