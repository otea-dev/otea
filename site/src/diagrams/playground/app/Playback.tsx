// A route over the live canvas, drawn from the same operations as the GIF: the lit way under the
// boxes, the glow and the traveller over them, and what is not on the route gone quiet.

import { useSyncExternalStore } from 'react';
import { outlineOf } from '../../../../../ui/src/diagram-live/looks.ts';
import type { Op } from '../export/ops.ts';
import { type Theme, withPaint } from '../export/palette.ts';
import { edgeOps, litOf, travelOps, zoneOps } from '../export/scene.ts';
import type { OnRoute } from '../play/on-route.ts';
import { type Frame, frameAt } from '../play/timeline.ts';
import type { Player } from './player.ts';
import type { Picture } from './view.ts';

export function Ops({ ops }: { ops: readonly Op[] }) {
  return ops.map((op, i) => {
    const key = i;
    if (op.k === 'group')
      return (
        <g
          key={key}
          transform={`translate(${op.x ?? 0} ${op.y ?? 0}) scale(${op.scale ?? 1})`}
          opacity={op.opacity}
          data-op={op.name}
        >
          <Ops ops={op.ops} />
        </g>
      );
    if (op.k === 'path')
      return (
        <path
          key={key}
          d={op.d}
          opacity={op.opacity}
          strokeWidth={op.width}
          strokeDasharray={op.dash?.join(' ')}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ fill: op.fill ?? 'none', stroke: op.stroke ?? 'none' }}
        />
      );
    if (op.k === 'text')
      return (
        <text
          key={key}
          x={op.x}
          y={op.y}
          opacity={op.opacity}
          textAnchor={op.anchor}
          strokeWidth={op.halo?.width}
          strokeLinejoin="round"
          style={{
            fill: op.fill,
            stroke: op.halo?.color ?? 'none',
            paintOrder: 'stroke',
            font: `${op.font.italic ? 'italic ' : ''}${op.font.weight} ${op.font.size}px var(--${op.font.family})`,
          }}
        >
          {op.text}
        </text>
      );
    return null;
  });
}

export const onStage = (player: Player): Frame =>
  frameAt(player.plan, player.read().time, player.timing);

export const useShown = (player: Player) => useSyncExternalStore(player.subscribe, player.read);

export function Playback({
  picture,
  on,
  player,
  theme,
}: {
  picture: Picture;
  on: OnRoute;
  player: Player;
  theme: Theme;
}) {
  useShown(player);
  const frame = onStage(player);
  const moment = { on, frame };
  const { travel, words, names, rings, glows } = withPaint(theme, (paint) => {
    const rings: Op[] = [];
    const glows: Op[] = [];
    for (const node of picture.drawn.nodes) {
      const box = picture.boxes.get(node.id);
      const lit = litOf(moment, node.id);
      if (!box || (!lit.glow && !lit.ring)) continue;
      const { outline } = outlineOf(node.kind, picture.dressed.get(node.id)?.shape);
      const at = (stroke: string, width: number, opacity: number): Op => ({
        k: 'group',
        x: box.x,
        y: box.y,
        ops: [{ k: 'path', d: outline, stroke: paint(stroke), width, opacity }],
      });
      if (lit.ring) rings.push(at('var(--you-wash)', 14, lit.ring));
      if (lit.glow) glows.push(at('var(--you)', 2, lit.glow));
    }
    return {
      travel: travelOps(picture, moment, paint),
      // The words the lit way runs under are written again above it, as the export does.
      words: picture.drawn.edges
        .filter((e) => on.edges.has(e.id))
        .flatMap((e) => edgeOps(picture, e, paint).words),
      names: zoneOps(picture, paint).names,
      rings,
      glows,
    };
  });
  // Ids are letters, digits and underscores: safe inside a selector.
  const quiet = picture.drawn.nodes
    .filter((n) => !on.boxes.has(n.id))
    .map((n) => `.playing .dl-box[data-id="${n.id}"]`)
    .join(',');
  const hushed = picture.drawn.edges
    .filter((e) => !on.edges.has(e.id))
    .map((e) => `.playing .dl-edge[data-id="${e.id}"]`)
    .join(',');
  return (
    <>
      {quiet ? <style>{`${quiet}{opacity:.28}`}</style> : null}
      {hushed ? <style>{`${hushed}{opacity:.18}`}</style> : null}
      <svg className="pg-travel pg-under" width="1" height="1" aria-hidden="true">
        <Ops ops={rings} />
        <Ops ops={travel.under} />
        <Ops ops={words} />
        <Ops ops={names} />
      </svg>
      <svg
        className="pg-travel pg-over"
        width="1"
        height="1"
        aria-hidden="true"
        data-step={frame.step}
      >
        <Ops ops={glows} />
        <Ops ops={travel.over} />
      </svg>
    </>
  );
}
