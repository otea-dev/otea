import { beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../../src/app/assistant.ts';
import { assistantView } from '../../src/app/assistant-waiting.ts';
import type { Context } from '../../src/app/context.ts';
import { createItem } from '../../src/app/items.ts';
import { pendingOf, pendingText } from '../../src/app/pending.ts';
import { seeAgent } from '../../src/app/presence.ts';
import { memoryContext, publishAs } from '../../src/app/testing.ts';
import { instantiate, requireTemplate } from '../../src/core/board/templates.ts';
import { NO_WORKER } from '../../src/core/no-worker.ts';
import { noticeText } from '../../src/core/notify/text.ts';
import { en } from './i18n/en.ts';
import { es } from './i18n/es.ts';

const you = { kind: 'human' as const, name: 'fede' };
const T0 = Date.parse('2026-11-27T09:00:00.000Z');
const at = (minutes: number) => () => new Date(T0 + minutes * 60_000).toISOString();

const catalogs = { en, es } as const;
type Catalog = Record<string, string | { other: string }>;
const say = (lang: 'en' | 'es', key: string): string => {
  const message = (catalogs[lang] as unknown as Catalog)[key];
  if (message === undefined) throw new Error(`no message ${key}`);
  return typeof message === 'string' ? message : message.other;
};

// Truth audit, head 11d1bc0c: with the assistant listening and no worker, the pill, the agents menu
// and the item notice said «no worker», while Your turn said «board with no agent» and `otea
// pending` «nobody works this board». The state is one; so is the phrase.
describe('the assistant is listening and no worker is connected: every surface says it one way', () => {
  const surfaces = [
    'shell.pill.noWorkers', // the pill
    'shell.noWorkers', // the agents menu
    'listen.noWorkers', // the mark of a queued row on the board
    'listen.noWorkersLead', // the item's lead
    'listen.noWorkersNotice', // the item's notice
    'toca.sec.sinagente', // Your turn: the heading
    'toca.off.worker', // Your turn: the row's tag
    'toca.noWorkers.title', // Your turn: the empty state
    'hablar.te.sum.w', // Talk's strip: the summary
    'hablar.te.worker', // Talk's strip: the row
    'notify.unheard', // the phone
    'notify.unheardHint',
    'notify.short.unheard',
  ];

  it.each(['en', 'es'] as const)('says the same phrase in the interface in %s', (lang) => {
    for (const key of surfaces) {
      expect(say(lang, key).toLowerCase(), key).toContain(NO_WORKER[lang].toLowerCase());
    }
  });

  // The phone's header has no room for the whole phrase: its short form keeps the same words (the
  // worker, never «no agents» alone, which would deny the assistant) and stays short enough to leave
  // the magnifier its place (390 px, checked in a real browser).
  it.each(['en', 'es'] as const)(
    'shortens the pill on the phone without changing it in %s',
    (lang) => {
      const short = say(lang, 'shell.pill.noWorkersShort').toLowerCase();
      expect(short).toMatch(lang === 'es' ? /agente de trabajo/ : /worker/);
      expect(short).not.toMatch(/^(sin agentes|no agents)/);
      expect(short.length).toBeLessThanOrEqual(22);
    },
  );

  it.each(['en', 'es'] as const)('says it in the push notice in %s', (lang) => {
    expect(noticeText({ kind: 'unheard' } as never, lang).title.toLowerCase()).toContain(
      NO_WORKER[lang],
    );
    const group = { kind: 'group', of: 'unheard', count: 3, items: [] } as never;
    expect(noticeText(group, lang).title.toLowerCase()).toContain(NO_WORKER[lang]);
  });

  describe('`otea pending` and the MCP pending, which print the same text', () => {
    let ctx: Context;
    let board: string;

    beforeEach(() => {
      ctx = memoryContext();
      const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
      publishAs(ctx, def, 'bcam', at(0));
      board = def.name;
      createItem(
        ctx,
        { collection: board, title: 'regar', fields: { want: 'x', branch: 'c/regar' }, actor: you },
        at(0),
      );
      declareAssistant(ctx.db, 'sol', at(0));
    });

    it('names the board with no worker the same way in the row, the queue and the group', () => {
      const text = pendingText(pendingOf(ctx, at(5)));
      const phrase = NO_WORKER.en;
      expect(text).toContain(`and ${phrase} on this board`);
      expect(text).toContain(`${phrase}; the board takes`);
      expect(text).toContain(`Boards where ${phrase}`);
      expect(text).not.toMatch(/nobody (works|on them)|no agent works|with no agent/i);
    });

    // The assistant view of /api/pending is the one /api/assistant serves, `acting` included.
    it('serves the assistant with `acting`, from the same source as /api/assistant', () => {
      // A command its own session ran (proven by the guard): the one thing that reads as at work
      // for an assistant that never waited (D-abff15).
      seeAgent(ctx.db, { agent: 'sol', channel: 'cli', call: true, bound: true }, at(4));
      const view = assistantView(ctx.db, at(5));
      expect(view?.state).toBe('connected');
      expect(view?.acting).toBe(true);
      expect(pendingOf(ctx, at(5)).assistant).toMatchObject({ state: 'connected', acting: true });
    });
  });
});

// The phrase starts with «ningún», so a Spanish sentence that joins it with «hay» needs «no hay»:
// «3 cosas esperan y hay ningún agente…» is not Spanish (seen on the desk, 2026-12-01).
describe('the Spanish phrase sits in grammatical sentences', () => {
  it('never follows a bare «hay»', () => {
    const texts = Object.values(
      es as unknown as Record<string, string | Record<string, string>>,
    ).flatMap((m) => (typeof m === 'string' ? [m] : Object.values(m)));
    const bad = texts.filter(
      (text) => /(^|[^o]\s)hay ningún/i.test(text) && !/no hay ningún/i.test(text),
    );
    expect(bad).toEqual([]);
    expect(
      texts.some((text) => /esperan y no hay ningún agente de trabajo conectado/.test(text)),
    ).toBe(true);
  });
});
