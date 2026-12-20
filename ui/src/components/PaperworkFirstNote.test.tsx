// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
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

const settings = (firstNote: boolean) => ({
  paperwork: { mode: 'otea', dismissed: false, proposal: false, firstNote },
});
const open = async (firstNote: boolean, app: object = {}) => {
  const sent = stubServer((path) =>
    path.endsWith('/project/settings') ? settings(firstNote) : undefined,
  );
  page = mount(
    <AppTestProvider value={testApp({ now: 0, version: 1, ...app })}>
      <PaperworkFirstNote />
    </AppTestProvider>,
  );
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
