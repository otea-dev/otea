// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { forgetPhoneNote } from '../phone-offer.ts';
import { PhoneDoor } from '../shell/Rail.tsx';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press } from '../test-dom.tsx';
import { PhoneNote } from './PhoneNote.tsx';

// The phone is told when an agent has taken a task and none is paired, in one quiet card with one
// tap to the pairing; what it promises is what the server says a phone gets.
const offer = { paired: false, taken: true, notices: false };
const review = [{ kind: 'review' as const, ref: 'A-1', title: 'Fix', since: null }];

describe('the phone note', () => {
  let mounted: Mounted | undefined;
  const drawn = (over: Parameters<typeof testApp>[0] = {}, node = <PhoneNote />) =>
    mount(
      <AppTestProvider value={testApp({ phoneOffer: offer, ...over })}>{node}</AppTestProvider>,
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
    expect(mounted.root.textContent).not.toContain('Además te avisa');
    mounted.unmount();

    mounted = drawn({ phoneOffer: { ...offer, notices: true } });
    expect(mounted.root.textContent).toContain('Además te avisa cuando algo te espera');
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

  it('is not shown before an agent took a task, with a phone paired, on the phone or to a paired device', () => {
    for (const over of [
      { phoneOffer: { ...offer, taken: false } },
      { phoneOffer: { ...offer, paired: true } },
      { phoneOffer: undefined },
      { phone: true },
      { session: { canWrite: true, canConfigure: false, canManageDevices: false } },
    ]) {
      mounted = drawn(over);
      expect(mounted.root.textContent).toBe('');
      mounted.unmount();
    }
  });

  it('has a fixed way in while none is paired, which is gone once one is', async () => {
    const go = vi.fn();
    mounted = drawn({ go, phoneOffer: { ...offer, taken: false } }, <PhoneDoor />);
    const door = mounted.root.querySelector('button');
    expect(door?.getAttribute('aria-label')).toBe('Usar Otea en el teléfono');
    await press(door);
    expect(go).toHaveBeenCalledWith({ view: 'lan' });
    mounted.unmount();

    mounted = drawn({ phoneOffer: { ...offer, paired: true } }, <PhoneDoor />);
    expect(mounted.root.querySelector('button')).toBeNull();
  });
});
