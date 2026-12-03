import { describe, expect, it } from 'vitest';
import { refusalOf, Unheard } from '../../api.ts';
import { unreadableOf } from './Composer.tsx';

// D-2abb67: a file the browser can no longer read makes it refuse the whole send, which read as
// «Can't reach Otea. Is otea serve running?» while it ran. The file is named instead.
const file = (name: string, readable: boolean) =>
  ({
    name,
    lastModified: 0,
    slice: () => ({
      arrayBuffer: () =>
        readable ? Promise.resolve(new ArrayBuffer(1)) : Promise.reject(new Error('gone')),
    }),
  }) as unknown as File;

describe('a file that cannot be read', () => {
  it('is named, the first one that fails', async () => {
    expect(
      await unreadableOf([file('a.png', true), file('b.png', false), file('c.png', false)]),
    ).toBe('b.png');
  });

  it('is none when every file reads', async () => {
    expect(await unreadableOf([file('a.png', true)])).toBeNull();
    expect(await unreadableOf([])).toBeNull();
  });
});

// D-84b477: a cut connection on Aprobar said «Otea did not move it. See what is missing».
describe('what a move that failed says', () => {
  it('says Otea could not be reached when it could not, and the refusal otherwise', () => {
    expect(refusalOf(new Unheard("Can't reach Otea."), 'See what is missing')).toBe(
      "Can't reach Otea.",
    );
    expect(refusalOf(new Error('refused'), 'See what is missing')).toBe('See what is missing');
  });
});
