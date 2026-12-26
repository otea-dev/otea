import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemNote } from '../../../../src/core/board/notes.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage, t } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import type { Evidence } from '../../types.ts';
import { HandChecklist } from './BoardSections.tsx';
import {
  AnchorPicker,
  clearOfToast,
  NotesSection,
  RoundNotesLine,
  Thread,
} from './NotesThread.tsx';

afterEach(() => setLanguage('en'));

const gif: Evidence = {
  id: 7,
  itemId: 'TAR-7',
  role: 'single',
  module: 'recording',
  kind: 'image',
  filename: 'pausa.gif',
  contentType: 'image/gif',
  size: 10,
  sha256: '',
  caption: null,
  createdAt: ago(40),
  actor: { kind: 'agent', name: 'claude-d' },
  channel: 'cli',
};

const base = {
  by: 'fede',
  step: 'sdo',
  stepName: 'Hacerlo',
  round: 2,
  to: 'claude-d',
};
const notes: ItemNote[] = [
  {
    ...base,
    note: 1,
    text: 'Que el menú se abra con Start.',
    at: ago(30),
    delivered: { done: 1, of: 3 },
    answer: {
      text: 'Entendido.',
      at: ago(29),
      by: 'claude-d',
      profile: { harness: 'claude-code', model: 'claude-opus-5-5', effort: 'high' },
    },
  },
  {
    ...base,
    note: 2,
    text: 'En el gif el foco salta.',
    at: ago(20),
    delivered: { done: 2, of: 3 },
    anchor: { evidence: 7, filename: 'pausa.gif', part: 'rec', partName: 'Grabación' },
  },
];

describe('the thread of notes', () => {
  it('draws your note on the right, the answer on the left with mark and profile', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <Thread notes={notes} evidence={[gif]} now={NOW} agent="claude-d" />,
    );
    expect(html).toContain('class="nt-msg you"');
    expect(html).toContain('class="nt-msg ag"');
    expect(html).toContain('(opus · high)');
    expect(html).toMatch(/Hacerlo · ronda 2 · \d\d:\d\d · llevaba 1 de 3 entregables/);
  });

  // D-eb906c (s-real2): a note the assistant wrote for the person with `update --tell` was signed
  // «tú»: «a note signed you that I never wrote».
  it('signs a note an agent relayed with that agent, for you, never with «you»', () => {
    const relayed: ItemNote = { ...(notes[1] as ItemNote), relayedBy: 'sol', byAssistant: true };
    const render = (note: ItemNote) =>
      renderToStaticMarkup(<Thread notes={[note]} evidence={[]} now={NOW} agent="claude-d" />);
    setLanguage('es');
    expect(render(relayed)).toContain('<b>Tu asistente, de tu parte</b>');
    expect(render(relayed)).not.toContain('<b>tú</b>');
    setLanguage('en');
    expect(render(relayed)).toContain('<b>The assistant, for you</b>');
    expect(render({ ...relayed, byAssistant: false })).toContain('<b>sol, for you</b>');
    expect(render(notes[1] as ItemNote)).toContain('<b>you</b>');
  });

  // P5-R2-8: a note on a whole paragraph of a document was listed as «la frase».
  it('names a note on a document by what it is on: the paragraph, or the phrase', () => {
    setLanguage('es');
    const doc: Evidence = {
      ...gif,
      id: 8,
      module: 'docs',
      kind: 'file',
      filename: 'manual.md',
      contentType: 'text/markdown',
    };
    const on = (note: number, anchor: Partial<NonNullable<ItemNote['anchor']>>): ItemNote => ({
      ...(notes[1] as ItemNote),
      note,
      text: `Nota ${note}`,
      anchor: { evidence: 8, filename: 'manual.md', ...anchor },
    });
    const html = renderToStaticMarkup(
      <Thread
        notes={[
          on(3, { quote: 'Nunca estires el logo.', whole: true }),
          on(4, { quote: 'estires el logo' }),
        ]}
        evidence={[doc]}
        now={NOW}
        agent="claude-d"
      />,
    );
    expect(html).toContain('el párrafo «Nunca estires el logo.»');
    expect(html).toContain('la frase «estires el logo»');
  });

  it('reads the notes and the answers as Markdown, never their raw marks', () => {
    const marked = [
      {
        ...notes[0],
        text: 'Mirá `main.ts`:\n\n- el menú\n- el foco',
        answer: { text: 'Hecho en **dos** pasos.', at: ago(29), by: 'claude-d' },
      } as ItemNote,
    ];
    const html = renderToStaticMarkup(
      <Thread notes={marked} evidence={[gif]} now={NOW} agent="claude-d" />,
    );
    expect(html).toContain('<code>main.ts</code>');
    expect(html).toContain('<li>el menú</li>');
    expect(html).toContain('<strong>dos</strong>');
    expect(html).not.toContain('**dos**');
  });

  it('marks an unanswered note and leaves the agent’s side dashed', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <Thread notes={notes} evidence={[gif]} now={NOW} agent="claude-d" />,
    );
    expect(html).toContain('class="nt-msg you open"');
    expect(html).toContain('class="nt-msg wait"');
    expect(html).toContain('claude-d todavía no contestó.');
  });

  it('says a comment from your review goes with a send-back, not that the agent owes an answer', () => {
    setLanguage('es');
    const comment: ItemNote = {
      ...base,
      note: 3,
      text: 'La sombra parpadea.',
      at: ago(5),
      delivered: { done: 1, of: 1 },
      review: { for: { step: 'sdo', round: 3 } },
    };
    const html = renderToStaticMarkup(
      <Thread notes={[comment]} evidence={[gif]} now={NOW} agent="claude-d" />,
    );
    expect(html).toContain('Nota de tu revisión.');
    expect(html).toContain('Va con la devolución');
    expect(html).not.toContain('todavía no contestó');
  });

  // After the send-back took them, the comments still said «Va con la devolución; si apruebas…»,
  // and their fold in the next round read «2 notas mientras la hacía» (P5-R2-11).
  it('says a comment that went with the send-back waits for the agent, as any note does', () => {
    setLanguage('es');
    const went: ItemNote = {
      ...base,
      note: 3,
      text: 'La sombra parpadea.',
      at: ago(5),
      delivered: { done: 1, of: 1 },
      review: { for: { step: 'sdo', round: 3 } },
    };
    const html = renderToStaticMarkup(
      <Thread
        notes={[went]}
        evidence={[gif]}
        now={NOW}
        agent="claude-d"
        at={{ step: 'sdo', round: 3 }}
      />,
    );
    expect(html).not.toContain('Va con la devolución');
    expect(html).toContain('claude-d todavía no contestó.');
    const fold = renderToStaticMarkup(
      <RoundNotesLine
        notes={[went, { ...went, note: 4 }]}
        live={false}
        evidence={[gif]}
        now={NOW}
        at={{ step: 'sdo', round: 3 }}
      />,
    );
    expect(fold).toContain('2 notas de tu revisión');
    expect(fold).not.toContain('mientras la hacía');
  });

  it('says in the reader’s foot, before any comment, what goes with a send-back (DR2-15)', () => {
    setLanguage('es');
    expect(t('notes.review.phone')).toBe(
      'Una nota que dejes va con la devolución; si apruebas, queda como nota de esta ronda.',
    );
    setLanguage('en');
    expect(t('notes.review.phone')).toBe(
      'A note you leave goes with a send-back; if you approve, it stays a note of this round.',
    );
  });

  it('cites the piece a note is on with its thumbnail and part', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <Thread notes={notes} evidence={[gif]} now={NOW} agent="claude-d" />,
    );
    expect(html).toContain('class="nt-cite"');
    expect(html).toContain('title="Ver pausa.gif en Evidencia"');
    expect(html).toContain('<img');
    expect(html).toContain('Grabación');
  });

  it('shows the moment a note on a recording was left at, and the way back to it', () => {
    setLanguage('es');
    const clip: Evidence = { ...gif, id: 9, kind: 'video', filename: 'pausa.webm' };
    const onClip: ItemNote = {
      ...base,
      note: 3,
      text: 'Acá se traba.',
      at: ago(10),
      delivered: { done: 2, of: 3 },
      anchor: { evidence: 9, filename: 'pausa.webm', seconds: 62.4 },
    };
    const html = renderToStaticMarkup(
      <Thread notes={[onClip]} evidence={[clip]} now={NOW} agent="claude-d" />,
    );
    expect(html).toContain('en <time class="nt-at" dateTime="PT62.4S">1:02.4</time>');
    expect(html).toContain('title="Ver pausa.webm en Evidencia, en 1:02.4"');
  });

  it('counts the notes in the section’s margin', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <NotesSection notes={notes} evidence={[gif]} now={NOW} agent="claude-d" />,
    );
    expect(html).toContain('2 notas');
    expect(html).toContain('id="nt-thread"');
  });
});

describe('a round’s notes in Rondas', () => {
  it('leads to the thread while the round is being done', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <RoundNotesLine notes={notes} live evidence={[gif]} now={NOW} />,
    );
    expect(html).toContain('2 notas en el hilo');
    expect(html).toContain('1 sin respuesta');
    expect(html).not.toContain('nt-thread');
  });

  it('keeps the thread folded in the card once handed off', () => {
    setLanguage('es');
    const answered = notes.map((n) => ({
      ...n,
      answer: n.answer ?? { text: 'Solo vuelve atrás.', at: ago(10), by: 'claude-d' },
    }));
    const html = renderToStaticMarkup(
      <RoundNotesLine notes={answered} live={false} evidence={[gif]} now={NOW} />,
    );
    expect(html).toContain('2 notas mientras la hacía');
    expect(html).toContain('todas contestadas');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('nt-thread');
  });

  it('says nothing for a round without notes', () => {
    expect(renderToStaticMarkup(<RoundNotesLine notes={[]} live evidence={[]} now={NOW} />)).toBe(
      '',
    );
  });
});

describe('«Sobre qué»', () => {
  it('offers «Ninguna» first, then the round’s pieces, one picked', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <AnchorPicker pieces={[gif]} picked={7} onPick={() => undefined} />,
    );
    expect(html.indexOf('Ninguna')).toBeLessThan(html.indexOf('pausa.gif'));
    expect([...html.matchAll(/aria-checked="true"/g)]).toHaveLength(1);
    expect(html).toMatch(/aria-checked="true" title="pausa.gif"/);
  });
});

describe('the handoff checklist while the agent works', () => {
  it('waits for the answers to your notes after its parts', () => {
    setLanguage('es');
    const html = renderToStaticMarkup(
      <AppTestProvider value={testApp()}>
        <HandChecklist
          item={{ id: 'TAR-7', title: 'Menú', fields: {} }}
          rows={[{ ref: 'shots', name: 'Capturas', ok: true, required: true }]}
          canWrite={false}
          notes={{ unanswered: 1 }}
        />
      </AppTestProvider>,
    );
    expect(html).toContain('Que conteste tus notas');
    expect(html).toContain('class="hc miss nt-gate"');
    expect(html).toContain('class="sep"');
    expect(html).not.toContain('Rellenar');
  });
});

describe('a note that waits for its answer', () => {
  it('is said to be unanswered once, over the thread and the checklist', () => {
    const one = notes.slice(1);
    for (const [lang, said] of [
      ['es', /sin respuesta|no contestó/g],
      ['en', /unanswered|not answered/g],
    ] as const) {
      setLanguage(lang);
      const html = renderToStaticMarkup(
        <AppTestProvider value={testApp()}>
          <NotesSection notes={one} evidence={[gif]} now={NOW} agent="claude-d" />
          <HandChecklist
            item={{ id: 'TAR-7', title: 'Menú', fields: {} }}
            rows={[]}
            canWrite={false}
            notes={{ unanswered: 1 }}
          />
        </AppTestProvider>,
      );
      expect(html.match(said)).toHaveLength(1);
    }
  });
});

describe('clearOfToast: the note just left stays in sight above its toast', () => {
  it('scrolls the last unanswered note’s wait box into view, nearest, when there is one', () => {
    const calls: ScrollIntoViewOptions[] = [];
    const wait = { scrollIntoView: (o: ScrollIntoViewOptions) => calls.push(o) };
    const root = {
      querySelectorAll: (sel: string) => (sel === '.nt-msg.wait' ? [{}, wait] : []),
    } as unknown as ParentNode;
    clearOfToast(root, true);
    expect(calls).toEqual([{ behavior: 'auto', block: 'nearest' }]);
    clearOfToast({ querySelectorAll: () => [] } as unknown as ParentNode, false);
    expect(calls).toHaveLength(1);
  });
});
