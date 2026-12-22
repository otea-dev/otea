import { beforeEach, describe, expect, it } from 'vitest';
import { parsePlace } from '../../../../../src/core/note-place.ts';
import { setLanguage } from '../../../i18n/i18n.ts';
import { anchorWord } from '../notes.ts';
import { noteInput, readTime, timeAnchor } from './anchors.ts';

beforeEach(() => setLanguage('es'));

describe('a note on a moment', () => {
  it('keeps its frame, round and box, and reads them back', () => {
    const anchor = timeAnchor({ seconds: 1.4, frame: 35, pane: 'before', box: undefined });
    expect(readTime(anchor)).toEqual({ seconds: 1.4, frame: 35, pane: 'before', box: undefined });
  });

  it('says only the time when the frames are unknown, never a frame number', () => {
    const anchor = timeAnchor({ seconds: 1.4, frame: undefined, pane: 'after' });
    expect(anchorWord(anchor)).toBe('00:01,40 del video');
    expect(readTime(anchor)).toMatchObject({ seconds: 1.4, frame: undefined, pane: 'after' });
  });
});

describe('a note as the server takes it', () => {
  const rounds = { after: 2, before: 1 };
  const note = (anchor: Parameters<typeof noteInput>[0]['anchor']) =>
    noteInput({ evidence: 7, anchor }, rounds);

  it('goes as one typed place, with the number of the round of the video', () => {
    const sent = note(
      timeAnchor({ seconds: 1.4, frame: 35, pane: 'before', box: { x: 1, y: 2, w: 30, h: 40 } }),
    );
    expect(sent).toEqual({
      evidence: 7,
      place: {
        kind: 'time',
        seconds: 1.4,
        frame: 35,
        round: 1,
        box: { x: 1, y: 2, w: 30, h: 40 },
      },
    });
    expect(parsePlace(sent.place)).not.toHaveProperty('error');
  });

  it('sends a moment with no frame number as a time with no frame', () => {
    expect(note(timeAnchor({ seconds: 2, frame: undefined, pane: 'after' })).place).toEqual({
      kind: 'time',
      seconds: 2,
      round: 2,
    });
  });

  it('sends a point of a page without a width, and every other kind as the server reads it', () => {
    expect(note({ t: 'zone', x: 10, y: 20, w: 0, h: 0, page: 3, side: 'before' }).place).toEqual({
      kind: 'zone',
      x: 10,
      y: 20,
      page: 3,
      side: 'before',
    });
    for (const anchor of [
      { t: 'item' },
      { t: 'zone', x: 10, y: 20, w: 5, h: 5 },
      { t: 'lines', file: 'a.ts', line: 3, end: 4, side: 'new', quote: 'x' },
      { t: 'text', block: 0, quote: 'hola' },
      { t: 'cell', row: 'r1', col: 'price', value: '3' },
      { t: 'path', path: '$.a' },
      { t: 'node', node: 'Start' },
    ] as const) {
      const parsed = parsePlace(note(anchor).place);
      expect(parsed, anchor.t).not.toHaveProperty('error');
    }
  });
});
