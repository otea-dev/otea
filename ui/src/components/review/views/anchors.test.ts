import { beforeEach, describe, expect, it } from 'vitest';
import { parsePlace } from '../../../../../src/core/note-place.ts';
import { setLanguage } from '../../../i18n/i18n.ts';
import { anchorWord, noteAnchor } from '../notes.ts';
import { readTime, timeAnchor } from './anchors.ts';

beforeEach(() => setLanguage('es'));

describe('a note on a moment', () => {
  it('keeps its frame, round and box, and reads them back', () => {
    const anchor = timeAnchor({ seconds: 1.4, frame: 35, pane: 'before', box: undefined });
    expect(readTime(anchor)).toEqual({ seconds: 1.4, frame: 35, pane: 'before', box: undefined });
  });

  it('says only the time when the frames are unknown, never a frame number', () => {
    const anchor = timeAnchor({ seconds: 1.4, frame: undefined, pane: 'after' });
    expect(anchorWord(anchor)).toBe('00:01,40');
    expect(readTime(anchor)).toMatchObject({ seconds: 1.4, frame: undefined, pane: 'after' });
  });

  it('goes to the server as a time, with its round and only the frame it has', () => {
    const rounds = { round: 2, priorRound: 1 };
    const sent = noteAnchor(
      7,
      timeAnchor({ seconds: 1.4, frame: 35, pane: 'before', box: { x: 1, y: 2, w: 30, h: 40 } }),
      rounds,
    );
    expect(sent).toEqual({
      evidence: 7,
      round: 1,
      place: {
        kind: 'time',
        seconds: 1.4,
        frame: 35,
        round: 1,
        box: { x: 1, y: 2, w: 30, h: 40 },
      },
    });
    expect(parsePlace(sent.place)).not.toHaveProperty('error');
    expect(
      noteAnchor(7, timeAnchor({ seconds: 2, frame: undefined, pane: 'after' }), rounds).place,
    ).toEqual({ kind: 'time', seconds: 2, round: 2 });
  });
});
