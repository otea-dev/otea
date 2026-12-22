import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '../../ui/src/styles/tokens.css';
import '../../ui/src/styles/tokens-legacy.css';
import '../../ui/src/styles/base.css';
import '../../ui/src/kit/kit.css';
import '../../ui/src/styles/viewer.css';
import '../../ui/src/styles/review.css';
import '../../ui/src/styles/review-code.css';
import { pageOfDiff, parsedDiff } from '../../src/core/diff-index.ts';
import { type ReviewApi, ReviewContext } from '../../ui/src/components/review/context.tsx';
import type { ReviewItem } from '../../ui/src/components/review/model.ts';
import type { Anchor, ReviewNote } from '../../ui/src/components/review/notes.ts';
import { CodeView } from '../../ui/src/components/review/views/CodeView.tsx';
import { DataReview } from '../../ui/src/components/review/views/DataView.tsx';
import { ProseView } from '../../ui/src/components/review/views/ProseView.tsx';
import { LANGUAGE_KEY, startLanguage } from '../../ui/src/i18n/i18n.ts';
import type { Evidence } from '../../ui/src/types.ts';
import { diffText, jsonText, proseText, tableText } from './review-code-fixtures.ts';

// The code, prose and data views of the review, alone in a window of the review's own classes, over
// made files and a fetch that answers as the server does (review-code-check.mjs: pictures and
// measures). Not part of the product. `?view=code|prose|data|json&phone=1&theme=dark&lang=es`.

const params = new URLSearchParams(window.location.search);
const view = params.get('view') ?? 'code';
const phone = params.get('phone') === '1';
// As the app starts it: from what this browser remembers, with no crossfade to wait for.
window.localStorage.setItem(LANGUAGE_KEY, params.get('lang') === 'en' ? 'en' : 'es');
startLanguage();
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';

const VIEWS = {
  code: { name: 'changes.diff', kind: 'diff', as: 'code', make: diffText },
  prose: { name: 'guide.md', kind: 'file', as: 'prose', make: proseText },
  data: { name: 'stock.csv', kind: 'file', as: 'data', make: (r: 1 | 2) => tableText(r) },
  json: { name: 'store.json', kind: 'file', as: 'data', make: jsonText },
} as const;
const spec = VIEWS[view as keyof typeof VIEWS] ?? VIEWS.code;
const texts = [spec.make(1), spec.make(2)] as const;

const parsed = new Map<number, ReturnType<typeof parsedDiff>>();
window.fetch = async (input) => {
  const url = String(input);
  const id = Number(/evidence\/(\d+)/.exec(url)?.[1]);
  const text = texts[id - 1] ?? '';
  const q = new URLSearchParams(url.split('?')[1]);
  if (q.get('format') !== 'json') return new Response(text);
  let diff = parsed.get(id);
  if (!diff) {
    diff = parsedDiff(text);
    parsed.set(id, diff);
  }
  return Response.json(
    pageOfDiff(diff, undefined, {
      from: Number(q.get('from')),
      limit: Number(q.get('limit')),
      hunks: q.get('hunks') !== '0',
    }),
  );
};

const evidence = (id: number) =>
  ({
    id,
    itemId: 'CAM-3',
    filename: spec.name,
    kind: spec.kind,
    contentType: 'text/plain',
    size: texts[id - 1]?.length ?? 0,
    sha256: `${view}${id}`,
  }) as Evidence;

const item: ReviewItem = {
  key: 'k',
  kind: spec.as,
  title: spec.name,
  after: evidence(2),
  before: evidence(1),
  change: 'changed',
  round: 2,
  priorRound: 1,
  files: [],
};

// One note of this round and one of the round before whose place changed.
const note = (id: number, at: number, text: string, anchor: Anchor): ReviewNote => ({
  id,
  item: 'k',
  evidence: at,
  anchor,
  text,
  pending: at === 2,
  ...(at === 1 ? { earlier: true, round: 1 } : {}),
});
const es = params.get('lang') !== 'en';
const say = (a: string, b: string) => (es ? a : b);
const NOTES: Record<string, ReviewNote[]> = {
  code: [
    note(1, 1, say('Redondea el total.', 'Round the total.'), {
      t: 'lines',
      file: 'src/user/user3.py',
      line: 12,
      side: 'new',
      quote: '    total = sum(item.price * item.qty for item in items)',
    }),
    note(2, 2, say('¿Este nombre ya existe en otro lado?', 'Does this name exist already?'), {
      t: 'lines',
      file: 'src/shop/money.ts',
      line: 8,
      side: 'new',
      quote: 'export const sameMoney = (a: number, b: number) => a === b; // second round',
    }),
  ],
  prose: [
    note(1, 1, say('Confirma este número con ventas.', 'Check this number with sales.'), {
      t: 'text',
      block: 1,
      quote: 'Orders over 50 euros ship for free.',
    }),
  ],
  data: [
    note(1, 1, say('Este precio no puede bajar.', 'This price must not go down.'), {
      t: 'cell',
      row: '3',
      col: 'price',
      value: '13',
    }),
  ],
  json: [
    note(1, 1, say('Era 50 por contrato.', 'The contract says 50.'), {
      t: 'path',
      path: '$.shipping.free_from',
      value: '50',
    }),
  ],
};

const Body = spec.as === 'code' ? CodeView : spec.as === 'prose' ? ProseView : DataReview;

function Harness() {
  const [notes, setNotes] = useState(NOTES[view] ?? []);
  const [draft, setDraft] = useState<ReviewApi['draft']>(null);
  const api: ReviewApi = {
    phone,
    pin: (of, file, anchor) => {
      setDraft({ item: of.key, anchor });
      setNotes((was) => [
        ...was,
        note(was.length + 1, file.id, say('Nota nueva', 'New note'), anchor),
      ]);
    },
    notesOf: () => notes,
    draft,
    showing: () => () => undefined,
    size: (_, label) => {
      document.title = label;
    },
    renderFile: () => null,
    focus: null,
  };
  const head = <b className="rv-name">{spec.name}</b>;
  return (
    <ReviewContext.Provider value={api}>
      {phone ? (
        <div className="rv rv-phone">
          <header className="rv-top">{head}</header>
          <div className="rv-feed">
            <article className="rv-card">
              <div className="rv-card-body">
                <Body item={item} />
              </div>
            </article>
          </div>
        </div>
      ) : (
        <div className="rv">
          <header className="rv-top">{head}</header>
          <section className="rv-content" style={{ flex: 1, minHeight: 0 }}>
            <div className="rv-body" style={{ height: '100%' }}>
              <Body item={item} />
            </div>
          </section>
        </div>
      )}
    </ReviewContext.Provider>
  );
}

// Measures from here: the files are made, the view is not yet asked for.
const root = document.getElementById('root') as HTMLElement;
const READY = { code: '.rv-ln', prose: '.rv-block', data: 'tbody tr.rv-tr', json: '.rv-jl' };
const wanted = READY[view as keyof typeof READY] ?? '.rv-ln';
const start = performance.now();
const watch = new MutationObserver(() => {
  if (!document.querySelector(wanted)) return;
  watch.disconnect();
  // Two frames on: it has been painted.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      (window as unknown as { painted: number }).painted = performance.now() - start;
    }),
  );
});
watch.observe(document.body, { childList: true, subtree: true });
createRoot(root).render(<Harness />);
