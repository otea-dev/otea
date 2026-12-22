// The prototype of the looks: the real canvas over sample diagrams, with what the person chooses
// kept in this browser. Built into one page that opens from disk (build.mjs).

import { StrictMode, useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '../../ui/src/styles/tokens.css';
import '../../ui/src/styles/tokens-legacy.css';
import '../../ui/src/styles/base.css';
import '../../ui/src/kit/kit.css';
import '../../ui/src/icons/icons.css';
import '../../ui/src/styles/frame.css';
import '../../ui/src/styles/pops.css';
import '../../ui/src/styles/prefs.css';
import '../../ui/src/styles/projects.css';
import '../../ui/src/styles/phone.css';
import '../../ui/src/styles/touch.css';
import './harness.css';
import { PageSection } from '../../ui/src/components/PageSection.tsx';
import type { Mine } from '../../ui/src/diagram-live/Card.tsx';
import LiveDiagram from '../../ui/src/diagram-live/LiveDiagram.tsx';
import type { Looks, Style } from '../../ui/src/diagram-live/looks.ts';
import { StylePreference } from '../../ui/src/diagram-live/StylePreference.tsx';
import { StyleAnswers } from '../../ui/src/diagram-live/StyleQuestion.tsx';
import { keepStyle, usePreferredStyle } from '../../ui/src/diagram-live/style-pref.ts';
import { LANGUAGE_KEY, startLanguage } from '../../ui/src/i18n/i18n.ts';
import { Seg } from '../../ui/src/kit/Seg.tsx';
import { SAMPLES, type Sample } from './data.ts';

type View = 'prototipo' | 'pregunta' | 'preferencias';
const VIEWS: readonly View[] = ['prototipo', 'pregunta', 'preferencias'];
const PREFIX = 'otea-proto.';

function stored<T>(key: string, otherwise: T): T {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : otherwise;
  } catch {
    return otherwise;
  }
}
function keep(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Held for this visit only.
  }
}

// The address says what is open: #prototipo/cobro, #pregunta, #preferencias.
const onHash = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};
const useHash = () => useSyncExternalStore(onHash, () => window.location.hash.slice(1));

const PHONE = '(max-width: 700px)';
const onPhone = (listener: () => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};
const usePhone = () => useSyncExternalStore(onPhone, () => window.matchMedia(PHONE).matches);

type Points = Record<string, { x: number; y: number }>;

function Canvas({ sample, phone }: { sample: Sample; phone: boolean }) {
  const [places, setPlaces] = useState(() => stored<Points>(`places.${sample.id}`, {}));
  const [looks, setLooks] = useState(() =>
    stored<Looks | undefined>(`looks.${sample.id}`, undefined),
  );
  const [mine, setMine] = useState<Mine[]>([]);
  return (
    <div className="rv-diagram-live">
      <LiveDiagram
        id={sample.id}
        doc={sample.doc}
        was={sample.was}
        changes={sample.changes}
        mine={mine}
        notes={[]}
        saved={places}
        savedLooks={looks}
        phone={phone}
        onPlace={async (moves) => {
          const next = { ...places };
          for (const [id, at] of Object.entries(moves)) {
            if (at) next[id] = at;
            else delete next[id];
          }
          setPlaces(next);
          keep(`places.${sample.id}`, next);
          return true;
        }}
        onLooks={async (next) => {
          setLooks(next);
          keep(`looks.${sample.id}`, next);
          return true;
        }}
        onPropose={async (proposal) => {
          setMine((of) => [...of, { note: of.length + 1, proposal, sent: false }]);
          return true;
        }}
        onWithdraw={async (note) => {
          setMine((of) => of.filter((m) => m.note !== note));
          return true;
        }}
      />
    </div>
  );
}

const said = (s: Style) =>
  [
    s.colour ? 'con color' : 'sobrio',
    s.kinds ? 'cajas según qué son' : 'cajas iguales',
    s.icons ? 'con iconos' : 'sin iconos',
  ].join(', ');

function Question() {
  const preferred = usePreferredStyle();
  return (
    <div className="proto-page">
      <div className="proto-turn" data-who="mine">
        <p>Hazme un diagrama de cómo se cobra un pedido.</p>
      </div>
      <div className="proto-turn">
        <b>Asistente</b>
        <p>
          Lo armo ahora. Antes, una sola vez: ¿cómo te gustan los diagramas? Elige el que se
          parezca.
        </p>
        <StyleAnswers value={preferred} onAnswer={keepStyle} />
        <p className="proto-quiet">
          {preferred
            ? 'Anotado. Se cambia en «Estilo» o en Preferencias.'
            : 'Si te equivocas no pasa nada: el dibujo se cambia al instante.'}
        </p>
      </div>
      {preferred ? (
        <div className="proto-next">
          <span>lo que lee el agente en otea next</span>
          <code>La persona prefiere sus diagramas: {said(preferred)}.</code>
          <button type="button" className="plink" onClick={() => keepStyle(undefined)}>
            Preguntar de nuevo
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Preferences() {
  return (
    <div className="proto-scroll">
      <div className="page pj-settings prefs-page">
        <header className="head">
          <div className="kicker">
            <b>Preferencias</b> &nbsp;·&nbsp; este ordenador
          </div>
          <h1 className="display">Preferencias</h1>
          <p className="dek">Lo tuyo, no del proyecto: cómo se ve y habla Otea para ti.</p>
        </header>
        <div className="pj-body">
          <PageSection name="Diagramas" stack>
            <StylePreference />
          </PageSection>
        </div>
      </div>
    </div>
  );
}

function App() {
  const hash = useHash();
  const phone = usePhone();
  const [first, second] = hash.split('/');
  const view = VIEWS.find((v) => v === first) ?? 'prototipo';
  const sample = SAMPLES.find((s) => s.id === second) ?? SAMPLES[0];
  const [theme, setTheme] = useState(() =>
    stored<'light' | 'dark'>(
      'theme',
      window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    ),
  );
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    keep('theme', theme);
  }, [theme]);
  const [round, setRound] = useState(0);
  if (!sample) return null;
  return (
    <div className="proto" data-view={view}>
      <header className="proto-head">
        <nav aria-label="Vistas">
          <Seg<View>
            label="Vista"
            value={view}
            options={[
              { value: 'prototipo', label: 'Prototipo' },
              { value: 'pregunta', label: 'La pregunta' },
              { value: 'preferencias', label: 'Preferencias' },
            ]}
            onChange={(next) => {
              window.location.hash = next;
            }}
          />
        </nav>
        {view === 'prototipo' ? (
          <Seg<Sample['id']>
            label="Diagrama"
            value={sample.id}
            options={SAMPLES.map((s) => ({ value: s.id, label: s.name }))}
            onChange={(next) => {
              window.location.hash = `prototipo/${next}`;
            }}
          />
        ) : null}
        <div className="proto-tools">
          {/* The canvas keeps the wheel for itself, so the pictures under it have their own way. */}
          {document.getElementById('fotos') ? (
            <button
              type="button"
              className="plink"
              onClick={() =>
                document.getElementById('fotos')?.scrollIntoView({ behavior: 'smooth' })
              }
            >
              Fotos
            </button>
          ) : null}
          <button
            type="button"
            className="plink"
            onClick={() => {
              for (const key of Object.keys(window.localStorage))
                if (key.startsWith(PREFIX) && key !== `${PREFIX}theme`)
                  window.localStorage.removeItem(key);
              keepStyle(undefined);
              setRound((r) => r + 1);
            }}
          >
            Empezar de cero
          </button>
          <Seg<'light' | 'dark'>
            label="Tema"
            value={theme}
            options={[
              { value: 'light', label: 'Claro' },
              { value: 'dark', label: 'Oscuro' },
            ]}
            onChange={setTheme}
          />
        </div>
      </header>
      <main>
        {view === 'pregunta' ? (
          <Question />
        ) : view === 'preferencias' ? (
          <Preferences />
        ) : (
          <Canvas key={`${sample.id}.${round}`} sample={sample} phone={phone} />
        )}
      </main>
    </div>
  );
}

// In Spanish before the first render, whatever the browser prefers (setLanguage would change it
// after, with a crossfade).
try {
  window.localStorage.setItem(LANGUAGE_KEY, 'es');
} catch {
  // Site data blocked: the browser's own language.
}
startLanguage();
const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
