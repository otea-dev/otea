import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { forgetGuide, guidePrintedAt, noteGuidePrinted } from './guide-told.ts';

// The short `otea board` is only for the session the guide was printed to: the same process, started
// at the same time. A process id handed out again, another session under the name, or one Otea cannot
// tell, gets the guide whole.
describe('which session was given the guide', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'otea-guide-told-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const session = { pid: 4242, started: 1_000_000 };
  const at = '2026-12-28T10:12:00.000Z';

  it('is that process under that name, and no other', () => {
    noteGuidePrinted(dir, 'quill', session, at);

    expect(guidePrintedAt(dir, 'quill', session)).toBe(at);
    expect(guidePrintedAt(dir, 'quill', { ...session, started: 1_001_000 })).toBe(at);
    expect(guidePrintedAt(dir, 'quill', { pid: 4243, started: session.started })).toBeUndefined();
    expect(guidePrintedAt(dir, 'quill', { ...session, started: 9_000_000 })).toBeUndefined();
    expect(guidePrintedAt(dir, 'wren', session)).toBeUndefined();
  });

  it('is forgotten when the name declares itself again, and unread when the file is', () => {
    noteGuidePrinted(dir, 'quill', session, at);
    noteGuidePrinted(dir, 'wren', session, at);
    forgetGuide(dir, 'quill');

    expect(guidePrintedAt(dir, 'quill', session)).toBeUndefined();
    expect(guidePrintedAt(dir, 'wren', session)).toBe(at);
    writeFileSync(join(dir, 'guide-told.json'), '{ not json');
    expect(guidePrintedAt(dir, 'wren', session)).toBeUndefined();
  });
});
