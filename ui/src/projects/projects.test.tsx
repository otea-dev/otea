// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { serverMessage } from '../remote.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, press, settle, stubServer, typeInto } from '../test-dom.tsx';
import type { Facts } from './api.ts';
import { closeDialog, openDialog } from './dialogs.ts';
import { clearProjectGone, forgetProjectMemory, markProjectGone, projectGone } from './gone.ts';
import { KeptProjects } from './KeptProjects.tsx';
import { factRows, ProjectDialogs } from './ProjectDialogs.tsx';
import { ProjectGone } from './ProjectGone.tsx';

// Deleting a project on the desk: the safe way first, its name typed for the other, one more tap
// when agents are at work; and a page that learns its project is gone forgets what the browser kept.

let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  closeDialog();
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const facts = (over: Partial<Facts> = {}): Facts => ({
  items: 12,
  open: 3,
  messages: 40,
  notes: 2,
  files: 5,
  bytes: 2048,
  boards: 2,
  agents: [],
  phones: 1,
  hooks: [],
  ...over,
});

const doc = () => page?.root.ownerDocument as Document;
const button = (text: string) =>
  [...doc().querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

async function openDelete(over: Partial<Facts> = {}) {
  const sent = stubServer((path) =>
    path.endsWith('/project/removal')
      ? { id: 'hm', name: 'Hollowmere', canDelete: true, facts: facts(over), paths: ['/code/hm'] }
      : undefined,
  );
  page = mount(
    <AppTestProvider value={testApp()}>
      <ProjectDialogs />
    </AppTestProvider>,
  );
  openDialog({ kind: 'delete' });
  await settle();
  return sent;
}

describe('the delete window', () => {
  it('says what the project holds and what stays, and keeps it with one tap', async () => {
    const sent = await openDelete({ hooks: ['/code/hm'] });

    const text = doc().body.textContent ?? '';
    expect(text).toContain('12 items');
    expect(text).toContain('40 messages of the conversation');
    expect(text).toContain('5 attached files, 2 KB');
    expect(text).toContain('1 paired phone loses it');
    expect(text).toContain('Your repository and its files.');
    expect(text).toContain('otea hook remove --git');
    await press(button('Keep it'));

    expect(sent.find(({ method }) => method === 'POST')?.body).toEqual({ mode: 'keep' });
    // The page now says it is gone, and until when it can come back.
    expect(projectGone()).toMatchObject({ id: 'hm', name: 'Hollowmere' });
  });

  it('deletes for good only once its name is typed', async () => {
    const sent = await openDelete();

    await press(doc().querySelector('input[type=radio]:not(:checked)'));
    expect((button('Delete for good') as HTMLButtonElement).disabled).toBe(true);
    await typeInto(doc().querySelector('input.tx'), 'Hollow');
    expect((button('Delete for good') as HTMLButtonElement).disabled).toBe(true);
    await typeInto(doc().querySelector('input.tx'), 'Hollowmere');
    await press(button('Delete for good'));

    expect(sent.find(({ method }) => method === 'POST')?.body).toEqual({
      mode: 'now',
      name: 'Hollowmere',
    });
  });

  it('asks for one more tap when agents are at work, and says who', async () => {
    const sent = await openDelete({ agents: [{ name: 'claude', holding: 1 }] });

    expect(doc().body.textContent).toContain('claude is at work in it now.');
    expect((button('Keep it') as HTMLButtonElement).disabled).toBe(true);
    await press(doc().querySelector('.prj-check input'));
    await press(button('Keep it'));

    expect(sent.find(({ method }) => method === 'POST')?.body).toEqual({
      mode: 'keep',
      withAgents: true,
    });
  });
});

describe('what the delete window says the project holds', () => {
  it('leaves out what is zero, says what could not be read, and says when there is nothing', () => {
    expect(
      factRows(facts({ messages: 0, notes: 0, files: 0, bytes: 0, boards: 0, phones: 0 })),
    ).toEqual(['12 items (3 open)']);
    expect(
      factRows(
        facts({
          items: 0,
          open: 0,
          messages: 0,
          notes: 0,
          files: 0,
          bytes: 0,
          boards: 0,
          phones: 0,
        }),
      ),
    ).toEqual(['Nothing is saved in it.']);
    expect(
      factRows(
        facts({
          items: null,
          open: null,
          messages: null,
          files: null,
          bytes: null,
          agents: null,
          phones: 0,
          boards: 0,
          notes: 0,
        }),
      ),
    ).toEqual([
      'Not known, it could not be read: items',
      'Not known, it could not be read: messages',
      'Not known, it could not be read: attached files',
      'Not known, it could not be read: agents at work',
    ]);
  });
});

describe('the page of a deleted project', () => {
  afterEach(() => clearProjectGone());

  it('on the phone says where it is brought back, and offers no Recuperar', async () => {
    stubServer();
    page = mount(
      <AppTestProvider value={testApp({ phone: true })}>
        <ProjectGone />
      </AppTestProvider>,
    );
    markProjectGone({ id: 'hm', name: 'Hollowmere' });
    await settle();

    expect(doc().body.textContent).toContain(
      'If it was kept, it can be brought back from the computer',
    );
    expect(button('Recover')).toBeUndefined();
  });
});

describe('the add window', () => {
  it('checks the typed folder, says where the project would go, and makes it only on the tap', async () => {
    const sent = stubServer();
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      sent.push({ method: init.method ?? 'GET', url, body });
      const answer = url.endsWith('/projects/check')
        ? { state: 'new', root: '/code/app', name: 'app', git: true, inRepo: true }
        : { id: 'app-1', name: 'app', created: true };
      return new Response(JSON.stringify(answer), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    page = mount(
      <AppTestProvider value={testApp()}>
        <ProjectDialogs />
      </AppTestProvider>,
    );
    openDialog({ kind: 'add' });
    await settle();

    await typeInto(doc().querySelector('input.prj-path'), '/code/app/src');
    await vi.waitFor(() => expect(sent.some((s) => s.url.endsWith('/projects/check'))).toBe(true), {
      timeout: 2000,
    });
    await settle();

    const text = doc().body.textContent ?? '';
    expect(text).toContain('Otea will make one called app');
    expect(text).toContain('goes at the repository’s root, /code/app');
    expect(text).toContain('Nothing is written in the folder');
    // Looking made nothing: the project is made by the tap.
    expect(sent.filter((s) => s.method === 'POST' && s.url.endsWith('/api/projects'))).toEqual([]);
  });
});

describe('what the browser remembers of a deleted project', () => {
  it('forgets every entry that names it and leaves the rest', () => {
    const store = new Map([
      ['otea.project', 'hm-abc123'],
      ['otea.note-draft:hm-abc123', 'a note'],
      ['otea.capture.board:hm-abc123', 'Pedidos'],
      ['otea.note-draft:other-zzz999', 'another project'],
      ['otea.language', 'es'],
    ]);
    const keys = () => [...store.keys()];
    const storage = {
      get length() {
        return store.size;
      },
      key: (at: number) => keys()[at] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      removeItem: (key: string) => void store.delete(key),
    };

    const removed = forgetProjectMemory('hm-abc123', storage);

    expect(removed).toBe(3);
    expect(keys()).toEqual(['otea.note-draft:other-zzz999', 'otea.language']);
  });

  it.each(['otea', 'talk', 'main', 'es'])(
    'takes nothing else of the device with a project called %s',
    (id) => {
      const others = new Map([
        ['otea.project', 'app'],
        ['otea.language', 'es'],
        ['otea.talk.app.main', 'words for another project'],
        ['otea.note-draft:app', 'a note'],
      ]);
      const store = new Map([...others, [`otea.talk.${id}.main`, 'its words']]);
      const storage = {
        get length() {
          return store.size;
        },
        key: (at: number) => [...store.keys()][at] ?? null,
        getItem: (key: string) => store.get(key) ?? null,
        removeItem: (key: string) => void store.delete(key),
      };

      expect(forgetProjectMemory(id, storage)).toBe(1);
      expect(store).toEqual(others);
    },
  );
});

describe('what the page of a deleted project promises', () => {
  it('lets the list, once read, decide over the answer: none means nothing is kept', async () => {
    stubServer((path) => (path === '/api/projects/kept' ? [] : undefined));
    page = mount(
      <AppTestProvider value={testApp()}>
        <ProjectGone />
      </AppTestProvider>,
    );
    markProjectGone({ id: 'hm', name: 'Hollowmere', status: 'kept' });
    await settle();

    expect(doc().body.textContent).toContain('Nothing of it is kept');
    expect(button('Recover')).toBeUndefined();
    clearProjectGone();
  });

  const show = async (gone: Parameters<typeof markProjectGone>[0]) => {
    // The kept list cannot be read here: what the delete answered decides.
    stubServer();
    page = mount(
      <AppTestProvider value={testApp()}>
        <ProjectGone />
      </AppTestProvider>,
    );
    markProjectGone(gone);
    await settle();
    return doc().body.textContent ?? '';
  };
  afterEach(() => clearProjectGone());

  it('says it is deleted and its folder goes when the holder lets go, when the answer was finishing', async () => {
    const text = await show({ id: 'hm', name: 'Hollowmere', status: 'finishing' });

    expect(text).toContain('as soon as the program that holds it lets go');
    expect(text).not.toContain('Nothing of it is kept');
    expect(button('Recover')).toBeUndefined();
  });

  it('does not promise a restore that will refuse: two folders, or nothing left', async () => {
    const two = await show({
      id: 'hm',
      name: 'Hollowmere',
      status: 'kept',
      conflict: { home: 'a', trash: 'b' },
    });
    expect(two).not.toContain('bring it back with everything');
    expect(button('Recover')).toBeUndefined();
    clearProjectGone();
    const none = await show({ id: 'hm', name: 'Hollowmere', status: 'deleted', nothingKept: true });
    expect(none).toContain('Nothing of it is kept');
    clearProjectGone();
    // A plain «Delete for good» is the normal success: nothing is kept, and Recover is not offered.
    const plain = await show({ id: 'hm', name: 'Hollowmere', status: 'deleted' });
    expect(plain).toContain('Nothing of it is kept');
    expect(button('Recover')).toBeUndefined();
  });
});

describe('the kept list', () => {
  const kept = (over: object) => ({
    id: 'a-1',
    name: 'Alpha',
    deletedAt: '2026-12-01T00:00:00.000Z',
    daysLeft: 12,
    paths: [],
    facts: {},
    folderHeld: false,
    kept: true,
    ...over,
  });

  it('says «less than a day» at the last day, offers a quiet Recover, and offers none where there is nothing to bring back', async () => {
    stubServer((path) =>
      path === '/api/projects/kept'
        ? [
            kept({ id: 'a-1', name: 'Alpha', daysLeft: 0 }),
            kept({ id: 'b-1', name: 'Beta', dataMissing: true }),
          ]
        : undefined,
    );
    page = mount(
      <AppTestProvider value={testApp()}>
        <KeptProjects />
      </AppTestProvider>,
    );
    await settle();

    const text = doc().body.textContent ?? '';
    expect(text).toContain('less than a day left');
    expect(text).toContain('its data folder is gone');
    const recover = [...doc().querySelectorAll('button')].filter(
      (b) => b.textContent === 'Recover',
    );
    expect(recover).toHaveLength(1);
    expect(recover[0]?.className).toContain('quiet');
    expect(recover[0]?.className).not.toContain('primary');
  });
});

describe('a registry that stays busy', () => {
  it('is said in both languages as nothing deleted and to try again, never as an unexpected error', () => {
    const body = {
      error: { code: 'registry_busy', message: 'busy', details: { kind: 'registry_busy' } },
    };
    setLanguage('en');
    expect(serverMessage(body, 503)).toContain('Nothing was deleted');
    setLanguage('es');
    expect(serverMessage(body, 503)).toContain('No se borró nada');
  });
});
