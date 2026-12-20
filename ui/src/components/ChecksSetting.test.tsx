// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { ChecksSetting } from './ChecksSetting.tsx';

// Configuración › Checks: a proposal is shown whole, each command as it would run, and accepted
// exactly as seen (its hash goes with the tap) or declined; the person may write their own.

let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const proposal = {
  id: 7,
  repo: '*',
  config: {
    checks: [
      { name: 'tests', run: 'npm test' },
      { name: 'types', run: 'npm run typecheck' },
    ],
    setup: 'npm ci',
  },
  hash: 'abc123',
  why: 'it is what CI runs',
  by: 'agent:quill',
  at: '2026-12-20T09:00:00.000Z',
  output: '$ npm test  (passed, 4 s)\nall green',
};
const served = (extra: object = {}) => ({
  runs: true,
  repos: ['otea'],
  inForce: [],
  proposals: [proposal],
  ...extra,
});
const button = (label: string) =>
  [...(page?.root.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => b.textContent === label,
  );
const open = async (value: object, canWrite = true) => {
  const sent = stubServer((path) => (path.endsWith('/project/checks') ? value : undefined));
  page = mount(<ChecksSetting canWrite={canWrite} version={1} connection="live" />);
  await settle();
  return sent;
};

describe('Configuración › Checks', () => {
  it('shows a proposal whole: who, why, every command exactly, and what it printed', async () => {
    await open(served());
    const text = page?.root.textContent ?? '';
    expect(text).toContain('quill proposes these for every repo');
    expect(text).toContain('it is what CI runs');
    expect(text).toContain('npm test');
    expect(text).toContain('npm run typecheck');
    expect(text).toContain('npm ci');
    expect(text).toContain('all green');
  });

  // A proposal runs nothing: what the person reads is words, and says so.
  it('says an agent’s proposal was not run, and a command of several lines is shown as several lines', async () => {
    await open(
      served({
        proposals: [
          {
            ...proposal,
            output: null,
            config: { checks: [{ name: 'tests', run: 'set -e\nnpm test' }] },
          },
        ],
      }),
    );
    const text = page?.root.textContent ?? '';
    expect(text).toContain('Not run: Otea runs a proposal only after you accept it.');
    expect(page?.root.querySelector('.ck-run')?.textContent).toBe('set -e\nnpm test');
  });

  it('tells the person what the first run of what they accepted found, as it is written', async () => {
    await open(
      served({
        proposals: [],
        inForce: [
          {
            repo: 'otea',
            version: 1,
            config: { checks: [{ name: 'tests', run: 'npm test' }] },
            hash: 'h1',
            by: 'human',
            at: '2026-12-18T10:00:00.000Z',
          },
        ],
        firstRuns: {
          h1: {
            item: 'CHA-1',
            at: '2026-12-19T10:00:00.000Z',
            ok: false,
            failed: { name: 'tests', printed: 'FAIL src/a.test.ts\nmissing script: test' },
          },
        },
      }),
    );
    const text = page?.root.textContent ?? '';
    expect(text).toContain('The first time Otea ran these (on CHA-1, 2026-12-19), tests failed');
    expect(text).toContain('missing script: test');
  });

  it('accepts exactly what it showed: the proposal and its hash, and nothing else', async () => {
    const sent = await open(served());
    await press(button('Accept exactly this'));
    const posts = sent.filter(({ url }) => url.includes('/project/checks'));
    expect(posts.map(({ url, body }) => [url.split('/api')[1], body])).toEqual([
      ['/project/checks/accept', { id: 7, hash: 'abc123' }],
    ]);
  });

  it('declines with the proposal alone', async () => {
    const sent = await open(served());
    await press(button('Decline'));
    expect(
      sent.filter(({ url }) => url.includes('/project/checks')).map(({ body }) => body),
    ).toEqual([{ id: 7 }]);
  });

  it('lists what is in force, with who accepted it and when, and lets the person write their own', async () => {
    const sent = await open(
      served({
        proposals: [],
        inForce: [
          {
            repo: 'otea',
            version: 2,
            config: { checks: [{ name: 'tests', run: 'npm test' }] },
            hash: 'h',
            by: 'human',
            at: '2026-12-18T10:00:00.000Z',
          },
        ],
      }),
    );
    expect(page?.root.textContent).toContain('otea: version 2, accepted by you on 2026-12-18');
    await press(button('Change them'));
    const run = page?.root.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Command, exactly as it runs"]',
    );
    expect(run?.value).toBe('npm test');
    await press(button('Save as my checks'));
    const post = sent.find(({ url }) => url.endsWith('/project/checks') && 'body' in { body: 1 });
    expect(post?.body).toEqual({
      repo: 'otea',
      config: { checks: [{ name: 'tests', run: 'npm test' }] },
    });
  });

  it('says nothing is run where none is set, and where Otea does not do the paperwork says the agents run their own', async () => {
    await open(served({ proposals: [], runs: false }));
    const text = page?.root.textContent ?? '';
    expect(text).toContain('No checks are set: Otea runs nothing when an agent hands in.');
    expect(text).toContain('Until then each agent runs its own checks.');
  });

  it('offers the person no button where the page cannot write', async () => {
    await open(served(), false);
    expect(button('Accept exactly this')).toBeUndefined();
    expect(page?.root.textContent).toContain('waits for you at the computer');
  });
});
