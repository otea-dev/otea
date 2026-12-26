// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pending, PendingEntry } from '../../../../src/core/pending.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { ago, NOW } from '../../derive/fixtures.ts';
import { renderIn, testApp } from '../../shell/test-app.ts';
import { mount, press, settle } from '../../test-dom.tsx';
import { TeEspera } from './TeEspera.tsx';

const none = () => undefined;

const question: PendingEntry = {
  kind: 'note',
  ref: 'B-1',
  title: 'the Aprobar button is hidden',
  since: ago(40),
  by: 'lia',
  text: 'Which screen?',
  options: ['Te toca', 'Hablar'],
};
const reviews: PendingEntry[] = [
  { kind: 'review', ref: 'CAM-6', title: 'Sort by recent', since: ago(90) },
  { kind: 'review', ref: 'CAM-7', title: 'Undo delete', since: ago(20) },
];

const pending = (entries: PendingEntry[], over: Partial<Pending> = {}): Pending => ({
  count: entries.length,
  entries,
  blocks: [],
  queues: [],
  assistant: null,
  ...over,
});

const render = (value: Pending | undefined, o: { phone?: boolean; short?: boolean } = {}) =>
  renderIn(
    testApp({ phone: o.phone ?? false, short: o.short ?? false }),
    <TeEspera pending={value} onJump={none} />,
  );

// F4 (field study 3): a pending question sat far up the thread, off screen on the phone, and a
// review waited 1.5 h without the assistant mentioning it. «Te espera» is pinned over the thread and
// computed by Otea, so it never depends on what the assistant remembers to say. F4 review round:
// it is an index, not a second place to answer.
describe('the «Te espera» strip of Hablar', () => {
  it('lists everything that waits for you, one line each, with how many', () => {
    const html = render(pending([question, ...reviews]));

    expect(html).toContain('Your turn now');
    expect(html).toContain('>3<');
    for (const ref of ['B-1', 'CAM-6', 'CAM-7']) expect(html).toContain(ref);
    expect(html).toContain('Which screen?');
    expect(html).toContain('Sort by recent');
    expect(html).toContain('1 question');
    expect(html).toContain('2 reviews');
  });

  // Batch rc10 (u8, D-92bdef): two agents asked «¿qué hago?» on CAM-6 and CAM-8, and the two rows read
  // the same; only the number told them apart. A question worded like another's names its item.
  it('tells two questions worded alike apart by the item each is about, and leaves a lone one as asked', () => {
    const asks = (ref: string, title: string, text: string): PendingEntry => ({
      kind: 'question',
      ref,
      title,
      since: ago(30),
      by: 'lia',
      text,
    });
    const html = render(
      pending([
        asks('CAM-6', 'Log each request', '¿qué hago?'),
        asks('CAM-7', 'Healthz', '¿/healthz responde texto o JSON?'),
        asks('CAM-8', 'Check the timeouts', '¿qué hago?'),
        // A review waits, so the strip is open.
        ...reviews.slice(0, 1),
      ]),
    );

    expect(html).toContain('¿qué hago? · Log each request');
    expect(html).toContain('¿qué hago? · Check the timeouts');
    expect(html).toContain('>¿/healthz responde texto o JSON?<');
  });

  it('names no item on an offer of Otea’s, whose ref is a key of its own', () => {
    const offer: PendingEntry = { kind: 'proposal', ref: 'paperwork', title: '', since: null };
    const html = render(pending([offer, ...reviews]));

    expect(html).toContain('Otea offers');
    expect(html).not.toContain('paperwork');
    expect(html).toContain('CAM-6');
  });

  // U3 (field study 4): with no way to launch a worker, opening a session is the person's to do.
  it('lists a board nobody works as a thing to do, with the worker text to copy', () => {
    const html = render(
      pending([
        {
          kind: 'worker',
          ref: 'Documentos',
          title: 'Documentos',
          since: ago(30),
          items: ['PIE-1', 'PIE-2', 'PIE-3'],
        },
      ]),
    );

    expect(html).toContain('Documentos: 3 items wait and no worker is connected on this board');
    expect(html).toContain('1 board where no worker is connected');
    expect(html).toContain('Copy the agent’s text');
  });

  // rc18 t05 F8: with the assistant listening (and launching the agents) the row still asked the
  // person to open a session and paste the agent's text.
  it('does not ask for a pasted text first when the assistant is listening and launches the agents', () => {
    const worker: PendingEntry = {
      kind: 'worker',
      ref: 'Cambios',
      title: 'Cambios',
      since: ago(30),
      items: ['CAM-3'],
    };
    const html = renderIn(
      testApp({
        assistant: { name: 'quill', state: 'listening', since: null, pending: 0 } as never,
      }),
      <TeEspera pending={pending([worker])} onJump={none} />,
    );

    expect(html).toContain(
      'Your assistant starts them when there is work: there is nothing to paste',
    );
    expect(html).not.toContain('paste the agent');
    expect(html).not.toContain('Copy the agent’s text');
    expect(html).toContain('your assistant is on it');
    expect(html).not.toContain('>open a session<');

    // Set to start none, the person opens them; asking first, it says so. Neither is a paste it
    // does not need.
    const mode = (mode: 'no' | 'ask') =>
      renderIn(
        testApp({
          assistant: { name: 'quill', state: 'listening', since: null, pending: 0 } as never,
          agentsLimit: { mode, max: null },
        }),
        <TeEspera pending={pending([worker])} onJump={none} />,
      );
    expect(mode('no')).toContain('Your assistant starts none: open a session and paste');
    expect(mode('ask')).toContain('Your assistant asks you before starting them');
    expect(mode('ask')).toContain('your assistant asks you');

    // Connected by hand and idle in its chat: it starts nothing, so the text is offered again.
    const idle = renderIn(
      testApp({
        assistant: { name: 'quill', state: 'connected', since: null, pending: 0 } as never,
        assistantLink: { mode: 'manual', chosen: true },
      }),
      <TeEspera pending={pending([worker])} onJump={none} />,
    );
    expect(idle).toContain('Your assistant is not listening now: open a session and paste');
    expect(idle).toContain('Copy the agent’s text');
  });

  // Field study 6 (D-f2d01b): with the assistant away two texts to paste stood at once, and the person
  // could not tell which brought anything back. Away, the one to copy is the assistant's (the
  // connection piece beside this strip has it, Away.tsx); this strip offers no worker's.
  it('offers no worker’s text while the assistant is away, and still says the board has none', async () => {
    const worker: PendingEntry = {
      kind: 'worker',
      ref: 'Documentos',
      title: 'Documentos',
      since: ago(30),
      items: ['PIE-1'],
    };
    const page = mount(
      <AppTestProvider value={testApp({ phone: false, short: false })}>
        <TeEspera
          pending={pending([worker])}
          onJump={none}
          away={{
            since: ago(5),
            waiting: { count: 1, since: ago(5), messages: 1, notes: 0, reports: 0 },
            name: 'quill',
          }}
        />
      </AppTestProvider>,
    );
    await settle();
    const labels = [...page.root.querySelectorAll('button')].map(
      (button) => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '',
    );
    expect(labels.filter((label) => /^Copy the (assistant|agent)/.test(label))).toEqual([]);
    // The board with no agent is still said, and still opens: only its copy is not offered.
    expect(page.root.textContent).toContain('no worker is connected on this board');
    page.unmount();
  });

  // D-0fe98a (field study s-real): "¿lo descarto con tu toque?" said nothing of which item.
  it('names the item a question of the assistant is about, in the id column of its row', () => {
    const asked: PendingEntry = {
      kind: 'assistant',
      ref: '41',
      title: 'Do I drop it with your tap?',
      since: ago(2),
      by: 'sol',
      text: 'Do I drop it with your tap?',
      options: ['Drop it', 'No'],
      turn: 40,
      about: 'CAM-12',
    };
    const general: PendingEntry = { ...asked, ref: '42', text: 'Which day suits you?' };
    delete general.about;

    const page = mount(
      <AppTestProvider value={testApp({ phone: false, short: false })}>
        <TeEspera pending={pending([asked, general, ...reviews])} onJump={none} />
      </AppTestProvider>,
    );

    const refs = [...page.root.querySelectorAll('.hb-te-ref')].map((cell) => cell.textContent);
    expect(refs.slice(0, 2)).toEqual(['CAM-12', '']);
    page.unmount();
  });

  // D-5727d7 (u7, twice): the assistant's «Devolver CAM-4 / No» card is the review's own decision, so
  // it is counted once and left out of the list; the review's row then said nothing of it and the
  // card, covered by a notice, went unseen for minutes. The row says it is there and leads to it.
  it('marks the review a card of the assistant acts on, and jumps to the card', async () => {
    const card: PendingEntry = {
      kind: 'assistant',
      ref: '41',
      title: 'Do I send CAM-6 back?',
      since: ago(2),
      by: 'sol',
      text: 'Do I send CAM-6 back?',
      options: ['Send it back', 'No'],
      turn: 40,
      about: 'CAM-6',
      card: 'send_back',
    };
    const jumped: PendingEntry[] = [];
    const page = mount(
      <AppTestProvider value={testApp({ phone: false, short: false })}>
        <TeEspera
          pending={pending([card, ...reviews], { count: 2 })}
          onJump={(entry) => jumped.push(entry)}
        />
      </AppTestProvider>,
    );

    const rows = [...page.root.querySelectorAll<HTMLElement>('.hb-te-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('CAM-6');
    expect(rows[0]?.querySelector('.hb-te-k')?.textContent).toContain(
      'the assistant offers to send it back',
    );
    expect(rows[1]?.querySelector('.hb-te-k')?.textContent).not.toContain('assistant');
    await press(rows[0]);
    expect(jumped).toEqual([card]);
    page.unmount();
  });

  it('says which review holds the queue of a board, and what waits behind it', () => {
    const html = render(
      pending(reviews, {
        blocks: [
          {
            first: 'CAM-6',
            title: 'Sort by recent',
            waitsFor: 'review',
            since: ago(90),
            waiting: ['CAM-8', 'CAM-9'],
          },
        ],
      }),
    );

    expect(html).toContain('CAM-6 waits for your review');
    expect(html).toContain('CAM-8 and CAM-9 wait behind it');
  });

  it('shows nothing when nothing waits, and nothing before Otea has told', () => {
    expect(render(pending([]))).toBe('');
    expect(render(undefined)).toBe('');
  });

  it('opens when it holds what the conversation cannot answer, on the desk and the phone', () => {
    for (const phone of [false, true]) {
      const html = render(pending([question, reviews[1] as PendingEntry]), { phone });
      expect(html).toContain('aria-expanded="true"');
      expect(html).toContain('CAM-7');
    }
    const notice: PendingEntry = {
      kind: 'escalation',
      ref: 'CAM-1',
      title: 'Sort',
      since: ago(5),
      by: 'kiln',
      text: 'I pushed a branch by mistake',
    };
    expect(render(pending([notice]))).toContain('aria-expanded="true"');
    expect(render(pending([notice]))).toContain('kiln reports');
  });

  // E1: a phone on its side has no height to spare: the strip opened by itself over a review and
  // took what the conversation needed. On a short screen it is one line until the head is tapped.
  it('stays one line on a short screen, whatever it holds', () => {
    for (const phone of [false, true]) {
      const html = render(pending([question, ...reviews]), { phone, short: true });
      expect(html).toContain('aria-expanded="false"');
      expect(html).not.toContain('Undo delete');
    }
  });

  it('is one line when it only holds questions: the foot of the conversation answers them', () => {
    for (const phone of [false, true]) {
      const html = render(pending([question]), { phone });
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('1 question');
      expect(html).not.toContain('Which screen?');
    }
  });

  it('holds no form: a row is a button that jumps, never a field or an option to tap', () => {
    const html = render(pending([question, ...reviews]));

    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('hb-opt');
    expect(html).not.toContain('Te toca</button>');
  });

  // G1: what an agent flagged can be set aside by the person; nothing else here can.
  it('offers to dismiss an agent’s notice, and nothing else', () => {
    const notice: PendingEntry = {
      kind: 'escalation',
      ref: 'CAM-5',
      title: 'Retry',
      since: ago(30),
      by: 'kiln',
      text: 'The push failed.',
      signal: 7,
    };

    const html = render(pending([notice, ...reviews]));

    expect(html.match(/hb-te-dismiss/g)).toHaveLength(1);
    expect(html).toContain('Dismiss');
  });

  // H3 (field study 4, U4, U5, U8): 7 or 8 reviews took half the desk and 40% of the phone, over the
  // conversation and the assistant's morning summary.
  describe('with many things waiting', () => {
    const many: PendingEntry[] = Array.from({ length: 8 }, (_, n) => ({
      kind: 'review' as const,
      ref: `CAM-${n + 10}`,
      title: `Change ${n + 10}`,
      since: ago(30 + n),
    }));
    const rowsOf = (root: HTMLElement) => root.querySelectorAll('.hb-te-row').length;

    it('shows three rows on the desk and the rest behind «See all»', async () => {
      const page = mount(
        <AppTestProvider value={testApp({ now: NOW, phone: false })}>
          <TeEspera pending={pending(many)} onJump={none} />
        </AppTestProvider>,
      );
      await settle();
      expect(rowsOf(page.root)).toBe(3);
      const more = page.root.querySelector<HTMLElement>('.hb-te-more');
      expect(more?.textContent).toContain('See all 8');

      await press(more);

      expect(rowsOf(page.root)).toBe(8);
      expect(page.root.querySelector('.hb-te-more')?.textContent).toContain('Fewer');
      page.unmount();
    });

    it('is one line on the phone beyond two rows, and opens to three with «See all»', async () => {
      const page = mount(
        <AppTestProvider value={testApp({ now: NOW, phone: true })}>
          <TeEspera pending={pending(many)} onJump={none} />
        </AppTestProvider>,
      );
      await settle();
      expect(page.root.querySelector('.hb-te-head')?.getAttribute('aria-expanded')).toBe('false');
      expect(rowsOf(page.root)).toBe(0);

      await press(page.root.querySelector('.hb-te-head'));

      expect(rowsOf(page.root)).toBe(3);
      page.unmount();
    });

    it('stays open on the phone for two rows or fewer', () => {
      const html = render(pending(many.slice(0, 2)), { phone: true });
      expect(html).toContain('aria-expanded="true"');
      expect(html.match(/hb-te-row/g)).toHaveLength(2);
    });
  });

  it('names a question by the question itself, not by the sentence it starts with', () => {
    const asked: PendingEntry = {
      ...question,
      kind: 'question',
      ref: 'CAM-1',
      by: 'quill',
      text: 'Aprobaste el arreglo. No hay remoto y solo puedo unir a main en tu copia. ¿La integro?',
    };
    const html = render(pending([asked, ...reviews]));
    expect(html).toContain('¿La integro?');
    expect(html).not.toContain('Aprobaste el arreglo.');
  });

  describe('a row', () => {
    afterEach(() => vi.restoreAllMocks());

    it('jumps to where the thing is dealt with, with its entry', async () => {
      const jump = vi.fn();
      const page = mount(
        <AppTestProvider value={testApp({ now: NOW })}>
          <TeEspera pending={pending([question, ...reviews])} onJump={jump} />
        </AppTestProvider>,
      );
      await settle();

      const rows = [...page.root.querySelectorAll<HTMLElement>('.hb-te-row')];
      await press(rows[0]);
      await press(rows[1]);

      expect(jump.mock.calls.map(([entry]) => entry.ref)).toEqual(['B-1', 'CAM-6']);
      page.unmount();
    });
  });
});
