// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuideView } from '../../../src/core/guide.ts';
import { AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { forgetPhoneNote } from '../phone-offer.ts';
import type { Agent } from '../presence.ts';
import { PhoneDoor } from '../shell/Rail.tsx';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press } from '../test-dom.tsx';
import { PhoneNote } from './PhoneNote.tsx';

const guideWith = (o: Partial<GuideView>): GuideView => ({
  on: true,
  seen: [],
  lastToldAt: null,
  updated: false,
  now: '2026-12-20T10:00:00Z',
  ...o,
});

// The phone is told when an agent has taken a task and none is paired, in one quiet card with one
// tap to the pairing; what it promises is what the server says a phone gets.
const offer = { paired: false as const, taken: true, notices: false };
const review = [{ kind: 'review' as const, ref: 'A-1', title: 'Fix', since: null }];
// An agent is connected: without one the desk says «No agent connected» and offers no phone.
const here: Agent = {
  name: 'kiln',
  harness: null,
  holding: [],
  lastSeen: new Date(NOW).toISOString(),
  live: true,
};

describe('the phone note', () => {
  let mounted: Mounted | undefined;
  // The guide is off unless a case says otherwise: with it on, the first task's moment says the phone
  // (see «one idea, one place» below).
  const drawn = (over: Parameters<typeof testApp>[0] = {}, node = <PhoneNote />) =>
    mount(
      <AppTestProvider
        value={testApp({
          phoneOffer: offer,
          agents: [here],
          guide: guideWith({ on: false }),
          ...over,
        })}
      >
        {node}
      </AppTestProvider>,
    );

  beforeEach(() => {
    window.localStorage.clear();
    forgetPhoneNote();
    setLanguage('es');
  });
  afterEach(() => {
    mounted?.unmount();
    mounted = undefined;
    vi.unstubAllGlobals();
    setLanguage('en');
  });

  it('says what a phone gives, in the person’s language, and opens the pairing in one tap', async () => {
    const go = vi.fn();
    mounted = drawn({ go });

    expect(mounted.root.textContent).toContain('Puedes alejarte');
    expect(mounted.root.textContent).toContain('lees, respondes y apruebas');
    await press(buttonNamed(mounted.root, 'Emparejar tu teléfono'));

    expect(go).toHaveBeenCalledWith({ view: 'lan' });
  });

  // On the home network a phone reads, answers and approves, and is told nothing.
  it('promises notices only when the server says a phone gets them', () => {
    mounted = drawn();
    expect(mounted.root.textContent).toContain('no manda avisos');
    expect(mounted.root.textContent).not.toContain('Puede mandarte avisos');
    mounted.unmount();

    // Over HTTPS it can send them, once the person turns them on in the phone: never «te avisa».
    mounted = drawn({ phoneOffer: { ...offer, notices: true } });
    expect(mounted.root.textContent).toContain('Puede mandarte avisos cuando los actives en él');
    expect(mounted.root.textContent).not.toContain('no manda avisos');
  });

  it('is in English too, and is the same card in both languages', () => {
    setLanguage('en');
    mounted = drawn();

    expect(mounted.root.textContent).toContain('You can step away');
    expect(mounted.root.textContent).toContain('read, answer and approve');
    expect(mounted.root.textContent).toContain('those need Tailscale');
  });

  it('is put away once, comes back once at the first review, and then never', async () => {
    mounted = drawn();
    await press(buttonNamed(mounted.root, 'Ahora no'));
    expect(mounted.root.textContent).toBe('');
    mounted.unmount();

    // A review waits: it comes back, for that.
    mounted = drawn({ pending: { entries: review } as never });
    expect(mounted.root.textContent).toContain('Esta revisión se puede hacer desde el teléfono');
    await press(buttonNamed(mounted.root, 'Ahora no'));
    expect(mounted.root.textContent).toBe('');
    mounted.unmount();

    // Never again, review or not, and not after the page is read again.
    forgetPhoneNote();
    for (const pending of [undefined, { entries: review } as never]) {
      mounted = drawn({ pending });
      expect(mounted.root.textContent).toBe('');
      mounted.unmount();
    }
  });

  // The pairing the note offers is what it was for: it is put away too, and the rail's way in stays.
  it('is put away by the pairing it offers', async () => {
    const go = vi.fn();
    mounted = drawn({ go });
    await press(buttonNamed(mounted.root, 'Emparejar tu teléfono'));
    mounted.unmount();

    mounted = drawn({ go });
    expect(mounted.root.textContent).toBe('');
    mounted.unmount();
    mounted = drawn({ go }, <PhoneDoor />);
    expect(mounted.root.querySelector('button')).not.toBeNull();
  });

  it('is put away on this page when another tab puts it away', async () => {
    mounted = drawn();
    expect(mounted.root.textContent).toContain('Puedes alejarte');

    window.localStorage.setItem('otea.phoneNote', JSON.stringify({ first: true, review: false }));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'otea.phoneNote' }));
    });

    expect(mounted.root.textContent).toBe('');
  });

  // «No agent connected» is said then: no phone beside it. A review waiting is already there.
  it('is not shown beside «No agent connected», unless a review waits', () => {
    mounted = drawn({ agents: [] });
    expect(mounted.root.textContent).toBe('');
    mounted.unmount();

    mounted = drawn({ agents: [{ ...here, live: false }] });
    expect(mounted.root.textContent).toBe('');
    mounted.unmount();

    mounted = drawn({ agents: [], pending: { entries: review } as never });
    expect(mounted.root.textContent).toContain('Esta revisión se puede hacer desde el teléfono');
  });

  it('is not shown before an agent took a task, with a phone paired, on the phone or to a paired device', () => {
    for (const over of [
      { phoneOffer: { ...offer, taken: false } },
      { phoneOffer: { paired: true as const } },
      { phoneOffer: undefined },
      { phone: true },
      { session: { canWrite: true, canConfigure: false, canManageDevices: false } },
    ]) {
      mounted = drawn(over);
      expect(mounted.root.textContent).toBe('');
      mounted.unmount();
    }
  });

  // One idea, one place: the first task's moment of the guide carries the same sentence and the same
  // tap to pair, so the card keeps quiet once that moment was really seen, and nobody reads it twice.
  // Until then (the guide on and the moment not told yet, off, or known from the history) the card says
  // it: the phone is never left unsaid (the review's finding 2). The review's second chance is another
  // idea, and the way in stays whatever the guide does.
  describe('and the on-screen guide', () => {
    const task = (how: 'told' | 'known') => ({
      id: 'task' as const,
      at: '2026-12-01T10:00:00Z',
      how,
    });

    it('says it itself while the guide has not told the first task, so the phone is never left unsaid', () => {
      mounted = drawn({ guide: guideWith({ on: true }) });
      expect(mounted.root.textContent).toContain('Puedes alejarte');
      mounted.unmount();
      // Not read yet: it waits, never showing for an instant and going.
      mounted = drawn({ guide: undefined });
      expect(mounted.root.textContent).toBe('');
    });

    it('keeps quiet once the guide told it, never to say it twice', () => {
      mounted = drawn({ guide: guideWith({ on: true, seen: [task('told')] }) });
      expect(mounted.root.textContent).toBe('');
      mounted.unmount();
      // Told, and then the guide was turned off: still told.
      mounted = drawn({ guide: guideWith({ on: false, seen: [task('told')] }) });
      expect(mounted.root.textContent).toBe('');
    });

    it('says it itself with the guide off, or when the person had lived the moment already', () => {
      mounted = drawn({ guide: guideWith({ on: false }) });
      expect(mounted.root.textContent).toContain('Puedes alejarte');
      mounted.unmount();
      mounted = drawn({ guide: guideWith({ on: true, seen: [task('known')] }) });
      expect(mounted.root.textContent).toContain('Puedes alejarte');
    });

    it('keeps the review’s second chance, and the way in, whatever the guide does', () => {
      mounted = drawn({
        guide: guideWith({ on: true, seen: [task('told')] }),
        pending: { entries: review } as never,
      });
      expect(mounted.root.textContent).toContain('Esta revisión se puede hacer desde el teléfono');
      mounted.unmount();
      mounted = drawn({ guide: guideWith({ on: true }) }, <PhoneDoor />);
      expect(mounted.root.querySelector('button')).not.toBeNull();
    });
  });

  it('has a fixed way in while none is paired, which is gone once one is', async () => {
    const go = vi.fn();
    mounted = drawn({ go, phoneOffer: { ...offer, taken: false } }, <PhoneDoor />);
    const door = mounted.root.querySelector('button');
    expect(door?.getAttribute('aria-label')).toBe('Usar Otea en el teléfono');
    await press(door);
    expect(go).toHaveBeenCalledWith({ view: 'lan' });
    mounted.unmount();

    mounted = drawn({ phoneOffer: { paired: true } }, <PhoneDoor />);
    expect(mounted.root.querySelector('button')).toBeNull();
  });
});
