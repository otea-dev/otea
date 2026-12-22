// @vitest-environment happy-dom
// Each state dictation can be in against one thing that happens to it, then what the computer does
// with what is still asked of it. One rule for what was said into the first box: it ends written in
// that box, every word once and in order; or held with an offer on screen; or said as lost; or let go
// by the person. And one for a send: it does not go without words the person has not let go of.
//
// Not covered here: the wait of a send running out (send.test.tsx), two things happening one after
// the other, the transport to the computer (computer.ts, faked) or the model on this device, and
// what is only drawn (no frame runs: the underline is unheard.test.tsx's).
import { act, useReducer, useRef, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount } from '../test-dom.tsx';
import { dictation, installDictation } from './controller.ts';
import { useDictation } from './Dictation.tsx';
import { EngineError, type ListeningEvents } from './engine.ts';
import { fakeDictation, securePage } from './testing.ts';
import { VoiceShell } from './VoiceShell.tsx';

// The notices said, each with the listening whose failure it came with: the first box's is 0.
const notices = vi.hoisted(() => ({
  said: [] as { msg: string; of: number | null }[],
  failing: null as number | null,
}));
vi.mock('../kit/index.ts', async (actual) => ({
  ...(await actual<typeof import('../kit/index.ts')>()),
  toast: ({ msg }: { msg: string }) => notices.said.push({ msg, of: notices.failing }),
}));

// Nothing here waits on the real clock: the page's timers are the test's, no frame is drawn (the
// strip and the underline only move), and a turn is the loop's next round. Hundreds of cases run.
const turns = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      vi.advanceTimersByTime(1);
    }
  });
};
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await turns();
};

// What is said into the first box, as the computer writes it whole.
const WHOLE = 'alfa beta gamma.';
const SAID = WHOLE.split(' ');

// The computer as computer.ts shows itself to the controller. Each listening is a session of its
// own; what is asked of it (the last words, held audio again) waits for the test to answer.
function computer() {
  interface Session {
    events: ListeningEvents;
    broke: 'passing' | 'lasting' | null;
    ask: { resolve(words: string): void; reject(error: unknown): void } | null;
    heard: boolean;
    over: boolean;
  }
  const sessions: Session[] = [];
  const listen = (_model: string, _lang: string, events: ListeningEvents) => {
    const session: Session = { events, broke: null, ask: null, heard: false, over: false };
    sessions.push(session);
    const asked = () =>
      new Promise<string>((resolve, reject) => {
        session.ask = { resolve, reject };
      });
    return {
      feed: () => undefined,
      firm: () => (session.heard ? 'alfa' : ''),
      stop: asked,
      cancel: () => {
        session.ask = null;
        session.over = true;
      },
      unheard: () =>
        session.broke === 'passing'
          ? session.heard
            ? ('all' as const)
            : null
          : session.broke === 'lasting' && session.heard
            ? ('gone' as const)
            : null,
      again: () => {
        session.broke = null;
        return asked();
      },
      stalled: async () => false,
    };
  };
  const waiting = () => sessions.find((session) => session.ask !== null);
  return {
    listen,
    waiting,
    // Whether anything was said into the first box, and whether that audio is still to be written
    // after a failure a try can get past.
    heard: () => sessions[0]?.heard === true,
    holds: () => sessions[0]?.broke === 'passing' && !sessions[0].over,
    // Words of the first box are said and begin to come back.
    hears: async () => {
      const session = sessions[0];
      if (!session) return;
      session.heard = true;
      await act(async () =>
        session.events.onText([
          { text: 'alfa', firm: true },
          { text: 'beta', firm: false },
        ]),
      );
      await turns();
    },
    words: async () => {
      const session = sessions[0];
      if (!session?.heard || session.over) return;
      await act(async () =>
        session.events.onText([
          { text: 'alfa beta', firm: true },
          { text: 'gamma.', firm: false },
        ]),
      );
      await turns();
    },
    answer: async () => {
      const session = waiting();
      const ask = session?.ask;
      if (!session || !ask) return;
      session.ask = null;
      session.over = true;
      await act(async () => ask.resolve(session.heard ? WHOLE : ''));
      await turns();
    },
    // A failure the next try can get past, or one it cannot.
    fail: async (kind: 'passing' | 'lasting') => {
      const session = waiting() ?? sessions.findLast((each) => !each.over);
      if (!session) return;
      const ask = session.ask;
      session.ask = null;
      session.broke = kind;
      if (kind === 'lasting') session.over = true;
      const error = new EngineError(kind === 'passing' ? 'unreachable' : 'memory');
      notices.failing = sessions.indexOf(session);
      await act(async () => (ask ? ask.reject(error) : session.events.onError(error)));
      await turns();
      notices.failing = null;
    },
  };
}

interface Sent {
  box: string;
  text: string;
  // Whether it might go without some of the words: they were let go of, or already said as lost.
  excused: boolean;
}

let drafts: Record<string, string>;
let sent: Sent[];
let released: boolean;
let excusedPress: boolean;
let change: (to: Partial<Where>) => void;

interface Where {
  there: boolean;
  topic: 't1' | 't2';
  can: boolean;
}

// Said as lost of the first box's audio, not of another's.
const lostSaid = () =>
  notices.said.some(({ msg, of }) => of === 0 && msg.startsWith('Puede que parte'));

function Box({
  name,
  stays,
  can,
  close,
}: {
  name: string;
  stays: boolean;
  can: boolean;
  close: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const voice = useDictation({
    field,
    box: name,
    stays,
    onText: (next) => {
      drafts[name] = next(drafts[name] ?? '');
      draw();
    },
  });
  const give = () => {
    if (!can) return false;
    const text = drafts[name] ?? '';
    if (text.trim() === '') return false;
    sent.push({ box: name, text, excused: released || excusedPress });
    drafts[name] = '';
    draw();
    if (!stays) close();
    return true;
  };
  const submit = voice.sends(give);
  return (
    <div data-box={name === 'b' ? 'b' : 'a'}>
      <textarea
        ref={field}
        value={drafts[name] ?? ''}
        onChange={(event) => {
          drafts[name] = event.target.value;
          draw();
        }}
      />
      {voice.button}
      {voice.box}
      <button type="button" className="send" data-closing={voice.closing} onClick={submit}>
        send
      </button>
      <button type="button" className="cancel" onClick={voice.cancel}>
        cancel
      </button>
    </div>
  );
}

function Page({ stays }: { stays: boolean }) {
  const [at, set] = useState<Where>({ there: true, topic: 't1', can: true });
  change = (to) => set((was) => ({ ...was, ...to }));
  return (
    <>
      {at.there ? (
        <Box name={at.topic} stays={stays} can={at.can} close={() => change({ there: false })} />
      ) : null}
      <Box name="b" stays={stays} can close={() => undefined} />
      <VoiceShell />
    </>
  );
}

let page: Mounted | undefined;
let fake: ReturnType<typeof fakeDictation>;
let remote: ReturnType<typeof computer>;
let openMic: () => void;

// The panel's own chunk comes once, not in the middle of a case.
beforeAll(async () => {
  await import('./panel.tsx');
});
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  setLanguage('es');
  globalThis.localStorage?.clear();
  securePage(vi, true);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  fake = fakeDictation();
  remote = computer();
  installDictation({
    ...fake.deps,
    where: 'computer',
    engine: { ...fake.deps.engine, listen: remote.listen },
  });
  drafts = {};
  sent = [];
  notices.said.length = 0;
  notices.failing = null;
  released = false;
  excusedPress = false;
  openMic = () => undefined;
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
  installDictation(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const until = async (check: () => unknown) => {
  for (let i = 0; i < 100 && !check(); i++) await turns();
};
const where = async (to: Partial<Where>) => {
  await act(async () => change(to));
  await turns();
};
const tap = async (selector: string) => {
  const el = $(selector);
  if (el) await press(el);
  await turns();
};
const send = async () => {
  excusedPress = lostSaid();
  await tap('[data-box="a"] .send');
};
const offer = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '.vc-strip:not([data-leaving]) button, .vc-shell button',
    ),
  ].find((button) => button.textContent?.trim() === 'Reintentar');

const listening = async () => {
  await tap('[data-box="a"] .vc-mic');
  await until(() => $('.vc-strip[data-kind="listening"]'));
  await act(async () => fake.speak());
  await remote.hears();
};

const STATES = {
  preparing: async () => {
    openMic = fake.wait('mic');
    await tap('[data-box="a"] .vc-mic');
  },
  listening,
  finishing: async () => {
    await listening();
    await tap('[data-box="a"] .vc-mic');
  },
  'finishing, a send waiting': async () => {
    await listening();
    await send();
  },
  'error, audio held': async () => {
    await listening();
    await remote.fail('passing');
    await turns();
  },
  'error, audio lost': async () => {
    await listening();
    await remote.fail('lasting');
    await turns();
  },
} satisfies Record<string, () => Promise<void>>;

// What each state must be before anything happens to it: a case that never got there proves nothing.
const REACHED: Record<keyof typeof STATES, object> = {
  preparing: { kind: 'preparing', said: false, waiting: false },
  listening: { kind: 'listening', said: true, waiting: false },
  finishing: { kind: 'finishing', said: true, waiting: false },
  'finishing, a send waiting': { kind: 'finishing', said: true, waiting: true },
  'error, audio held': { kind: 'error', kept: 'all', said: true, waiting: false },
  'error, audio lost': { kind: 'error', said: true, waiting: false, lost: true },
};
const reached = () => {
  const now = dictation().state();
  return {
    kind: now.kind,
    ...(now.kind === 'error' && now.kept ? { kept: now.kept } : {}),
    said: remote.heard(),
    waiting: $('[data-box="a"] .send')?.dataset.closing === 'true',
    ...(lostSaid() ? { lost: true } : {}),
  };
};

// The box closed and opened again, with its draft or (`empty`) with nothing of it.
const reopen = async (empty = false) => {
  await where({ there: false });
  if (empty) delete drafts.t1;
  await where({ there: true });
};

const EVENTS = {
  'its mic is tapped': () => tap('[data-box="a"] .vc-mic'),
  'another mic is tapped': () => tap('[data-box="b"] .vc-mic'),
  'send is pressed': send,
  'the notice is closed': async () => {
    const x = $('.vc-strip:not([data-leaving]) .vc-x');
    if (x) {
      released = true;
      await press(x);
    } else await tap('.vc-strip:not([data-leaving]) .vc-stop:not([hidden])');
    await turns();
  },
  'the box is cancelled': async () => {
    released = true;
    await tap('[data-box="a"] .cancel');
  },
  'another topic is opened': () => where({ topic: 't2' }),
  'another topic is opened and sends': async () => {
    await where({ topic: 't2' });
    drafts.t2 = 'otro';
    await where({});
    await send();
  },
  'the box goes': () => where({ there: false }),
  'the box is opened again': () => reopen(),
  'the box is opened again and sends': async () => {
    await reopen();
    await send();
  },
  'the box is opened again empty': () => reopen(true),
  'the box is opened again empty and sends': async () => {
    await reopen(true);
    await send();
  },
  'send is pressed while it cannot send': async () => {
    await where({ can: false });
    await send();
    await where({ can: true });
  },
  'the computer drops': () => remote.fail('passing'),
  'the computer fails for good': () => remote.fail('lasting'),
  'words arrive': () => remote.words(),
} satisfies Record<string, () => Promise<void>>;

// What the computer does with what is still asked of it once the thing has happened.
const AFTER = ['answers', 'drops', 'fails for good'] as const;
type After = (typeof AFTER)[number];

async function computerDoes(after: After) {
  if (after === 'answers') await remote.answer();
  else await remote.fail(after === 'drops' ? 'passing' : 'lasting');
  await turns();
}

// Lets everything under way end, comes back to the first box and takes what is offered.
async function settleDown(after: After) {
  openMic();
  await turns();
  if (remote.waiting()) await computerDoes(after);
  // Whoever waited behind it may ask too.
  if (remote.waiting()) await computerDoes('answers');
  // Still listening in the first box (the thing happened before the microphone was open).
  if ($('[data-box="a"] .vc-mic[data-state="listening"]')) {
    await act(async () => fake.speak());
    await remote.hears();
    await tap('[data-box="a"] .vc-mic');
    if (remote.waiting()) await computerDoes(after);
  }
  await where({ there: true, topic: 't1', can: true });
  await turns();
  const taken = offer();
  if (taken) {
    await press(taken);
    await turns();
    if (remote.waiting()) await computerDoes('answers');
  }
}

const cases = Object.keys(STATES).flatMap((state) =>
  Object.keys(EVENTS).flatMap((event) =>
    AFTER.flatMap((after) => [false, true].map((stays) => ({ state, event, after, stays }))),
  ),
);

// Whether the box stays after a send only changes what a send does. And with the audio already lost
// there is nothing left for the computer to do with it.
const CASES = cases.filter(
  ({ state, event, after, stays }) =>
    (!stays || state.includes('send') || event.includes('send')) &&
    (after === 'answers' || state !== 'error, audio lost'),
);

describe.each(CASES)(
  '$state, $event, then the computer $after (stays: $stays)',
  ({ state, event, after, stays }) => {
    it('what was heard ends once, and no send goes without it', { timeout: 20_000 }, async () => {
      page = mount(<Page stays={stays} />);
      await turns();
      await STATES[state as keyof typeof STATES]();
      expect(reached()).toEqual(REACHED[state as keyof typeof STATES]);
      await EVENTS[event as keyof typeof EVENTS]();
      await settleDown(after);

      // What the first box sent and what it still holds, in that order.
      const own = [
        ...sent.filter((message) => message.box === 't1').map((message) => message.text),
        drafts.t1 ?? '',
      ].join(' ');
      const elsewhere = [
        ...sent.filter((message) => message.box !== 't1').map((message) => message.text),
        drafts.t2 ?? '',
        drafts.b ?? '',
      ].join(' ');
      expect(elsewhere).not.toMatch(/alfa|beta|gamma/);
      // Never a word twice or out of its place: what is there is the sentence, or how it begins.
      const words = own.split(/\s+/).filter(Boolean);
      expect(words).toEqual(SAID.slice(0, words.length));

      // An offer counts when it is for the first box's audio: another failure's «try again» does not.
      const offered = remote.holds() && offer() !== undefined;
      if (remote.heard()) {
        const whole = words.length === SAID.length;
        expect({ own, accounted: whole || offered || lostSaid() || released }).toEqual({
          own,
          accounted: true,
        });
      }

      // A conversation sends what is seen while its audio is held; the rest lands in it after.
      const short = sent.filter(
        (message) =>
          message.box === 't1' &&
          !message.excused &&
          !message.text.includes(WHOLE) &&
          !(stays && state === 'error, audio held'),
      );
      expect(short).toEqual([]);
    });
  },
);
