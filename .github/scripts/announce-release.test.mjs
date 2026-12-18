import { describe, expect, it } from 'vitest';
import {
  announceCalls,
  before,
  holdCalls,
  inNpm,
  isHeld,
  standIn,
  waitsForNpm,
} from './announce-release.mjs';

const release = (tagName, more = {}) => ({ tagName, isDraft: false, isPrerelease: false, ...more });
// what v0.9.1 carries
const files = (v) => [
  `Otea-Setup-${v}.exe`,
  `Otea-Setup-${v}.exe.blockmap`,
  `Otea-${v}-mac.dmg`,
  `Otea-${v}-universal-mac.zip`,
  `Otea-${v}-x86_64.AppImage`,
  `Otea-${v}-amd64.deb`,
  'latest.yml',
  'latest-mac.yml',
  'latest-linux.yml',
  'SHA256SUMS.txt',
];

describe('a version that has just been made', () => {
  it('waits as a pre-release, and the one before stays the latest', () => {
    const releases = [release('v0.9.2'), release('v0.9.1'), release('v0.9.0')];
    expect(holdCalls('v0.9.2', releases, [])).toEqual([
      ['v0.9.2', '--prerelease'],
      ['v0.9.1', '--latest'],
    ]);
  });

  it('is not taken back when it is complete already', () => {
    expect(holdCalls('v0.9.2', [release('v0.9.2')], files('0.9.2'))).toEqual([]);
  });

  it('is stood in for by the newest version by number, never by a draft or a pre-release', () => {
    expect(
      standIn('v0.11.0', [
        release('v0.11.0'),
        release('v0.9.9'),
        release('v0.10.0'),
        release('v0.10.1', { isPrerelease: true }),
        release('v0.10.2', { isDraft: true }),
        release('v0.10.3-rc.1'),
      ]),
    ).toBe('v0.10.0');
  });
});

describe('a version whose files are attached', () => {
  const releases = [release('v0.9.2', { isPrerelease: true }), release('v0.9.1')];

  it('becomes the latest', () => {
    expect(announceCalls('v0.9.2', releases, files('0.9.2'))).toEqual([
      ['v0.9.2', '--prerelease=false', '--latest'],
    ]);
  });

  it('is not announced while any installer or updater file is missing', () => {
    for (const gone of [
      '.exe',
      '.dmg',
      'mac.zip',
      '.AppImage',
      '.deb',
      'latest-mac.yml',
      'SHA256SUMS.txt',
    ])
      expect(
        () =>
          announceCalls(
            'v0.9.2',
            releases,
            files('0.9.2').filter((f) => !f.endsWith(gone)),
          ),
        gone,
      ).toThrow('not announced');
  });

  it('does not become the latest when a newer one is out', () => {
    expect(announceCalls('v0.9.0', [release('v0.9.0'), release('v0.9.1')], files('0.9.0'))).toEqual(
      [['v0.9.0', '--prerelease=false', '--latest=false']],
    );
  });

  it('stays a pre-release when it is one', () => {
    expect(announceCalls('v0.10.0-rc.1', releases, files('0.10.0-rc.1'))).toEqual([]);
  });
});

describe('a version that changes the database', () => {
  it('waits for npm, and no other does', () => {
    const it = { held: true, changesDatabase: true, inNpm: false };
    expect(waitsForNpm(it)).toBe(true);
    expect(waitsForNpm({ ...it, inNpm: true })).toBe(false);
    expect(waitsForNpm({ ...it, changesDatabase: false })).toBe(false);
    // One that is out already is not taken back.
    expect(waitsForNpm({ ...it, held: false })).toBe(false);
  });

  it('is compared with the version before it, also when a newer one is out', () => {
    expect(before('v0.10.0', [release('v0.11.0'), release('v0.9.9'), release('v0.9.10')])).toBe(
      'v0.9.10',
    );
  });

  it('is held only as a plain version that waits as a pre-release', () => {
    const releases = [
      release('v0.9.2', { isPrerelease: true }),
      release('v0.9.1'),
      release('v0.10.0-rc.1', { isPrerelease: true }),
    ];
    expect(['v0.9.2', 'v0.9.1', 'v0.10.0-rc.1'].map((tag) => isHeld(tag, releases))).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe('what npm says of a version', () => {
  const answers = (...statuses) => {
    const asked = [];
    const get = async (url) => {
      asked.push(url);
      return { status: statuses[Math.min(asked.length, statuses.length) - 1] };
    };
    return { asked, o: { get, pause: 0 } };
  };

  it('is asked again while it says no, and a no that stays is a no', async () => {
    const late = answers(404, 200);
    expect(await inNpm('v0.9.2', late.o)).toBe(true);
    expect(late.asked).toEqual(Array(2).fill('https://registry.npmjs.org/@otea%2fcli/0.9.2'));
    expect(await inNpm('v0.9.2', answers(404).o)).toBe(false);
  });

  it('is never made up when npm does not answer', async () => {
    await expect(inNpm('v0.9.2', answers(503).o)).rejects.toThrow('503');
  });
});
