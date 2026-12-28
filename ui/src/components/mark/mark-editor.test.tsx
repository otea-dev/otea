// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_QUERY } from '../../hooks.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
import { type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { Spot } from '../annotate/spot.ts';
import { MarkEditor } from './MarkEditor.tsx';
import type { Marking } from './marks.ts';

// The editor itself: placing a mark and its number, leaving with a note open, undo, dragging, and
// where the focus goes. Dictation is a stand-in that holds words back until told to write them.

const voice = vi.hoisted(() => ({ owed: '', write: undefined as (() => void) | undefined }));
vi.mock('../../voice/Dictation.tsx', async () => {
  const { useRef } = await import('react');
  return {
    useDictation: ({ onText }: { onText: (change: (was: string) => string) => void }) => {
      const send = useRef<() => unknown>(() => undefined);
      return {
        sends: (now: () => unknown) => {
          send.current = now;
          return () => {
            if (!voice.owed) return void send.current();
            voice.write = () => {
              const words = voice.owed;
              voice.owed = '';
              onText((was) => was + words);
              // Sent once the box has drawn the words.
              setTimeout(() => send.current());
            };
          };
        },
        cancel: () => undefined,
        listening: voice.owed !== '',
        closing: false,
        button: null,
        box: null,
      };
    },
  };
});

const draft = (key: string, marking?: Marking): FileDraft => ({
  key,
  file: new File(['png'], `${key}.png`, { type: 'image/png' }),
  role: 'single',
  ...(marking ? { marking } : {}),
});
const ONE: Marking = {
  w: 800,
  h: 600,
  marks: [{ id: -10, spot: { x: 10, y: 10, w: 20, h: 20 }, text: 'first' }],
};

let page: Mounted | undefined;
let marked: Marking[] = [];
let closed = 0;

function Editor({ initial, at }: { initial: FileDraft[]; at: string }) {
  const [drafts, setDrafts] = useState(initial);
  const [open, setOpen] = useState<string | null>(at);
  return (
    <MarkEditor
      drafts={drafts}
      at={open}
      onAt={setOpen}
      onMarks={(key, marking) => {
        marked.push(marking);
        setDrafts((was) => was.map((d) => (d.key === key ? { ...d, marking } : d)));
      }}
      onClose={() => {
        closed += 1;
        setOpen(null);
      }}
    />
  );
}

beforeEach(() => {
  setLanguage('en');
  marked = [];
  closed = 0;
  voice.owed = '';
  voice.write = undefined;
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 800;
      naturalHeight = 600;
      onload: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  );
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const later = async () => {
  await new Promise((done) => setTimeout(done, 40));
  await settle();
};
const one = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const tap = async (selector: string) => {
  await press(one<HTMLButtonElement>(selector));
  await later();
};
const addZone = () => tap('.zm-tools .btn:not(.zm-mark)');
const pressEscape = async () => {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await later();
};
const type = (text: string) => typeInto(one('.zm-note textarea'), text);
const notes = () => marked.at(-1)?.marks.map(({ text }) => text);
const firstMark = () => marked.at(-1)?.marks[0];
const open = async (initial: FileDraft[], at = initial[0]?.key as string) => {
  page = mount(<Editor initial={initial} at={at} />);
  await later();
};

function Covered() {
  const [covers, setCovers] = useState<readonly Spot[]>([]);
  const [drafts] = useState([draft('a')]);
  return (
    <>
      <output>{covers.length}</output>
      <MarkEditor
        drafts={drafts}
        at="a"
        onAt={() => undefined}
        onMarks={() => undefined}
        onClose={() => undefined}
        covering={{ of: () => covers, set: (_, next) => setCovers(next) }}
      />
    </>
  );
}

describe('the mark editor', () => {
  it('covers a part with no note, takes it off again, and undoes that', async () => {
    page = mount(<Covered />);
    await later();
    await tap('.zm-cover');
    await tap('.zm-tools .btn:not(.zm-mark)');
    const count = () => page?.root.querySelector('output')?.textContent;
    expect(count()).toBe('1');
    expect(one('.zm-note')).toBeNull();

    await tap('.zm-covers button');
    expect(count()).toBe('0');
    await tap('.zm-undo');
    expect(count()).toBe('1');
    await tap('[data-bare="cover"]');
    expect(count()).toBe('0');
  });

  it('places a zone, numbered after the marks of the pictures before it', async () => {
    await open([draft('a', ONE), draft('b')], 'b');
    await addZone();
    expect(one('.zm-note .rv-where')?.textContent).toBe('Mark 2');

    await type('second');
    await tap('.zm-note button[type=submit]');
    expect(notes()).toEqual(['second']);
    const spot = firstMark()?.spot;
    expect(spot?.w).toBeGreaterThan(0);
    expect(spot?.h).toBeGreaterThan(0);
    expect(one('.zm-row i')?.textContent).toBe('2');
  });

  it('keeps the open note on «Done», and drops a new mark with no words', async () => {
    await open([draft('a')]);
    await addZone();
    await type('typed, never saved');
    await tap('.zm-done');
    expect(notes()).toEqual(['typed, never saved']);
    expect(closed).toBe(1);

    page?.unmount();
    marked = [];
    await open([draft('b')]);
    await addZone();
    await tap('.zm-done');
    expect(marked).toEqual([]);
    expect(closed).toBe(2);
  });

  it('undoes, and leaves the focus on «Mark» when nothing is left to undo', async () => {
    await open([draft('a')]);
    await addZone();
    await type('gone soon');
    await tap('.zm-note button[type=submit]');
    one<HTMLButtonElement>('.zm-undo')?.focus();
    await tap('.zm-undo');

    expect(notes()).toEqual([]);
    expect(one<HTMLButtonElement>('.zm-undo')?.disabled).toBe(true);
    expect(document.activeElement).toBe(one('.zm-mark'));
  });

  it('moves a mark that is dragged', async () => {
    await open([draft('a', ONE)]);
    const pin = one('[data-pin="-10"]');
    const at = (type: string, x: number, y: number) =>
      act(async () => {
        pin?.dispatchEvent(
          new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }),
        );
      });
    await at('pointerdown', 100, 100);
    await at('pointermove', 180, 140);
    await at('pointerup', 180, 140);

    const moved = firstMark();
    expect(moved?.text).toBe('first');
    expect(moved?.spot.x).toBeGreaterThan(15);
    expect(moved?.spot.y).toBeGreaterThan(12);
    expect(moved?.spot.w).toBeCloseTo(20);
  });

  it('gives the focus to the tool on «Cancel» of a new mark, and on Escape of one', async () => {
    await open([draft('a')]);
    await addZone();
    await tap('.zm-note .rv-composer-acts .btn.quiet');
    expect(document.activeElement).toBe(one('.zm-mark'));

    await addZone();
    // In a narrow window the tools are away while a note is written: they take no focus until the
    // note has gone from the page.
    const tool = one<HTMLButtonElement>('.zm-mark') as HTMLButtonElement;
    const focus = tool.focus.bind(tool);
    tool.focus = () => {
      if (!one('.zm-board')?.hasAttribute('data-writing')) focus();
    };
    await pressEscape();
    expect(document.activeElement).toBe(tool);
  });

  it('keeps the focus in the editor on the way to another picture', async () => {
    await open([draft('a'), draft('b'), draft('c')]);
    const next = () => one<HTMLButtonElement>('.zm-nav button[aria-label="Next picture"]');
    next()?.focus();
    await tap('.zm-nav button[aria-label="Next picture"]');
    expect(document.activeElement).toBe(next());

    // The last one: its button is off, the tool takes the focus.
    await tap('.zm-nav button[aria-label="Next picture"]');
    expect(document.activeElement).toBe(one('.zm-mark'));
  });

  it.each([
    ['«Done»', () => tap('.zm-done')],
    ['Escape', () => pressEscape()],
    ['a press outside', () => tap('.scrim')],
    ['the next picture', () => tap('.zm-nav button[aria-label="Next picture"]')],
  ])('waits for the words still being dictated on %s', async (way, leave) => {
    await open([draft('a'), draft('b')]);
    await addZone();
    await type('typed');
    voice.owed = ' and said';
    await leave();
    expect(closed).toBe(0);
    expect(one('.zm-note')).not.toBeNull();

    await act(async () => voice.write?.());
    await later();
    expect(notes()).toEqual(['typed and said']);
    if (way === 'the next picture') expect(one('.zm-head h2')?.textContent).toBe('b.png');
    else if (way === 'Escape') {
      // Escape closes the open note only.
      expect(one('.zm-note')).toBeNull();
      expect(closed).toBe(0);
    } else expect(closed).toBe(1);
  });
});

// The phone's Back, over a browser history that is a list: its first entry is the page under all.
describe('the mark editor on the phone’s Back', () => {
  let entries: unknown[];
  const back = async () => {
    await act(async () => window.history.back());
    await later();
  };

  beforeEach(() => {
    entries = [null];
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === PHONE_QUERY,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    vi.spyOn(window.history, 'pushState').mockImplementation((state) => void entries.push(state));
    vi.spyOn(window.history, 'state', 'get').mockImplementation(() => entries.at(-1));
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      setTimeout(() => {
        if (entries.length > 1) entries.pop();
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    });
  });

  it('closes the open note alone, keeping its words, then the editor', async () => {
    await open([draft('a')]);
    await addZone();
    await type('typed');
    await back();

    expect(one('.zm-note')).toBeNull();
    expect(notes()).toEqual(['typed']);
    expect(closed).toBe(0);
    await back();
    expect(closed).toBe(1);
    expect(entries).toHaveLength(1);
  });

  it('stays over the page while the note waits for dictated words', async () => {
    await open([draft('a')]);
    await addZone();
    await type('typed');
    voice.owed = ' and said';
    await back();
    expect(one('.zm-note')).not.toBeNull();
    await back();
    expect(closed).toBe(0);
    // The page, the editor and the note: the next Back still has them to take.
    expect(entries).toHaveLength(3);

    await act(async () => voice.write?.());
    await later();
    expect(notes()).toEqual(['typed and said']);
    expect(closed).toBe(0);
    await back();
    expect(closed).toBe(1);
  });
});
