import { describe, expect, it } from 'vitest';
import { fetchNotes, notesUrl } from './notes-fetch.ts';
import { terminalVersion, versionIn } from './terminal.ts';
import { LIMITS, olderThan } from './whats-new.ts';

const good = (version: string) =>
  JSON.stringify({
    version,
    date: '2026-12-20',
    en: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: [] },
    es: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: [] },
  });
const answer = (body: string | ReadableStream, init?: ResponseInit) => async () =>
  new Response(body, init);

describe('the words fetched from a release', () => {
  it('asks for the file of that version in the release of that version, and reads it', async () => {
    let asked = '';
    const read = await fetchNotes(async (url) => {
      asked = url;
      return new Response(good('0.12.0'));
    }, '0.12.0');
    expect(asked).toBe(notesUrl('0.12.0'));
    expect(asked).toBe('https://github.com/otea-dev/otea/releases/download/v0.12.0/whats-new.json');
    expect(read).toMatchObject({ ok: true });
  });

  it('never builds an address from something that is not a version', async () => {
    let asked = false;
    const read = await fetchNotes(async () => {
      asked = true;
      return new Response('');
    }, '../../x');
    expect(read.ok).toBe(false);
    expect(asked).toBe(false);
  });

  it('says «not there» for an error, a hostile text, another version and a huge body', async () => {
    const hostile = good('0.12.0').replace('"B."', '"<script>alert(1)</script>"');
    const huge = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('x'.repeat(LIMITS.bytes + 10)));
        c.close();
      },
    });
    for (const fetchIt of [
      answer('', { status: 404 }),
      answer(hostile),
      answer(good('0.13.0')),
      answer(huge),
      answer('not json'),
      async () => {
        throw new Error('offline');
      },
    ]) {
      expect((await fetchNotes(fetchIt, '0.12.0')).ok).toBe(false);
    }
  });
});

describe("the terminal's otea", () => {
  it('is known only from a version answer, and unknown otherwise', async () => {
    const found = () => '/usr/bin/otea';
    expect(await terminalVersion(async () => '0.10.0\n', found)).toBe('0.10.0');
    expect(await terminalVersion(async () => 'otea: command not found', found)).toBeUndefined();
    expect(await terminalVersion(async () => '', found)).toBeUndefined();
    expect(
      await terminalVersion(async () => {
        throw new Error('ENOENT');
      }, found),
    ).toBeUndefined();
    // No otea on the PATH: nothing is run, nothing is said.
    expect(
      await terminalVersion(
        async () => '0.10.0',
        () => undefined,
      ),
    ).toBeUndefined();
    expect(versionIn('0.11.0 extra')).toBeUndefined();
  });

  it('compares versions as numbers', () => {
    expect(olderThan('0.9.0', '0.11.0')).toBe(true);
    expect(olderThan('0.11.0', '0.11.0')).toBe(false);
    expect(olderThan('0.12.0', '0.11.9')).toBe(false);
  });
});
