// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { ItemView } from '../../types.ts';
import { DropDialog } from './BoardSections.tsx';

// D-1af9f1 (real-n2): after picking «No longer needed» the dialog still refused with «Write why»:
// the motive alone says it. Where no motive is offered, a reason is still asked.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

const item = { id: 'CAM-16', title: 'Retry bookings' } as ItemView;
const motives = [
  { to: 'dropped', name: 'No longer needed' },
  { to: 'duplicate', name: 'Duplicate' },
];

const chip = (name: string) =>
  [...(page?.root.ownerDocument.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent === name,
  );
const discard = () => chip('Discard');
const alert = () => page?.root.ownerDocument.querySelector('[role="alert"]')?.textContent ?? '';

describe('discarding an item', () => {
  it('needs no typed text once a motive is picked: the motive is the reason', async () => {
    const dropped: [string, string][] = [];
    page = mount(
      <DropDialog
        open
        item={item}
        choices={motives}
        onClose={() => undefined}
        onDrop={(choice, reason) => dropped.push([choice.to, reason])}
      />,
    );
    await settle();
    await press(discard());
    // Nothing picked yet: it says to pick one, and sends nothing.
    expect(alert()).toContain('Pick a motive');
    expect(dropped).toEqual([]);
    await press(chip('No longer needed'));
    await press(discard());
    expect(dropped).toEqual([['dropped', 'No longer needed']]);
  });

  it('asks for a reason where there is no motive to pick', async () => {
    const dropped: string[] = [];
    page = mount(
      <DropDialog
        open
        item={item}
        choices={[{ to: 'dropped', name: 'Dropped' }]}
        onClose={() => undefined}
        onDrop={(_, reason) => dropped.push(reason)}
      />,
    );
    await settle();
    await press(discard());
    expect(alert()).toContain('Write why');
    expect(dropped).toEqual([]);
  });
});
