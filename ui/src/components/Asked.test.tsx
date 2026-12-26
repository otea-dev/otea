// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { ago } from '../derive/fixtures.ts';
import type { PendingEntry } from '../pending.ts';
import { renderIn, testApp } from '../shell/test-app.ts';
import { buttonNamed, mount, press, settle, stubServer } from '../test-dom.tsx';
import type { ProjectOverview } from '../types.ts';
import { TeEspera } from '../views/hablar/TeEspera.tsx';
import { AskedAbout, PutAway } from './Asked.tsx';
import { elsewhereBlocks } from './ProjectsInbox.tsx';

const asked: PendingEntry = {
  kind: 'assistant',
  ref: '14',
  title: 'Your answers were saved.',
  since: ago(30),
  by: 'sol',
  text: 'Your answers were saved in CAM-3. Shall I hand them on?',
  options: ['Yes', 'No'],
  turn: 9,
  about: 'CAM-3',
  aboutClosed: 'done',
};
const waiting = (entries: PendingEntry[]) => ({
  count: entries.length,
  entries,
  blocks: [],
  queues: [],
  assistant: null,
});

afterEach(() => vi.unstubAllGlobals());

describe('a question of the assistant’s where it is listed', () => {
  it('leads with what is asked, and says the item it names is closed', () => {
    const html = renderIn(
      testApp(),
      <TeEspera
        pending={waiting([asked, { kind: 'review', ref: 'CAM-6', title: 'x', since: ago(9) }])}
        onJump={() => undefined}
      />,
    );

    expect(html.indexOf('Shall I hand them on?')).toBeGreaterThan(-1);
    expect(html.indexOf('Shall I hand them on?')).toBeLessThan(
      html.indexOf('Your answers were saved'),
    );
    expect(html).toContain('CAM-3 is already done');
  });

  it('is put away from its row, and a card is not offered that', async () => {
    const sent = stubServer();
    const page = mount(
      <AppTestProvider value={testApp()}>
        <PutAway entry={asked} />
        <PutAway entry={{ ...asked, ref: '15', card: 'drop' }} />
      </AppTestProvider>,
    );

    expect(page.root.querySelectorAll('button')).toHaveLength(1);
    await press(buttonNamed(page.root, 'No longer needed'));
    // a second tap before the row goes sends nothing more
    await press(buttonNamed(page.root, 'No longer needed'));
    await settle();

    expect(sent).toHaveLength(1);
    expect(sent).toMatchObject([
      { url: expect.stringContaining('/messages/14/answer'), body: { dismiss: true } },
    ]);
    page.unmount();
  });

  it('is said on the page of the item it is about, and on no other', () => {
    const app = testApp({ pending: waiting([asked]) });

    const own = renderIn(app, <AskedAbout item="CAM-3" />);
    expect(own).toContain('open question about this item');
    expect(own).toContain('Shall I hand them on?');
    expect(own).toContain('href="#/');
    expect(renderIn(app, <AskedAbout item="CAM-4" />)).toBe('');
  });
});

// In «all the projects», another project's question is listed with no button of its own.
describe('another project’s question of the assistant’s', () => {
  it('leads with what is asked and says the item is closed', () => {
    const blocks = elsewhereBlocks({
      id: 'other',
      name: 'Other',
      waiting: [],
      asking: [asked],
      paths: [],
    } as unknown as ProjectOverview);
    const html = renderIn(
      testApp(),
      <>{blocks.map((b) => (b.kind === 'row' ? <div key={b.key}>{b.content}</div> : null))}</>,
    );

    expect(html.indexOf('Shall I hand them on?')).toBeLessThan(
      html.indexOf('Your answers were saved'),
    );
    expect(html).toContain('CAM-3 is already done');
  });
});
