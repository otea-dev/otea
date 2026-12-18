import { describe, expect, it } from 'vitest';
import {
  approvedBy,
  inNpm,
  issueTitle,
  missingFrom,
  next,
  publishFlags,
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

describe('when a version is published', () => {
  const ready = { step: 'approved', draft: true, missing: [], approved: true, npm: true };

  it('needs its installers, the owner’s issue closed and npm, whichever came last', () => {
    expect(next(ready)).toBe('publish');
    expect(next({ ...ready, step: 'installers' })).toBe('publish');
    expect(next({ ...ready, npm: false })).toBe('not-in-npm');
    expect(next({ ...ready, missing: ['latest.yml'] })).toBe('no-installers');
    // npm has it and the issue is open: the owner says when.
    expect(next({ ...ready, step: 'installers', approved: false })).toBe('not-approved');
  });

  it('fails for who attached the installers when one is missing', () => {
    expect(next({ ...ready, step: 'installers', missing: ['latest.yml'] })).toBe('incomplete');
  });

  it('is left alone once it is out', () => {
    expect(next({ ...ready, draft: false, npm: false })).toBe('out');
  });

  it('is complete only with every installer and updater file', () => {
    expect(missingFrom(files('0.9.2'))).toEqual([]);
    for (const gone of [
      '.exe',
      '.dmg',
      'mac.zip',
      '.AppImage',
      '.deb',
      'latest-mac.yml',
      'SHA256SUMS.txt',
    ])
      expect(missingFrom(files('0.9.2').filter((f) => !f.endsWith(gone))), gone).toHaveLength(1);
  });
});

describe('how it comes out', () => {
  it('as the latest, also beside a draft or a pre-release with a higher number', () => {
    const releases = [
      release('v0.9.2', { isDraft: true }),
      release('v0.10.0', { isDraft: true }),
      release('v0.11.0', { isPrerelease: true }),
      release('v0.9.1'),
    ];
    expect(publishFlags('v0.9.2', releases)).toEqual(['--draft=false', '--latest']);
  });

  it('not as the latest when a newer one is out', () => {
    expect(publishFlags('v0.9.9', [release('v0.10.0')])).toEqual([
      '--draft=false',
      '--latest=false',
    ]);
  });

  it('as a pre-release when it is one', () => {
    expect(publishFlags('v0.10.0-rc.1', [])).toContain('--prerelease');
  });
});

describe('the issue that asks to approve it on npm', () => {
  const issue = (more = {}) => ({
    title: issueTitle('v0.9.2'),
    user: { login: 'github-actions[bot]' },
    state: 'closed',
    state_reason: 'completed',
    ...more,
  });

  it('says yes only closed, as done, and opened by the workflow', () => {
    expect(approvedBy('v0.9.2', [issue()])).toBe(true);
    expect(approvedBy('v0.9.2', [])).toBe(false);
    expect(approvedBy('v0.9.2', [issue({ state: 'open', state_reason: null })])).toBe(false);
    expect(approvedBy('v0.9.2', [issue({ state_reason: 'not_planned' })])).toBe(false);
    expect(approvedBy('v0.9.2', [issue({ user: { login: 'ana' } })])).toBe(false);
    expect(approvedBy('v0.9.3', [issue()])).toBe(false);
    // Opened again for a second try: the open one counts.
    expect(approvedBy('v0.9.2', [issue(), issue({ state: 'open', state_reason: null })])).toBe(
      false,
    );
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
