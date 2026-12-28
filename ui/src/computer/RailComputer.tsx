import { useApp } from '../app/context.tsx';
import { useWorkspace } from '../app/workspace.ts';
import { t } from '../i18n/i18n.ts';
import {
  besideTitle,
  type ComputerOn,
  dotsOf,
  RESOURCES,
  type Resource,
  STALE_MS,
  sentenceOf,
  totalText,
} from './model.ts';
import { type ComputerRead, useComputer } from './store.ts';

// The computer's line in the menu, just over Preferencias, only while turns are on: how many wait,
// and one row of dots for each resource with what is used of it. Folded, the rail keeps three small
// columns; a short window keeps the percentages alone (computer.css). A press opens the page.

const SHORT: Readonly<Record<Resource, 'computer.cpu' | 'computer.ram' | 'computer.gpu'>> = {
  cpu: 'computer.cpu',
  ram: 'computer.ram',
  gpu: 'computer.gpu',
};
const WORDS = {
  cpu: 'computer.processor',
  ram: 'computer.memory',
  gpu: 'computer.card',
} as const;

const keptOf = (view: ComputerOn, resource: Resource) =>
  resource === 'gpu' ? 0 : view.kept[resource];

function Dots({ view, resource }: { view: ComputerOn; resource: Resource }) {
  return (
    <span className="pc-dots">
      {dotsOf(view.now?.[resource] ?? null, keptOf(view, resource)).map((dot, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: sixteen places, each its own
        <i key={index} data-dot={dot} />
      ))}
    </span>
  );
}

// The line itself, over what was read.
export function ComputerLine({ read, folded }: { read: ComputerRead; folded: boolean }) {
  const app = useApp();
  const { view } = read;
  if (!view || view.state === 'off') return null;
  const open = () => app.go({ view: 'computer' });
  const title = t('computer.title');
  if (view.state === 'unreadable') {
    return (
      <button
        type="button"
        className="pc"
        data-unreadable=""
        // Folded, the words are not drawn and would not name the button.
        aria-label={folded ? `${title}: ${t('computer.unreadableShort')}` : undefined}
        onClick={open}
      >
        <span className="pc-head">
          <span className="pc-name">{t('computer.menu')}</span>
          <span className="pc-wait">{t('computer.unreadableShort')}</span>
        </span>
        <span className="pc-folded" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </button>
    );
  }
  const late = read.now - read.at;
  const stale = late > STALE_MS;
  const said = besideTitle(view, late);
  const sentences = RESOURCES.map((each) =>
    sentenceOf(t(WORDS[each]), view.now?.[each] ?? null, keptOf(view, each)),
  ).join(' ');
  const tip = [
    title,
    ...RESOURCES.map((each) => `${t(SHORT[each])} ${totalText(view.now?.[each] ?? null)}`),
    ...(said ? [said] : []),
  ].join(' · ');
  return (
    <button
      type="button"
      className="pc"
      data-guide="meter"
      data-stale={stale ? '' : undefined}
      // Folded, the rows are gone and the tip says them.
      data-tip={folded ? tip : undefined}
      aria-label={folded ? [`${title}.`, sentences, said].filter(Boolean).join(' ') : undefined}
      onClick={open}
    >
      <span className="pc-head">
        <span className="pc-name">{t('computer.menu')}</span>
        {said ? <span className="pc-wait">{said}</span> : null}
      </span>
      <span className="visually-hidden">{sentences}</span>
      <span className="pc-rows" aria-hidden="true">
        {RESOURCES.map((each) => {
          const share = view.now?.[each] ?? null;
          return (
            <span className="pc-row" key={each} data-none={share ? undefined : ''}>
              <span className="pc-label">{t(SHORT[each])}</span>
              {/* With no reading the words take the dots' place: none is lit, and none is zero. */}
              {share ? <Dots view={view} resource={each} /> : null}
              <span className="pc-pct">{totalText(share)}</span>
            </span>
          );
        })}
      </span>
      <span className="pc-folded" aria-hidden="true">
        {RESOURCES.map((each) => {
          const share = view.now?.[each];
          return (
            <i key={each} data-none={share ? undefined : ''}>
              <b style={{ transform: `scaleY(${(share?.total ?? 0) / 100})` }} />
              <u style={{ transform: `scaleY(${(share?.agents ?? 0) / 100})` }} />
            </i>
          );
        })}
      </span>
    </button>
  );
}

function Watching() {
  const app = useApp();
  const ws = useWorkspace();
  const read = useComputer(app.version);
  return <ComputerLine read={read} folded={ws.folded} />;
}

// The phone has no rail: nothing is read for a line nobody sees.
export function RailComputer() {
  return useApp().phone ? null : <Watching />;
}
