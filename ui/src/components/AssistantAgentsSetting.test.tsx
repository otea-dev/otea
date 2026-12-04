// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, press, stubServer } from '../test-dom.tsx';
import { AssistantAgentsSetting } from './AssistantAgentsSetting.tsx';

// D-83cf99: Configuración › You says whether the assistant may start agents, and a tap saves it.

let page: Mounted | undefined;
beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const choice = (name: string) =>
  [...(page?.root.querySelectorAll<HTMLButtonElement>('[role=radio]') ?? [])].find(
    (b) => b.textContent === name,
  );

describe('the assistant may start agents, in Configuración', () => {
  it('offers yes, ask me and no, with the saved one pressed and what it means said under them', () => {
    page = mount(<AssistantAgentsSetting value="ask" canWrite onChanged={() => undefined} />);

    expect(
      [...page.root.querySelectorAll('[role=radio]')].map((b) => [
        b.textContent,
        b.getAttribute('aria-checked'),
      ]),
    ).toEqual([
      ['Yes', 'false'],
      ['Ask me', 'true'],
      ['No', 'false'],
    ]);
    expect(page.root.textContent).toContain('It asks you first, with one tap');
  });

  it('saves a tap on the desk, says it, and tells the page to read the settings again', async () => {
    const sent = stubServer((path) =>
      path.endsWith('/project/assistant-agents') ? { assistantAgents: 'no' } : undefined,
    );
    let changed = 0;
    page = mount(<AssistantAgentsSetting value="yes" canWrite onChanged={() => changed++} />);

    await press(choice('No'));

    const post = sent.find(({ url }) => url.endsWith('/project/assistant-agents'));
    expect(post?.method).toBe('POST');
    expect(post?.body).toEqual({ mode: 'no' });
    expect(changed).toBe(1);
    expect(choice('No')?.getAttribute('aria-checked')).toBe('true');
    expect(page.root.textContent).toContain('It starts none');
  });

  it('is read only where the page cannot write', () => {
    page = mount(
      <AssistantAgentsSetting value="yes" canWrite={false} onChanged={() => undefined} />,
    );
    expect(choice('No')?.disabled).toBe(true);
  });
});
