import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { ago, item, NOW, officialType } from '../../derive/fixtures.ts';
import { textOf } from '../../html-text.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { CollectionView, Item } from '../../types.ts';
import { FoldButton, listaBlocks, type RowCtx } from './rows.tsx';

afterEach(() => setLanguage('en'));

const fold = (open: boolean) =>
  renderToStaticMarkup(
    createElement(FoldButton, { item: item({ id: 'TAR-1' }), n: 2, open, onFold: () => {} }),
  );
const said = (html: string) => textOf(html).trim();

describe('the fold on a parent row', () => {
  it('says how many are inside, with no sign that reads as a subtraction', () => {
    setLanguage('es');
    expect(said(fold(true))).toBe('2 dentro');
    expect(said(fold(false))).toBe('2 dentro');
    setLanguage('en');
    expect(said(fold(true))).toBe('2 inside');
  });

  it('shows open or folded by its chevron and aria-expanded', () => {
    expect(fold(true)).toContain('aria-expanded="true"');
    expect(fold(false)).toContain('aria-expanded="false"');
    expect(fold(true)).toContain('class="fg"');
  });
});

// P7-R3-1: a row the only agent had set aside read «nadie está escuchando», as if one would come.
describe('a row an agent set aside for later', () => {
  const errores = {
    name: 'Errores',
    prefix: 'ERR',
    preset: 'bug-triage',
    types: [{ ...officialType('bug-triage'), name: 'item' }],
  } as unknown as CollectionView;
  const idle = { name: 'claude-haiku', harness: null, holding: [], lastSeen: ago(30), live: true };
  const ctx: RowCtx = {
    collection: errores,
    now: NOW,
    feed: [],
    selected: undefined,
    ticked: new Set(),
    open: () => true,
    onFold: () => undefined,
    onTick: () => undefined,
    agents: [{ ...idle, waiting: false }],
    busy: [],
  };
  const row = (it: Item) => {
    const entry = {
      kind: 'row',
      item: it,
      sec: 's',
      child: false,
      kids: 0,
      folded: false,
    } as const;
    const [block] = listaBlocks([{ ...entry, hidden: false }], ctx);
    return block?.kind === 'row'
      ? renderToStaticMarkup(createElement(Fragment, null, block.content))
      : '';
  };
  const queued = item({ id: 'ERR-1', turn: 'agent', state: 'fixing' });

  it('says calmly who set it aside, where nobody listening would show', () => {
    setLanguage('es');
    expect(row(queued)).toContain('data-unheard');
    const aside = row({ ...queued, setAside: { by: 'claude-haiku', at: ago(5) } });
    expect(aside).toContain(
      '<span class="mpt" data-aside=""><span class="sep">·</span><span class="calm">apartado por claude-haiku</span></span>',
    );
    expect(aside).not.toContain('data-unheard');
    setLanguage('en');
    expect(row({ ...queued, setAside: { by: 'kiln', at: ago(5) } })).toContain('set aside by kiln');
  });

  // B19: the mark names who the server says has the answer, and never an asker it is not kept for.
  describe('the mark of a row with a question’s answer', () => {
    const agent = (name: string, status: string, holding: string[] = []) => ({
      ...idle,
      name,
      holding,
      live: status !== 'silent' && status !== 'working',
      waiting: false,
      status: status as 'connected' | 'silent' | 'working',
    });
    const mark = (it: Item, agents: ReturnType<typeof agent>[]) => {
      setLanguage('es');
      const busy = agents.filter(({ status }) => status === 'working').map(({ name }) => name);
      const [block] = listaBlocks(
        [{ kind: 'row', item: it, sec: 's', child: false, kids: 0, folded: false, hidden: false }],
        { ...ctx, agents, busy },
      );
      return block?.kind === 'row'
        ? textOf(renderToStaticMarkup(createElement(Fragment, null, block.content)))
        : '';
    };
    const claude = agent('claude', 'working', ['ERR-9']);

    it('names that agent alone', () => {
      const said = mark({ ...queued, answerFor: 'codex' }, [
        claude,
        agent('bea', 'connected'),
        agent('codex', 'connected'),
      ]);
      expect(said).toContain('codex');
      expect(said).not.toContain('claude');
      expect(said).not.toContain('bea');
    });

    it('never names the asker when none is known to have it', () => {
      const open = { ...queued, answerOpen: { asked: 'codex' } };
      expect(mark(open, [agent('codex', 'connected')])).not.toContain('codex');
      const beside = mark(open, [claude, agent('codex', 'connected')]);
      expect(beside).toContain('claude');
      expect(beside).not.toContain('codex');
    });

    it('promises no other agent an item whose quiet holder has the answer', () => {
      const lease = { holder: 'codex', expiresAt: new Date(NOW + 600_000).toISOString() };
      const said = mark({ ...queued, lease, answerFor: 'codex' }, [
        claude,
        agent('codex', 'silent', ['ERR-1']),
      ]);
      expect(said).not.toContain('claude');
    });
  });

  // Truth audit (n7, n4, D-d4d0e3): beside an item's panel the line under the title, «CAM-1 · Fixing ·
  // left at 04:32 · no agent is connected», shrank its parts to «F…» and «lef…»; the age column of the
  // same row already said «left at 04:32», so the line says it once, there.
  it('says when its agent left in the age column only, never twice on the row', () => {
    const gone = { holder: 'kitop-1', expiresAt: ago(40), gone: true as const };
    const html = row({ ...queued, expiredLease: gone });
    expect(html.match(/left at/g)).toHaveLength(1);
    expect(html).toContain('class="age warn"');
    // A holder that only went quiet is not said by the age column: the line says it.
    const quiet = row({
      ...queued,
      expiredLease: { holder: 'kitop-1', expiresAt: ago(40) },
    });
    expect(quiet).toContain('class="warn"');
  });
});
