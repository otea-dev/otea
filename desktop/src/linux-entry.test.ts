import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addEntry,
  ENTRY_MARK,
  type EntryContext,
  entryPaths,
  execArg,
  followEntry,
  inspectEntry,
  removeEntry,
  wmClassOf,
} from './linux-entry.ts';

let root: string;
let home: string;
let system: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'otea-entry-'));
  home = join(root, 'home');
  system = join(root, 'usr-share');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(system, 'applications'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ICON = Buffer.from('png-bytes');
const ctx = (extra: Partial<EntryContext> = {}): EntryContext => ({
  platform: 'linux',
  appImage: '/home/luis/Apps/Otea-0.15.3-x86_64.AppImage',
  chromeDesktop: 'otea.desktop',
  home,
  xdgDataDirs: system,
  ...extra,
});
const pathsOf = (c: EntryContext) => entryPaths(c, 'otea');

describe('the window class', () => {
  it('is what Electron set for the window, less .desktop, and only a plain name', () => {
    expect(wmClassOf('otea.desktop')).toBe('otea');
    expect(wmClassOf('dev.otea.desktop')).toBe('dev.otea');
    expect(wmClassOf(undefined)).toBeUndefined();
    expect(wmClassOf('')).toBeUndefined();
    expect(wmClassOf('a b.desktop')).toBeUndefined();
    expect(wmClassOf('../x.desktop')).toBeUndefined();
    expect(wmClassOf('a\nExec=rm.desktop')).toBeUndefined();
  });
});

describe('Exec quoting (Desktop Entry specification)', () => {
  it('quotes the path, and escapes what the quoting and the string rules reserve', () => {
    expect(execArg('/home/a/Otea.AppImage')).toBe('"/home/a/Otea.AppImage"');
    expect(execArg('/home/a b/Otea.AppImage')).toBe('"/home/a b/Otea.AppImage"');
    // `"`, backtick and `$` take a backslash for the quoting rule, itself doubled by the string rule.
    expect(execArg('/a"b')).toBe('"/a\\\\"b"');
    expect(execArg('/a$b')).toBe('"/a\\\\$b"');
    expect(execArg('/a`b')).toBe('"/a\\\\`b"');
    // A literal backslash is four, a percent sign is no field code.
    expect(execArg('/a\\b')).toBe('"/a\\\\\\\\b"');
    expect(execArg('/100%/o')).toBe('"/100%%/o"');
  });
});

describe('adding the entry', () => {
  it('writes the entry and its icon, on the real file and the window’s class', () => {
    const c = ctx();
    expect(inspectEntry(c)).toEqual({ kind: 'absent' });
    expect(addEntry(c, ICON, 'words')).toEqual({ ok: true, state: { kind: 'present' } });
    const { entry, icon } = pathsOf(c);
    expect(entry).toBe(join(home, '.local', 'share', 'applications', 'otea.desktop'));
    const text = readFileSync(entry, 'utf8').split('\n');
    expect(text).toContain('Exec="/home/luis/Apps/Otea-0.15.3-x86_64.AppImage"');
    expect(text).toContain('StartupWMClass=otea');
    expect(text).toContain(`Icon=${icon}`);
    expect(text).toContain(ENTRY_MARK);
    expect(readFileSync(icon)).toEqual(ICON);
  });

  it('is offered only to a running AppImage on Linux that knows its window class', () => {
    for (const c of [
      ctx({ platform: 'win32' }),
      ctx({ platform: 'darwin' }),
      ctx({ appImage: undefined }),
      ctx({ appImage: 'relative/Otea.AppImage' }),
      ctx({ appImage: '/tmp/a\nExec=evil' }),
      ctx({ chromeDesktop: undefined }),
    ]) {
      expect(inspectEntry(c)).toEqual({ kind: 'unavailable' });
      expect(addEntry(c, ICON, 'x')).toEqual({ ok: false, reason: 'unavailable' });
    }
    expect(existsSync(join(home, '.local'))).toBe(false);
  });

  it('never goes over an entry that is not Otea’s, in the person’s folder or the system’s', () => {
    const c = ctx();
    const { entry } = pathsOf(c);
    mkdirSync(join(entry, '..'), { recursive: true });
    writeFileSync(entry, '[Desktop Entry]\nName=Mine\nExec=/bin/true\n');
    expect(inspectEntry(c)).toEqual({ kind: 'foreign' });
    expect(addEntry(c, ICON, 'x')).toEqual({ ok: false, reason: 'foreign' });
    expect(readFileSync(entry, 'utf8')).toContain('Name=Mine');
    expect(removeEntry(c)).toEqual({ ok: false, reason: 'foreign' });
    expect(readFileSync(entry, 'utf8')).toContain('Name=Mine');

    rmSync(entry);
    writeFileSync(join(system, 'applications', 'otea.desktop'), '[Desktop Entry]\nName=Pkg\n');
    expect(inspectEntry(c)).toEqual({ kind: 'foreign' });
    expect(addEntry(c, ICON, 'x').ok).toBe(false);
    expect(existsSync(entry)).toBe(false);
  });

  it('keeps to the data home the person set', () => {
    const c = ctx({ xdgDataHome: join(root, 'data') });
    expect(addEntry(c, ICON, 'x').ok).toBe(true);
    expect(existsSync(join(root, 'data', 'applications', 'otea.desktop'))).toBe(true);
    expect(existsSync(join(home, '.local'))).toBe(false);
  });
});

describe('taking it out', () => {
  it('removes Otea’s entry and its own icon, and nothing beside them', () => {
    const c = ctx();
    const { entry, icon } = pathsOf(c);
    addEntry(c, ICON, 'x');
    const other = join(entry, '..', 'other.desktop');
    const otherIcon = join(icon, '..', 'otea.png');
    writeFileSync(other, '[Desktop Entry]\nName=Other\n');
    writeFileSync(otherIcon, 'theirs');
    expect(removeEntry(c)).toEqual({ ok: true, state: { kind: 'absent' } });
    expect(existsSync(entry)).toBe(false);
    expect(existsSync(icon)).toBe(false);
    expect(existsSync(other)).toBe(true);
    expect(readFileSync(otherIcon, 'utf8')).toBe('theirs');
  });

  it('does not delete an icon the entry does not name', () => {
    const c = ctx();
    const { entry, icon } = pathsOf(c);
    addEntry(c, ICON, 'x');
    writeFileSync(
      entry,
      `${readFileSync(entry, 'utf8').replace(`Icon=${icon}`, 'Icon=/else/where.png')}`,
    );
    removeEntry(c);
    expect(existsSync(entry)).toBe(false);
    expect(existsSync(icon)).toBe(true);
  });

  it('says nothing was there when there is nothing', () => {
    expect(removeEntry(ctx())).toEqual({ ok: true, state: { kind: 'absent' } });
  });
});

describe('following the file', () => {
  it('points Otea’s entry at the new file after an update names it differently', () => {
    const before = ctx({ appImage: '/home/luis/Apps/Otea-0.15.3-x86_64.AppImage' });
    addEntry(before, ICON, 'x');
    const after = ctx({ appImage: '/home/luis/Apps/Otea-0.15.4-x86_64.AppImage' });
    expect(inspectEntry(after)).toEqual({ kind: 'stale' });
    expect(followEntry(after, ICON, 'x')).toBe(true);
    expect(inspectEntry(after)).toEqual({ kind: 'present' });
    expect(readFileSync(pathsOf(after).entry, 'utf8')).toContain('Otea-0.15.4-x86_64.AppImage"');
    expect(followEntry(after, ICON, 'x')).toBe(false);
  });

  it('writes nothing where the person has no entry or has one that is not Otea’s', () => {
    expect(followEntry(ctx(), ICON, 'x')).toBe(false);
    expect(existsSync(join(home, '.local'))).toBe(false);
    const { entry } = pathsOf(ctx());
    mkdirSync(join(entry, '..'), { recursive: true });
    writeFileSync(entry, '[Desktop Entry]\nName=Mine\nExec=/bin/true\n');
    expect(followEntry(ctx(), ICON, 'x')).toBe(false);
    expect(readFileSync(entry, 'utf8')).toContain('Name=Mine');
  });

  it('keeps a file with a quote or a percent sign in its name working', () => {
    const c = ctx({ appImage: '/home/luis/My "Apps"/100%/Otea.AppImage' });
    addEntry(c, ICON, 'x');
    expect(inspectEntry(c)).toEqual({ kind: 'present' });
  });
});
