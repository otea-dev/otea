import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { roundSameText } from './round-same.ts';

afterEach(() => setLanguage('en'));

// D-16f2be (u7): a round that only asked for a photo got a red box saying nothing changed in the
// branch, as if the agent had handed in nothing. It says the work is the same and the photo is new.
describe('a round that holds the same work as the one it answers', () => {
  const same = { branch: 'cambio/CAM-2', tip: '6af07fc', earlier: 'a1b2c3d', round: 1 };

  it('warns that approving approves what that round already had when it adds nothing', () => {
    expect(roundSameText(same)).toMatch(/Approving approves what that round already had/);
    expect(roundSameText({ ...same, fresh: 0 })).toMatch(/Approving approves/);
  });

  it('says the work is the same and counts what it adds when it brought new files', () => {
    expect(roundSameText({ ...same, fresh: 1 })).toBe(
      'The work is the same as round 1 (a1b2c3d): nothing changed in cambio/CAM-2. This round adds 1 new file, which is what changed.',
    );
    setLanguage('es');
    expect(roundSameText({ ...same, fresh: 2 })).toContain('agrega 2 archivos nuevos');
  });
});
