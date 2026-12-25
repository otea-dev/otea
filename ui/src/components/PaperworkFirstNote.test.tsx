// @vitest-environment happy-dom
import { act, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { blockedBy } from '../guide/calm.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { PaperworkFirstNote } from './PaperworkFirstNote.tsx';

// A project made now says once, on the desk, what Otea does in it and how to change it (the CLI said it
// before anything ran): a note, answered by the person, kept by the server.

let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const paperwork = (firstNote: boolean) => ({
  mode: 'otea',
  dismissed: false,
  proposal: false,
  firstNote,
});

// What the server answers, and every read the page made of it.
let due = false;
let reads: string[] = [];
let changed: () => Promise<void> = async () => undefined;
let setVersion: (next: (was: number) => number) => void = () => undefined;

// The page as the app shows it: a change of the project is a new version.
function Desk({ app, then }: { app: object; then?: ReactNode }) {
  const [version, set] = useState(1);
  setVersion = set;
  return (
    <AppTestProvider value={testApp({ now: 0, ...app, version })}>
      <PaperworkFirstNote then={then} />
    </AppTestProvider>
  );
}

const open = async (firstNote: boolean, app: object = {}, then?: ReactNode) => {
  due = firstNote;
  reads = [];
  const sent = stubServer((path) => {
    reads.push(path);
    return path.endsWith('/project/paperwork') ? paperwork(due) : undefined;
  });
  // A change of the project reaches the page.
  changed = async () => {
    act(() => setVersion((was) => was + 1));
    await settle();
  };
  page = mount(<Desk app={app} then={then} />);
  await settle();
  return sent;
};
const button = (label: string) =>
  [...(page?.root.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => b.textContent === label,
  );

describe('the note of a project made with Otea doing the work', () => {
  it('says what Otea does and how to change it, in words a person who never saw Otea understands', async () => {
    await open(true);
    const text = page?.root.textContent ?? '';
    expect(text).toContain(
      'Otea sets up each agent’s copy, runs the tests and adds what you approve to the project',
    );
    expect(text).toContain('No test runs until you accept some');
    expect(text).toContain('change it in Settings');
    expect(text).not.toMatch(/paperwork/i);
  });

  it('is said in Spanish too', async () => {
    setLanguage('es');
    await open(true);
    const text = page?.root.textContent ?? '';
    expect(text).toContain('Otea prepara la copia de cada agente');
    expect(text).toContain('No corre ninguna prueba hasta que aceptes unas');
    expect(text).not.toMatch(/papeleo/i);
  });

  it('is answered with one tap that the server keeps, and then it is gone', async () => {
    const sent = await open(true);
    await press(button('Understood'));
    expect(
      sent.filter(({ url }) => url.endsWith('/project/paperwork')).map(({ body }) => body),
    ).toEqual([{ mode: 'told' }]);
    expect(page?.root.textContent ?? '').not.toContain('prepares each agent');
  });

  it('is not said where the server says it was told, or on a phone, which cannot answer it', async () => {
    await open(false);
    expect(page?.root.textContent ?? '').toBe('');
    page?.unmount();
    await open(true, { phone: true });
    expect(page?.root.textContent ?? '').toBe('');
  });
});

// The settings are git, folders and every item: the server is held while it reads them, so the page
// never asks for them to know whether a note is due (the assistant's words stopped meanwhile).
describe('what the note costs the server', () => {
  it('asks for no settings, on opening or on any change of the project', async () => {
    await open(false);
    await changed();
    await changed();
    expect(reads.filter((path) => path.endsWith('/project/settings'))).toEqual([]);
  });

  it('goes on this tab when it is answered in another', async () => {
    await open(true);
    expect(page?.root.querySelector('aside.paperwork-card')).not.toBeNull();
    due = false;
    await changed();
    expect(page?.root.querySelector('aside.paperwork-card')).toBeNull();
  });

  it('comes when a change makes it due', async () => {
    await open(false);
    due = true;
    await changed();
    expect(page?.root.querySelector('aside.paperwork-card')).not.toBeNull();
  });

  it('asks nothing on a phone or on a page that may not write', async () => {
    await open(true, { phone: true });
    await changed();
    expect(reads).toEqual([]);
    page?.unmount();
    await open(true, {
      session: { canWrite: false, canConfigure: false, canManageDevices: false },
    });
    await changed();
    expect(reads).toEqual([]);
    expect(page?.root.textContent ?? '').toBe('');
  });
});

// Over the conversation one note stands at a time: the next one waits until this one is answered.
describe('the note that waits for this one', () => {
  const next = <aside data-next="">next</aside>;
  const shownNext = () => page?.root.querySelector('[data-next]') !== null;

  it('comes only once this one is answered', async () => {
    await open(true, {}, next);
    expect(shownNext()).toBe(false);
    await press(button('Understood'));
    expect(shownNext()).toBe(true);
  });

  it('stands at once where this one is not due', async () => {
    await open(false, {}, next);
    expect(shownNext()).toBe(true);
  });
});

// The note is a card in the page's flow, like the phone's: it covers nothing (no layer over what is
// written, an error or an undo), and the on-screen guide, which shows one thing at a time, waits while it
// is there, whether the guide is on or off.
describe('the note’s place', () => {
  it('is a card of the page, never a fixed layer over it', async () => {
    await open(true);
    expect(page?.root.querySelector('aside.paperwork-card')).not.toBeNull();
    expect(page?.root.querySelector('.paperwork-note-host')).toBeNull();
  });

  it('makes the guide wait while it stands, and lets it speak once it is answered', async () => {
    await open(true);
    expect(blockedBy(document, Date.now(), null)).not.toBeNull();
    await press(button('Understood'));
    expect(blockedBy(document, Date.now(), null)).toBeNull();
  });
});
