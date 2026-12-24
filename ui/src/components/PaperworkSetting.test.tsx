// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pending, PendingEntry } from '../../../src/core/pending.ts';
import { type App, AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { TocaView } from '../views/toca/TocaView.tsx';
import { PaperworkProposalRow, REMOTE_READ_MS } from './PaperworkProposal.tsx';
import { PaperworkSetting } from './PaperworkSetting.tsx';

// Who does the project's paperwork: the setting in Configuración, and Otea's offer as one row of Te
// toca that waits for the person's tap (app/paperwork.ts).

// The offer's row as a page draws it, with the project's changes in the test's hands.
function Row({ onVersion }: { onVersion: (set: (version: number) => void) => void }) {
  const [version, setVersion] = useState(1);
  onVersion(setVersion);
  return (
    <AppTestProvider value={testApp({ now: NOW, version })}>
      <PaperworkProposalRow since={null} now={NOW} />
    </AppTestProvider>
  );
}

let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const radio = (name: string) =>
  [...(page?.root.querySelectorAll<HTMLButtonElement>('[role=radio]') ?? [])].find(
    (b) => b.textContent === name,
  );

describe('the paperwork setting', () => {
  it('says what each choice does, and a tap on the other one saves it', async () => {
    const sent = stubServer((path) =>
      path.endsWith('/project/paperwork')
        ? { mode: 'otea', dismissed: false, proposal: false }
        : undefined,
    );
    page = mount(<PaperworkSetting value="agent" canWrite onChanged={() => undefined} />);
    expect(radio('The agent does it')?.getAttribute('aria-checked')).toBe('true');
    expect(page.root.textContent).toContain(
      'adds what you approve to the project, as it did before',
    );
    await press(radio('Otea does it'));
    expect(sent.find(({ url }) => url.endsWith('/project/paperwork'))?.body).toEqual({
      mode: 'otea',
    });
    expect(page.root.textContent).toContain(
      'What may be added stays as strictly checked as it is.',
    );
  });

  it('is read only where the page cannot write, and says the same in Spanish', () => {
    setLanguage('es');
    page = mount(<PaperworkSetting value="otea" canWrite={false} onChanged={() => undefined} />);
    expect(radio('Lo hace Otea')?.disabled).toBe(true);
    expect(page.root.textContent).toContain(
      'Lo que puede agregarse se revisa con la misma estrictez',
    );
  });
});

const offer: PendingEntry = {
  kind: 'proposal',
  ref: 'paperwork',
  title: 'Let Otea do the paperwork?',
  since: null,
  text: 'Let Otea do the paperwork?',
  options: ['Yes, let Otea do it', 'Not now'],
  recommended: 1,
};
const pending: Pending = { count: 1, entries: [offer], blocks: [], queues: [], assistant: null };

describe("Otea's offer, in Te toca", () => {
  const open = async (app: Partial<App> = {}) => {
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, all: [], pending, ...app })}>
        <TocaView />
      </AppTestProvider>,
    );
    await settle();
  };
  const row = () =>
    [...(page?.root.querySelectorAll<HTMLElement>('[data-k]') ?? [])].filter((each) =>
      each.textContent?.includes('Let Otea take care of the routine around each change'),
    );
  const button = (label: string) =>
    [...(page?.root.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      (b) => b.textContent === label,
    );

  it('is one row among the questions for you, with what it would do and two taps', async () => {
    stubServer();
    await open();
    expect(row()).toHaveLength(1);
    // What it is, in words a person who never saw Otea understands: no «paperwork» in it.
    const said = row()[0]?.textContent ?? '';
    expect(said).toContain('runs the tests, and adds the changes you approve to the project');
    expect(said).toContain('its own copy of your project');
    expect(said).not.toMatch(/paperwork/i);
    expect(button('Yes, let Otea')).toBeDefined();
    expect(button('Not now')).toBeDefined();
  });

  it('sends the person’s tap and nothing else', async () => {
    const sent = stubServer();
    await open();
    await press(button('Not now'));
    const posts = sent.filter(({ url }) => url.endsWith('/project/paperwork'));
    expect(posts.map(({ body }) => body)).toEqual([{ mode: 'dismiss' }]);
  });

  // A remote added after Otea first saw the repository: said here, where the person turns Otea's landing
  // on, with the tap that says it is the same project, so the first approval does not stop on it.
  const settingsWithRemote = (path: string): unknown =>
    path.endsWith('/project/paperwork/remote-added')
      ? {
          remoteAdded: [{ repo: 'shop', checkout: 'C:/work/shop', remote: 'github.com/ana/shop' }],
        }
      : undefined;

  it('says a remote it was never told about, and one tap says it is the same project', async () => {
    const sent = stubServer(settingsWithRemote);
    await open();
    const said = row()[0]?.textContent ?? '';
    expect(said).toContain('You connected this project to github.com/ana/shop');
    expect(said).toContain('Otea will not send anything there');
    await press(button('Yes, it is the same project'));
    expect(
      sent.filter(({ url }) => url.endsWith('/project/paperwork/same-project')).map((s) => s.body),
    ).toEqual([{ checkout: 'C:/work/shop' }]);
  });

  it('drops the line as soon as the person says it is the same project', async () => {
    let added = [{ repo: 'shop', checkout: 'C:/work/shop', remote: 'github.com/ana/shop' }];
    stubServer((path) => {
      if (!path.endsWith('/project/paperwork/remote-added')) return undefined;
      const answer = { remoteAdded: added };
      added = [];
      return answer;
    });
    await open();
    await press(button('Yes, it is the same project'));
    expect(row()[0]?.textContent).not.toContain('github.com/ana/shop');
  });

  // Looking for a remote runs git while the server is held: never the whole settings, at most once
  // per window of changes, and again when the person is back (a remote is added in a terminal).
  it('looks for a remote once per window of changes and when the person comes back', async () => {
    vi.useFakeTimers();
    try {
      const reads: string[] = [];
      stubServer((path) => {
        reads.push(path);
        return settingsWithRemote(path);
      });
      const looks = () => reads.filter((path) => path.endsWith('/remote-added')).length;
      let setVersion: (version: number) => void = () => undefined;
      const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
      page = mount(<Row onVersion={(set) => (setVersion = set)} />);
      await later(0);
      expect(looks()).toBe(1);
      // The first change is looked at at once; the burst after it waits for the window.
      for (let version = 2; version <= 7; version++) {
        act(() => setVersion(version));
        await later(100);
      }
      expect(looks()).toBe(2);
      await later(REMOTE_READ_MS);
      expect(looks()).toBe(3);
      act(() => {
        window.dispatchEvent(new Event('focus'));
      });
      await later(0);
      expect(looks()).toBe(4);
      expect(reads.filter((path) => path.endsWith('/project/settings'))).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says it in Spanish as well, and the setting says it with the command for a terminal', async () => {
    setLanguage('es');
    stubServer(settingsWithRemote);
    await open();
    expect(page?.root.textContent).toContain('Conectaste este proyecto a github.com/ana/shop');
    page?.unmount();
    page = mount(
      <PaperworkSetting
        value="agent"
        remoteAdded={[{ repo: 'shop', checkout: 'C:/work/shop', remote: 'github.com/ana/shop' }]}
        canWrite
        onChanged={() => undefined}
      />,
    );
    expect(page.root.textContent).toContain('otea repos add --name shop');
    expect(page.root.textContent).toContain('Sí, es el mismo proyecto');
  });

  it('leaves the answer to the desk on a phone, which cannot say it', async () => {
    stubServer();
    await open({ phone: true });
    expect(button('Yes, let Otea')).toBeUndefined();
    expect(row()[0]?.textContent).toContain('Answer at the desk');
  });
});
