import { describe, expect, it } from 'vitest';
import {
  approvedBy,
  inNpm,
  issueTitle,
  main,
  missingFrom,
  NO_INSTALLERS,
  NOT_IN_NPM,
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

const issue = (more = {}) => ({
  number: 1,
  title: issueTitle('v0.9.2'),
  user: { login: 'github-actions[bot]' },
  state: 'closed',
  state_reason: 'completed',
  ...more,
});

describe('when a version is published', () => {
  // The script over a pretend GitHub and npm: how it ended and what it told GitHub to change.
  async function tried(
    step,
    { draft = true, assets = files('0.9.2'), issues = [issue()], npm = true },
  ) {
    const edits = [];
    const gh = (...args) => {
      if (args[0] === 'api') return JSON.stringify(issues);
      if (args[1] === 'view')
        return JSON.stringify({ isDraft: draft, assets: assets.map((name) => ({ name })) });
      if (args[1] === 'list') return JSON.stringify([release('v0.9.2', { isDraft: true })]);
      edits.push(args.join(' '));
      return '';
    };
    return { code: await main(step, 'v0.9.2', { gh, asked: async () => npm }), edits };
  }
  const published = { code: 0, edits: ['release edit v0.9.2 --draft=false --latest'] };
  const open = [issue({ state: 'open', state_reason: null })];

  it('needs its installers, the owner’s issue closed and npm, whichever came last', async () => {
    expect(await tried('approved', {})).toEqual(published);
    expect(await tried('installers', {})).toEqual(published);
    // npm has it and the issue is open: the owner says when.
    expect(await tried('installers', { issues: open })).toEqual({ code: 0, edits: [] });
    expect(await tried('installers', { issues: [] })).toEqual({ code: 0, edits: [] });
  });

  it('tells who closed the issue what is still missing, npm first', async () => {
    expect(await tried('approved', { npm: false })).toEqual({ code: NOT_IN_NPM, edits: [] });
    expect(await tried('approved', { npm: false, assets: [] })).toMatchObject({ code: NOT_IN_NPM });
    expect(await tried('approved', { assets: [] })).toEqual({ code: NO_INSTALLERS, edits: [] });
  });

  it('fails for who attached the installers when one is missing', async () => {
    expect(await tried('installers', { assets: ['latest.yml'] })).toEqual({ code: 1, edits: [] });
  });

  it('is left alone once it is out', async () => {
    expect(await tried('approved', { draft: false, npm: false })).toEqual({ code: 0, edits: [] });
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
  it('says yes only closed, as done, and opened by the workflow', () => {
    expect(approvedBy('v0.9.2', [issue()])).toBe(true);
    expect(approvedBy('v0.9.2', [])).toBe(false);
    expect(approvedBy('v0.9.2', [issue({ state: 'open', state_reason: null })])).toBe(false);
    expect(approvedBy('v0.9.2', [issue({ state_reason: 'not_planned' })])).toBe(false);
    expect(approvedBy('v0.9.2', [issue({ user: { login: 'ana' } })])).toBe(false);
    expect(approvedBy('v0.9.3', [issue()])).toBe(false);
    // Staged again: what the owner says of the newest one counts.
    const again = { number: 2, state: 'closed', state_reason: 'not_planned' };
    expect(approvedBy('v0.9.2', [issue(), issue(again)])).toBe(false);
    expect(approvedBy('v0.9.2', [issue(again), issue({ number: 3 })])).toBe(true);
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
