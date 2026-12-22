import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { problemWithNotes, takeNotes } from '../../.github/scripts/check-whats-new.mjs';
import { LIMITS, readNotes } from './whats-new.ts';

const FOLDER = join(import.meta.dirname, '..', '..', 'whats-new');

const good = () => ({
  version: '0.12.0',
  date: '2026-12-20',
  en: { title: 'T', news: [{ title: 'A', text: 'A sentence.' }], fixes: ['One line.'] },
  es: { title: 'T', news: [{ title: 'A', text: 'Una frase.' }], fixes: [] },
});
const read = (value: unknown, expected?: string) => readNotes(JSON.stringify(value), expected);

describe('the text of a version (whats-new/<version>.json)', () => {
  it('every file in the repository fits the shape and is named for its version', () => {
    const files = readdirSync(FOLDER).filter((name) => name.endsWith('.json'));
    expect(files).toContain('0.11.0.json');
    for (const name of files) {
      const result = readNotes(readFileSync(join(FOLDER, name), 'utf8'), name.slice(0, -5));
      expect(result, name).toMatchObject({ ok: true });
    }
  });

  it('reads a good text as it is', () => {
    expect(read(good(), '0.12.0')).toMatchObject({ ok: true, notes: { version: '0.12.0' } });
  });

  it('refuses what is not the fixed shape, with the reason', () => {
    const tooMany = good();
    tooMany.en.news = Array.from({ length: LIMITS.news + 1 }, () => ({ title: 'A', text: 'B' }));
    const noNews = good();
    noNews.es.news = [];
    const extra = { ...good(), html: '<p>hi</p>' };
    const long = good();
    long.en.news[0] = { title: 'A', text: 'x'.repeat(LIMITS.newsText + 1) };
    const badDay = { ...good(), date: '2026-13-40' };
    for (const [value, reason] of [
      [tooMany, 'en.news'],
      [noNews, 'es.news'],
      [extra, 'exactly'],
      [long, 'en.news[0].text'],
      [badDay, 'date'],
    ] as const) {
      const result = read(value);
      expect(result.ok).toBe(false);
      expect(result.ok ? '' : result.reason).toContain(reason);
    }
  });

  it('is never HTML: markup and control characters are refused, not cleaned', () => {
    for (const hostile of ['<img src=x onerror=alert(1)>', 'a <b>bold</b> move', 'line\nbreak']) {
      const text = good();
      text.en.fixes = [hostile];
      expect(read(text)).toMatchObject({ ok: false });
    }
  });

  it('refuses a text of another version, a broken file and a huge one', () => {
    expect(read(good(), '0.13.0')).toMatchObject({ ok: false });
    expect(readNotes('{"version":')).toMatchObject({ ok: false, reason: 'not JSON' });
    expect(readNotes('[]')).toMatchObject({ ok: false });
    expect(readNotes(undefined)).toMatchObject({ ok: false });
    expect(readNotes(' '.repeat(LIMITS.bytes + 1))).toMatchObject({ ok: false });
  });
});

describe('the release check', () => {
  const folder = (files: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), 'otea-whats-new-'));
    mkdirSync(join(root, 'whats-new'));
    for (const [name, body] of Object.entries(files))
      writeFileSync(join(root, 'whats-new', name), body);
    return root;
  };

  it('fails, saying what to write, while the version has no text', () => {
    const root = folder({ '0.11.0.json': JSON.stringify({ ...good(), version: '0.11.0' }) });
    try {
      expect(problemWithNotes('0.12.0', root)).toMatch(/whats-new\/0\.12\.0\.json is missing/);
      expect(problemWithNotes('0.11.0', root)).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  // The text lands on main after the release branch was made: the branch has no such file, main does.
  it('reads the text from origin/main when the branch does not have it yet', () => {
    const root = mkdtempSync(join(tmpdir(), 'otea-whats-new-git-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    try {
      git('init', '-q', '-b', 'main');
      git('config', 'user.email', 't@example.test');
      git('config', 'user.name', 't');
      mkdirSync(join(root, 'whats-new'));
      writeFileSync(join(root, 'whats-new', '0.12.0.json'), JSON.stringify(good()));
      git('add', '.');
      git('commit', '-q', '-m', 'docs: the text');
      git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      // The release branch: made before, without the file.
      git('checkout', '-q', '--orphan', 'release-please--branches--main');
      git('rm', '-rfq', '.');
      expect(problemWithNotes('0.12.0', root)).toBeUndefined();
      // The tests of the release branch read the file from the checkout: it is put there, once.
      expect(takeNotes('0.12.0', root)).toBe(true);
      expect(readFileSync(join(root, 'whats-new', '0.12.0.json'), 'utf8')).toBe(
        JSON.stringify(good()),
      );
      expect(takeNotes('0.12.0', root)).toBe(false);
      expect(takeNotes('0.13.0', root)).toBe(false);
      rmSync(join(root, 'whats-new'), { recursive: true });
      // Main has no text for another version: still a failure, said as missing «here and on main».
      expect(problemWithNotes('0.13.0', root)).toMatch(/missing, here and on main/);
      // A text on main of the wrong shape fails as that.
      git('checkout', '-q', 'main');
      writeFileSync(
        join(root, 'whats-new', '0.14.0.json'),
        JSON.stringify({ ...good(), version: '0.14.0', date: 'x' }),
      );
      git('add', '.');
      git('commit', '-q', '-m', 'docs: a bad text');
      git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      git('checkout', '-q', '--orphan', 'other');
      git('rm', '-rfq', '.');
      expect(problemWithNotes('0.14.0', root)).toMatch(/not right: date/);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('needs no text for a pre-release tag, and the command passes on it', () => {
    const root = folder({});
    try {
      expect(problemWithNotes('0.12.0-rc.1', root)).toBeUndefined();
      const script = join(import.meta.dirname, '..', '..', '.github', 'scripts');
      expect(() =>
        execFileSync('node', [join(script, 'check-whats-new.mjs'), '0.12.0-rc.1', root], {
          stdio: 'pipe',
        }),
      ).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('fails a text of the wrong shape, as the command does', () => {
    const root = folder({ '0.12.0.json': JSON.stringify({ ...good(), date: 'soon' }) });
    try {
      expect(problemWithNotes('0.12.0', root)).toMatch(/not right: date/);
      const script = join(import.meta.dirname, '..', '..', '.github', 'scripts');
      expect(() =>
        execFileSync('node', [join(script, 'check-whats-new.mjs'), '0.12.0', root], {
          stdio: 'pipe',
        }),
      ).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});
