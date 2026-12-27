// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Copy, CopyLoss } from '../../../src/core/copies.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../test-dom.tsx';
import { lossLines, WorkingCopies } from './WorkingCopies.tsx';

// Settings > Disk space: the agents' working copies. No line when there are none, a count and a way
// in when there are some, and a delete that says what it loses before it does anything.

vi.mock('../app/context.tsx', () => ({ useAppPick: () => () => undefined }));

const loss = (over: Partial<CopyLoss> = {}): CopyLoss => ({
  files: 0,
  names: [],
  commits: 0,
  inside: false,
  locked: false,
  unknown: false,
  empty: false,
  half: null,
  hidden: 0,
  unseen: false,
  ...over,
});
const base = {
  repo: undefined,
  branch: 'otea/x',
  committedAt: null,
  removing: false,
  cannotTell: false,
  useUnseen: true,
};
const COPIES = [
  {
    ...base,
    key: 'a:OTEA-1',
    name: 'OTEA-1',
    stamp: 's1',
    loss: loss(),
    group: 'open',
    item: { id: 'OTEA-1', title: 'Open one' },
    situation: { is: 'yours', kind: 'review' },
  },
  {
    ...base,
    key: 'a:by-hand',
    name: 'by-hand',
    stamp: 's2',
    loss: loss({ files: 7, names: ['a.ts', 'b.ts'] }),
    group: 'none',
  },
] as unknown as Copy[];

let page: Mounted | undefined;
let count = 0;
let posted: unknown[] = [];

beforeEach(() => {
  setLanguage('en');
  posted = [];
  vi.stubGlobal('fetch', async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (init.method === 'POST') {
      posted.push(JSON.parse(String(init.body)));
      return json({ deleted: true });
    }
    if (url.includes('/copies/count')) return json({ count });
    if (url.includes('/copies/size')) return json({ bytes: 2048 });
    // Read again for the question: a file more than the list showed, and the stamp of that.
    if (url.includes('/copies/one'))
      return json({
        copy: { ...COPIES[1], stamp: 's3', loss: loss({ files: 8, names: ['a.ts', 'b.ts'] }) },
      });
    return json({ copies: COPIES });
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

async function open(found: number): Promise<HTMLElement> {
  count = found;
  page = mount(<WorkingCopies version={0} connection="live" />);
  await settle();
  return page.root;
}

describe('the working copies in Disk space', () => {
  it('says nothing at all when there are none', async () => {
    expect((await open(0)).textContent).toBe('');
  });

  it('shows one line, then the groups, and deletes only after saying what is lost', async () => {
    const root = await open(2);
    expect(root.textContent).toContain('2 working copies of the agents');

    await press(buttonNamed(root, 'See'));
    await settle();
    const text = () => document.body.textContent ?? '';
    expect(text()).toContain('Waits for your review');
    // An open task's copy has no way to delete it.
    expect(document.querySelector('[aria-label="Delete the copy OTEA-1"]')).toBeNull();

    await press(
      document.querySelector<HTMLButtonElement>('[aria-label="Delete the copy by-hand"]'),
    );
    await settle();
    expect(text()).toContain('8 files not saved in git are lost: a.ts, b.ts and 6 more');
    expect(text()).toContain('Otea cannot tell whether an agent is working in it.');
    expect(text()).toContain('The branch otea/x stays.');
    expect(text()).toContain('This cannot be undone.');
    expect(posted).toEqual([]);

    await press(buttonNamed(document.body, 'Delete the copy'));
    await settle();
    expect(posted).toEqual([{ key: 'a:by-hand', stamp: 's3' }]);
  });

  it('says it cannot tell, and says nothing is lost only when it knows', () => {
    expect(lossLines({ loss: loss({ unknown: true }) }).join()).toContain('cannot tell');
    expect(lossLines({ loss: loss({ unknown: true }) }).join()).not.toContain('Nothing to lose');
    expect(lossLines({ loss: loss({ commits: 2 }) })[0]).toContain('2 commits');
    expect(lossLines({ loss: loss() })[0]).toContain('Nothing to lose');
  });
});
