// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import { installDictation } from '../../voice/controller.ts';
import { fakeDictation, securePage } from '../../voice/testing.ts';
import { NotesForm } from './NotesForm.tsx';

// The notes form drawn from «Devolver…» or «Dejar una nota»: Send stays off until there are words
// to send, so an empty send-back never reaches the agent.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.useRealTimers();
  setLanguage('en');
});

const form = (onSend: (text: string) => void, optional?: string) => {
  setLanguage('es');
  page = mount(
    <NotesForm
      open
      agent="Mender"
      why={null}
      button={null}
      belowTop={null}
      onSend={onSend}
      onCancel={() => undefined}
      onGone={() => undefined}
      optional={optional}
    />,
  );
  const root = page.root;
  return {
    send: () => buttonNamed(root, 'Enviar'),
    box: () => root.querySelector('textarea'),
  };
};

// The form as a page holds it: open or closing, and there or taken off.
let set: (next: { open: boolean; there: boolean }) => void = () => undefined;
function Closing({ onGone }: { onGone: () => void }) {
  const [state, setState] = useState({ open: true, there: true });
  set = setState;
  return state.there ? (
    <NotesForm
      open={state.open}
      agent="Mender"
      why={null}
      button={null}
      belowTop={null}
      onSend={() => undefined}
      onCancel={() => undefined}
      onGone={onGone}
    />
  ) : null;
}

describe('the notes form', () => {
  it('taken off the page before it finished opening, moves nothing afterwards', () => {
    vi.useFakeTimers();
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    form(() => undefined);
    page?.unmount();
    page = undefined;
    vi.advanceTimersByTime(1000);
    expect(scroll).not.toHaveBeenCalled();
    scroll.mockRestore();
  });

  it('keeps Send off until there is text, and sends it trimmed', async () => {
    const onSend = vi.fn();
    const { send, box } = form(onSend);
    expect(send()?.disabled).toBe(true);

    await typeInto(box(), '   ');
    expect(send()?.disabled).toBe(true);

    await typeInto(box(), '  El último lobo se queda.  ');
    expect(send()?.disabled).toBe(false);
    await press(send());
    expect(onSend).toHaveBeenCalledWith('El último lobo se queda.');

    await typeInto(box(), '');
    expect(send()?.disabled).toBe(true);
  });

  // D-33d880: a person on the keys sent the notes of a send-back without leaving the box.
  it('sends on Ctrl+Enter or Cmd+Enter, never on Enter alone, never with nothing written', async () => {
    const onSend = vi.fn();
    const { box } = form(onSend);
    const key = async (init: KeyboardEventInit) => {
      await act(async () => {
        box()?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }),
        );
      });
    };
    await key({ ctrlKey: true });
    expect(onSend).not.toHaveBeenCalled();

    await typeInto(box(), '  Falta el borde.  ');
    await key({});
    expect(onSend).not.toHaveBeenCalled();
    await key({ ctrlKey: true });
    expect(onSend).toHaveBeenCalledWith('Falta el borde.');
    await key({ metaKey: true });
    expect(onSend).toHaveBeenCalledTimes(2);
  });

  // D-adf8e5, D-3ba7d2: at 150% zoom the box opened below the window's edge and nothing scrolled to
  // it; the press seemed to do nothing. Once open it brings itself into view.
  it('scrolls itself into view when it opens', async () => {
    const scrolled = vi.fn();
    const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
    const was = proto.scrollIntoView;
    proto.scrollIntoView = scrolled;
    try {
      form(vi.fn());
      await act(async () => {
        await new Promise((done) => setTimeout(done, 300));
      });
      expect(scrolled).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }));
    } finally {
      proto.scrollIntoView = was;
    }
  });

  // The decision's bar covers the foot of the window: scrolled into view by its own box alone, the
  // form kept its send button under it.
  it('scrolls clear of the decision’s bar', async () => {
    const bar = document.createElement('div');
    bar.className = 'd-decide';
    bar.getBoundingClientRect = () => ({ height: 56 }) as DOMRect;
    document.body.append(bar);
    const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
    const was = proto.scrollIntoView;
    let clear = 0;
    proto.scrollIntoView = function (this: HTMLElement) {
      clear = Number.parseFloat(this.style.scrollMarginBottom);
    };
    try {
      form(vi.fn());
      await act(async () => {
        await new Promise((done) => setTimeout(done, 300));
      });
      expect(clear).toBeGreaterThanOrEqual(56);
    } finally {
      proto.scrollIntoView = was;
      bar.remove();
    }
  });

  it('lets a send-back go with no words when the review’s comments carry it (P4-7)', async () => {
    const onSend = vi.fn();
    const { send } = form(onSend, 'Tus comentarios van con la devolución');
    expect(send()?.disabled).toBe(false);

    await press(send());
    expect(onSend).toHaveBeenCalledWith('');
  });

  // Its parent keeps the form until told it is gone: a form taken off the page mid-close that said
  // nothing would be drawn again when the page comes back.
  it('taken off the page while it closes, says it is gone once, at that moment', async () => {
    vi.useFakeTimers();
    const onGone = vi.fn();
    page = mount(<Closing onGone={onGone} />);
    act(() => set({ open: false, there: true }));
    expect(onGone).not.toHaveBeenCalled();
    act(() => set({ open: false, there: false }));
    expect(onGone).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  // The list moves under a tap (an approval takes its row away): the form says whose notes these
  // are, so a send-back that is about to go to another item shows it before it goes.
  it('says which item the notes go to', () => {
    setLanguage('en');
    page = mount(
      <NotesForm
        open
        item="CHA-9"
        agent="Mender"
        why={null}
        button={null}
        belowTop={null}
        onSend={() => undefined}
        onCancel={() => undefined}
        onGone={() => undefined}
      />,
    );
    expect(page.root.querySelector('.margin-label')?.textContent).toContain('CHA-9');
  });
});

// The send-back's words can be spoken, as the words of the review and of the phone's boxes can.
describe('dictating in the notes form', () => {
  afterEach(() => {
    page?.unmount();
    page = undefined;
    installDictation(null);
    vi.unstubAllGlobals();
  });

  it('writes the words in the box and sends them only when the person does', async () => {
    securePage(vi, true);
    const fake = fakeDictation();
    installDictation(fake.deps);
    const onSend = vi.fn();
    const { send, box } = form(onSend);
    const mic = () => page?.root.querySelector<HTMLButtonElement>('.vc-mic');

    await press(mic());
    for (let i = 0; i < 400 && !page?.root.querySelector('.vc-strip[data-kind="listening"]'); i++)
      await settle();
    await act(async () => fake.speak());
    await settle();
    await press(mic());
    for (let i = 0; i < 400 && !box()?.value; i++) await settle();

    expect(box()?.value).toBe('mundo entero.');
    expect(onSend).not.toHaveBeenCalled();
    await press(send());
    expect(onSend).toHaveBeenCalledWith('mundo entero.');
  });
});
