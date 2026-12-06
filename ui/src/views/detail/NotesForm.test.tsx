// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, typeInto } from '../../test-dom.tsx';
import { NotesForm } from './NotesForm.tsx';

// The notes form drawn from «Devolver…» or «Dejar una nota»: Send stays off until there are words
// to send, so an empty send-back never reaches the agent.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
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

describe('the notes form', () => {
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

  it('lets a send-back go with no words when the review’s comments carry it (P4-7)', async () => {
    const onSend = vi.fn();
    const { send } = form(onSend, 'Tus comentarios van con la devolución');
    expect(send()?.disabled).toBe(false);

    await press(send());
    expect(onSend).toHaveBeenCalledWith('');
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
