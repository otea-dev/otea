// «Recorrido»: the routes of the diagram, each with its traveller and its steps, and the bar that
// plays them.

import { useState } from 'react';
import type { IconName } from '../../../../../src/core/diagram-look.ts';
import { Glyph } from '../../../../../ui/src/diagram-live/Box.tsx';
import { findIcons, iconName } from '../../../../../ui/src/diagram-live/icons.ts';
import type { Diagram, Route } from '../format/diagram.ts';
import { Button, Icon, Seg } from '../seams/controls.tsx';
import { say } from '../seams/lang.ts';
import {
  addRoute,
  apartSteps,
  changeRoute,
  removeRoute,
  removeStep,
  setStepText,
} from './commands.ts';
import { onStage, useShown } from './Playback.tsx';
import type { Player } from './player.ts';

// Offered first: what most often travels.
const TRAVELLERS: IconName[] = [
  'package',
  'mail',
  'coin',
  'card',
  'person',
  'file',
  'bell',
  'key',
  'cart',
  'truck',
  'database',
  'bolt',
];

function Traveller({ value, onPick }: { value: IconName; onPick: (icon: IconName) => void }) {
  const [said, setSaid] = useState('');
  const [open, setOpen] = useState(false);
  const usual = TRAVELLERS.filter((i) => findIcons('').includes(i));
  const shown = open ? findIcons(said) : usual.includes(value) ? usual : [value, ...usual];
  return (
    <div className="pg-travellers">
      {open ? (
        <input
          type="search"
          value={said}
          placeholder={say('Buscar un icono', 'Find an icon')}
          aria-label={say('Buscar un icono', 'Find an icon')}
          onChange={(e) => setSaid(e.target.value)}
        />
      ) : null}
      <div role="radiogroup" aria-label={say('Icono que viaja', 'The icon that travels')}>
        {shown.map((icon) => (
          // biome-ignore lint/a11y/useSemanticElements: a radio that shows what it gives
          <button
            key={icon}
            type="button"
            role="radio"
            aria-checked={icon === value}
            aria-label={iconName(icon)}
            title={iconName(icon)}
            data-icon={icon}
            onClick={() => {
              onPick(icon);
              setOpen(false);
              setSaid('');
            }}
          >
            <Glyph icon={icon} />
          </button>
        ))}
      </div>
      <button type="button" className="pg-link" onClick={() => setOpen(!open)}>
        {open ? say('Menos iconos', 'Fewer icons') : say('Más iconos', 'More icons')}
      </button>
    </div>
  );
}

export function RouteChooser({
  routes,
  value,
  onPick,
}: {
  routes: readonly Route[];
  value: string | undefined;
  onPick: (id: string) => void;
}) {
  return (
    <div className="pg-routes" role="radiogroup" aria-label={say('Recorridos', 'Walkthroughs')}>
      {routes.map((r) => (
        // biome-ignore lint/a11y/useSemanticElements: a radio that shows what it gives
        <button
          key={r.id}
          type="button"
          role="radio"
          aria-checked={r.id === value}
          onClick={() => onPick(r.id)}
        >
          <Glyph icon={r.icon} />
          {r.name}
        </button>
      ))}
    </div>
  );
}

type Props = {
  doc: Diagram;
  route: Route | undefined;
  onRoute: (id: string | undefined) => void;
  onDoc: (doc: Diagram, kind?: string) => void;
  onClose: () => void;
};

export function RoutePanel({ doc, route, onRoute, onDoc, onClose }: Props) {
  const name = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
  const apart = route ? apartSteps(doc, route) : new Set<number>();
  const create = () => {
    const n = doc.routes.length + 1;
    const made = addRoute(doc, say(`Recorrido ${n}`, `Walkthrough ${n}`), 'package');
    if (!made.id) return;
    onDoc(made.doc);
    onRoute(made.id);
  };
  return (
    <section className="pg-card dl-float" aria-label={say('Recorrido', 'Walkthrough')}>
      <header>
        <h2>{say('Recorrido', 'Walkthrough')}</h2>
        <button
          type="button"
          className="dl-x"
          aria-label={say('Cerrar', 'Close')}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="pg-body">
        {doc.routes.length > 1 ? (
          <RouteChooser routes={doc.routes} value={route?.id} onPick={onRoute} />
        ) : null}
        {route ? (
          <>
            <label className="pg-field">
              <span>{say('Nombre', 'Name')}</span>
              <input
                value={route.name}
                maxLength={120}
                onChange={(e) =>
                  onDoc(changeRoute(doc, route.id, { name: e.target.value }), `route ${route.id}`)
                }
              />
            </label>
            <Seg
              well
              label={say('Cómo viaja', 'How it travels')}
              value={route.mode}
              options={[
                { value: 'icon', label: say('Con icono', 'With an icon') },
                { value: 'pulse', label: say('Solo pulso', 'Pulse only') },
              ]}
              onChange={(mode) => onDoc(changeRoute(doc, route.id, { mode }))}
            />
            {route.mode === 'icon' ? (
              <Traveller
                value={route.icon}
                onPick={(icon) => onDoc(changeRoute(doc, route.id, { icon }))}
              />
            ) : null}
            <p className="pg-hint">
              {route.steps.length
                ? say(
                    'Toca la caja siguiente. Si no está unida, se busca el camino.',
                    'Tap the next box. If it is not joined, the way there is found.',
                  )
                : say(
                    'Toca la caja donde empieza, y luego las siguientes en orden.',
                    'Tap the box where it starts, then the next ones in order.',
                  )}
            </p>
            <ol className="pg-steps">
              {route.steps.map((step, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a route may pass a box twice
                <li key={`${i} ${step.box}`} data-apart={apart.has(i) || undefined}>
                  <i>{i + 1}</i>
                  <div>
                    <b>{name(step.box)}</b>
                    <input
                      value={step.text ?? ''}
                      maxLength={200}
                      placeholder={say('Qué pasa aquí (opcional)', 'What happens here (optional)')}
                      aria-label={say(`Texto del paso ${i + 1}`, `Text of step ${i + 1}`)}
                      onChange={(e) =>
                        onDoc(
                          setStepText(doc, route.id, i, e.target.value),
                          `step ${route.id} ${i}`,
                        )
                      }
                    />
                    {apart.has(i) ? (
                      <small>
                        {say(
                          'No hay flecha desde el paso anterior.',
                          'No arrow from the step before.',
                        )}
                      </small>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="dl-x"
                    aria-label={say(`Quitar el paso ${i + 1}`, `Remove step ${i + 1}`)}
                    onClick={() => onDoc(removeStep(doc, route.id, i))}
                  >
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="pg-hint">
            {say(
              'Un recorrido es un camino por las cajas que se puede ver paso a paso.',
              'A walkthrough is a way through the boxes that can be watched step by step.',
            )}
          </p>
        )}
      </div>
      <footer>
        <Button size="sm" onClick={create}>
          <Icon name="plus" />
          {say('Nuevo recorrido', 'New walkthrough')}
        </Button>
        {route ? (
          <Button
            size="sm"
            variant="text"
            onClick={() => {
              onDoc(removeRoute(doc, route.id));
              onRoute(undefined);
            }}
          >
            <Icon name="trash" />
            {say('Quitar', 'Remove')}
          </Button>
        ) : null}
      </footer>
    </section>
  );
}

export const SPEEDS = ['0.5', '1', '1.5', '2'] as const;
export type Speed = (typeof SPEEDS)[number];

type BarProps = {
  player: Player;
  speed: Speed;
  loop: boolean;
  // The route is being watched: the drawing shows its moment.
  watching: boolean;
  onWatch: (watching: boolean) => void;
  onSpeed: (speed: Speed) => void;
  onLoop: (loop: boolean) => void;
};

export function PlayBar({ player, speed, loop, watching, onWatch, onSpeed, onLoop }: BarProps) {
  const shown = useShown(player);
  const frame = onStage(player);
  const n = player.plan.steps.length;
  const step = (to: () => void) => () => {
    onWatch(true);
    to();
  };
  return (
    <>
      {watching && frame.words && frame.wordsSeen > 0.01 ? (
        <p className="pg-caption" style={{ opacity: frame.wordsSeen }}>
          {frame.words}
        </p>
      ) : null}
      {/* biome-ignore lint/a11y/useSemanticElements: the player's controls */}
      <div
        className="pg-play dl-float"
        role="group"
        aria-label={say('Reproducir el recorrido', 'Play the walkthrough')}
      >
        <button
          type="button"
          aria-label={say('Paso anterior', 'Previous step')}
          onClick={step(player.previous)}
        >
          <Icon name="prev" />
        </button>
        <button
          type="button"
          className="pg-go"
          aria-label={shown.playing ? say('Pausar', 'Pause') : say('Reproducir', 'Play')}
          onClick={() => {
            if (shown.playing) return player.pause();
            onWatch(true);
            player.play();
          }}
        >
          <Icon name={shown.playing ? 'pause' : 'play'} />
        </button>
        <button
          type="button"
          aria-label={say('Paso siguiente', 'Next step')}
          onClick={step(player.next)}
        >
          <Icon name="next" />
        </button>
        <span className="pg-count" data-playing={shown.playing || undefined}>
          {say('Paso', 'Step')} {watching ? frame.step + 1 : 1} {say('de', 'of')} {n}
        </span>
        <Seg
          label={say('Velocidad', 'Speed')}
          value={speed}
          options={SPEEDS.map((v) => ({ value: v, label: `${say(v.replace('.', ','), v)}×` }))}
          onChange={onSpeed}
        />
        <button
          type="button"
          aria-label={say('Repetir', 'Repeat')}
          title={say('Repetir', 'Repeat')}
          aria-pressed={loop}
          onClick={() => onLoop(!loop)}
        >
          <Icon name="loop" />
        </button>
        {watching ? (
          <button
            type="button"
            aria-label={say('Dejar de ver', 'Stop watching')}
            title={say('Dejar de ver', 'Stop watching')}
            onClick={() => {
              player.pause();
              onWatch(false);
            }}
          >
            <Icon name="close" />
          </button>
        ) : null}
      </div>
    </>
  );
}
