// The page the owner opens to judge the live diagram: the canvas inside a plain review head, and a
// discreet switch for the round, the sample and the theme. State stays in localStorage.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts.css';
import '../../styles/tokens.css';
import '../../styles/base.css';
import '../../kit/kit.css';
import '../../icons/icons.css';
import '../../styles/pops.css';
import './proto.css';
import { Button } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { Seg } from '../../kit/Seg.tsx';
import type { DiagramFile } from '../format.ts';
import LiveDiagram from '../LiveDiagram.tsx';
import {
  addedEdge,
  addedNode,
  type Change,
  emptyState,
  newEdgeId,
  type ReviewState,
} from '../model.ts';
import { big1, big2 } from './big.ts';
import { extended1, extended2 } from './extended.ts';
import { shop1, shop2, shopSeed } from './shop.ts';

type Sample = 'shop' | 'kinds' | 'big';
const SAMPLES: Record<Sample, { rounds: DiagramFile[]; item: string }> = {
  shop: { rounds: [shop1, shop2], item: 'TIE-12' },
  kinds: { rounds: [extended1, extended2], item: 'TIE-19' },
  big: { rounds: [big1, big2], item: 'TIE-31' },
};
const AGENT = 'claude';

// The example's agent takes in the boxes and arrows the person proposed, under the same ids.
function answered(file: DiagramFile, changes: readonly Change[]): DiagramFile {
  const nodes = [...file.nodes];
  const edges = [...file.edges];
  const has = (id: string) => nodes.some((n) => n.id === id);
  for (const { proposal: p } of changes)
    if (p.op === 'add-node' && !has(p.id) && !nodes.some((n) => n.label === p.label))
      nodes.push(addedNode(p));
  for (const { proposal: p } of changes)
    if (
      p.op === 'add-edge' &&
      has(p.from) &&
      has(p.to) &&
      !edges.some((e) => e.id === newEdgeId(p) || (e.from === p.from && e.to === p.to))
    )
      edges.push(addedEdge(p));
  return { ...file, nodes, edges };
}

// The shape of what is kept changed with the format's proposal records.
const key = (sample: Sample) => `otea.proto.diagram.v2.${sample}`;
function load(sample: Sample): ReviewState {
  try {
    const kept = localStorage.getItem(key(sample));
    if (kept) return { ...emptyState(), ...JSON.parse(kept) };
  } catch {
    // a browser that keeps nothing starts afresh
  }
  return emptyState();
}

function usePhone() {
  const query = '(max-width: 760px), (pointer: coarse) and (max-height: 520px)';
  const [phone, setPhone] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const on = () => setPhone(list.matches);
    list.addEventListener('change', on);
    return () => list.removeEventListener('change', on);
  }, []);
  return phone;
}

// Round 1's notes of the example stand in for the person's own when they sent none; they are
// shown, never written over what the person has drafted.
function seeded(state: ReviewState): ReviewState {
  const other = <T extends { round: number }>(list: T[]) => list.filter((x) => x.round !== 1);
  return {
    ...state,
    changes: [...other(state.changes), ...shopSeed.changes],
    notes: [...other(state.notes), ...shopSeed.notes],
    questions: [...other(state.questions), ...shopSeed.questions],
    general: { ...state.general, 1: shopSeed.general },
    sent: [...state.sent, 1],
  };
}

function unseeded(next: ReviewState, mine: ReviewState): ReviewState {
  const merge = <T extends { round: number }>(a: T[], b: T[]) => [
    ...a.filter((x) => x.round !== 1),
    ...b.filter((x) => x.round === 1),
  ];
  return {
    ...next,
    changes: merge(next.changes, mine.changes),
    notes: merge(next.notes, mine.notes),
    questions: merge(next.questions, mine.questions),
    general: { ...next.general, 1: mine.general[1] ?? '' },
    sent: next.sent.filter((r) => r !== 1),
  };
}

function App() {
  const params = new URLSearchParams(location.search);
  const [sample, setSample] = useState<Sample>(() => {
    const asked = params.get('sample');
    return asked === 'big' || asked === 'kinds' ? asked : 'shop';
  });
  const [sober, setSober] = useState(params.get('colour') === '0');
  const [round, setRound] = useState(params.get('round') === '2' ? 2 : 1);
  const [dark, setDark] = useState(
    () =>
      params.get('theme') === 'dark' ||
      (params.get('theme') !== 'light' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches),
  );
  const [states, setStates] = useState<Record<Sample, ReviewState>>(() => ({
    shop: load('shop'),
    kinds: load('kinds'),
    big: load('big'),
  }));
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState('');
  const [fresh, setFresh] = useState(0);
  const phone = usePhone();

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(''), 3500);
    return () => window.clearTimeout(timer);
  }, [note]);

  const mine = states[sample];
  const example = sample === 'shop' && round === 2 && !mine.sent.includes(1);
  const shown = example ? seeded(mine) : mine;
  const onState = useCallback(
    (next: ReviewState) =>
      setStates((all) => {
        const was = all[sample];
        const seed = sample === 'shop' && round === 2 && !was.sent.includes(1);
        const kept = seed ? unseeded(next, was) : next;
        try {
          localStorage.setItem(key(sample), JSON.stringify(kept));
        } catch {
          // nothing is kept, the page still works
        }
        return { ...all, [sample]: kept };
      }),
    [sample, round],
  );

  const { rounds: files, item } = SAMPLES[sample];
  const sent = mine.sent.includes(1);
  const rounds = useMemo(() => {
    const [first, second] = files as [DiagramFile, DiagramFile];
    if (!sent) return files;
    const asked = mine.changes.filter((c) => c.round === 1);
    return [first, answered(second, asked)];
  }, [files, sent, mine.changes]);
  const switches = (
    <div className="pr-switch" data-open={menu || undefined}>
      <span className="pr-tag">Prototipo</span>
      <Seg
        label="Ronda"
        value={String(round)}
        options={[
          { value: '1', label: 'Ronda 1' },
          { value: '2', label: 'Ronda 2' },
        ]}
        onChange={(v) => setRound(Number(v))}
      />
      <Seg
        label="Muestra"
        value={sample}
        options={[
          { value: 'shop', label: 'Tienda' },
          { value: 'kinds', label: 'Tipos' },
          { value: 'big', label: '200 cajas' },
        ]}
        onChange={(v) => setSample(v)}
      />
      <Seg
        label="Color por tipo"
        value={sober ? 'sober' : 'colour'}
        options={[
          { value: 'sober', label: 'Sobrio' },
          { value: 'colour', label: 'Con color' },
        ]}
        onChange={(v) => setSober(v === 'sober')}
      />
      <button
        type="button"
        className="pr-icon"
        aria-label={dark ? 'Tema claro' : 'Tema oscuro'}
        onClick={() => setDark(!dark)}
      >
        <Icon name={dark ? 'sun' : 'moon'} />
      </button>
      <button
        type="button"
        className="pr-reset"
        onClick={() => {
          try {
            localStorage.removeItem(key(sample));
          } catch {
            // nothing was kept
          }
          setStates((all) => ({ ...all, [sample]: emptyState() }));
          setRound(1);
          setFresh(fresh + 1);
          setMenu(false);
        }}
      >
        Reiniciar
      </button>
    </div>
  );

  return (
    <div className="pr" data-phone={phone || undefined}>
      <header className="pr-head">
        <button
          type="button"
          className="pr-back"
          onClick={() => setNote('En el prototipo no hay una lista detrás.')}
        >
          <Icon name="left" />
          <b>{item}</b>
        </button>
        <div className="pr-title">
          <h1>{rounds[round - 1]?.title}</h1>
          <p>
            Ronda {round} · {phone ? AGENT : `la entregó ${AGENT}`}
            {example && !phone ? ' · con notas de ejemplo' : ''}
          </p>
        </div>
        {phone ? (
          <button
            type="button"
            className="pr-icon pr-more"
            aria-label="Opciones del prototipo"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            <Icon name="sliders" />
          </button>
        ) : null}
        {switches}
        <div className="pr-decide">
          <Button
            variant="primary"
            onClick={() =>
              setNote('Aprobar es del revisor: este prototipo solo muestra el lienzo.')
            }
          >
            Aprobar
          </Button>
        </div>
      </header>
      <main className="pr-main">
        <LiveDiagram
          key={fresh}
          id={sample}
          rounds={rounds}
          round={round}
          state={shown}
          onState={onState}
          phone={phone}
          agent={AGENT}
          sober={sober}
          onNext={() => setRound(2)}
        />
      </main>
      <p className="pr-note" role="status" hidden={!note}>
        {note}
      </p>
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
