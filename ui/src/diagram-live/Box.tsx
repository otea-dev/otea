// One box: a sheet with a hairline, its icon, its kind named, its name in the serif. The shape and
// the colour are the kind's, the file's or the person's (looks.ts); every shape keeps the one size
// the layout knows, so no layout depends on a look.

import { memo, useRef } from 'react';
import type { BoxShape, Hue, IconName } from '../../../src/core/diagram-look.ts';
import { t } from '../i18n/i18n.ts';
import { ICON_SET } from './icons.ts';
import { kindWord } from './kinds.ts';
import { outlineOf } from './looks.ts';
import type { DrawnNode, Mark, Mine, Point } from './model.ts';
import type { Outline, Side } from './shapes.ts';

export function Glyph({ icon }: { icon: IconName }) {
  return (
    <svg className="dl-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICON_SET[icon].d} />
    </svg>
  );
}

// The ring is drawn only where it shows: hundreds of boxes are that many paths less.
function Sheet({ drawing, ring, fresh }: { drawing: Outline; ring: boolean; fresh: boolean }) {
  const { outline, face, detail } = drawing;
  return (
    <svg
      className="dl-sheet"
      viewBox="0 0 216 64"
      aria-hidden="true"
      data-fresh={fresh || undefined}
    >
      <path className="dl-shade" d={outline} />
      {ring ? <path className="dl-ring" d={outline} /> : null}
      <path className="dl-outline" d={outline} />
      {face ? <path className="dl-face" d={face} /> : null}
      {detail ? <path className="dl-detail" d={detail} /> : null}
    </svg>
  );
}

// The dot an arrow is pulled from sits on the outline, not on the box around it.
const portAt = (drawing: Outline, side: Side): React.CSSProperties => {
  const depth = drawing.edge?.(side, 0).in ?? 0;
  if (side === 't') return { marginTop: depth };
  if (side === 'b') return { marginBottom: depth };
  return side === 'l' ? { marginLeft: depth } : { marginRight: depth };
};

export type Pin = {
  key: string;
  // A note's number; a question shows its mark.
  text: string;
  kind: 'note' | 'question';
  look: 'mine' | 'sent' | 'attended' | 'moved' | 'open';
};

const SIGN = { added: '+', removed: '−', changed: '~' } as const;

export const markTag = (mark: Mark) => `${SIGN[mark]} ${t(`live.mark.${mark}`)}`;

export function mineTag(n: { mine: readonly Mine[] }): string | undefined {
  const said = (['removed', 'new', 'moved', 'renamed'] as const).find((m) => n.mine.includes(m));
  return said ? t(`live.mine.${said}`) : undefined;
}

// Past this a name takes two lines.
export const LONG_NAME = 19;

type Props = {
  node: DrawnNode;
  at: Point;
  zoneName: string;
  shape: BoxShape | undefined;
  hue: Hue | undefined;
  icon: IconName | undefined;
  selected: boolean;
  near: boolean;
  ports: boolean;
  renaming: boolean;
  pins: readonly Pin[] | undefined;
  onRenamed: (label: string | undefined) => void;
};

export const PORTS = ['t', 'r', 'b', 'l'] as const;

export const Box = memo(function Box({
  node,
  at,
  zoneName,
  shape,
  hue,
  icon,
  selected,
  near,
  ports,
  renaming,
  pins,
  onRenamed,
}: Props) {
  const mine = mineTag(node);
  const said = [
    `${kindWord(node.kind)} ${node.label}`,
    zoneName,
    node.mark ? t(`live.mark.${node.mark}`) : '',
    mine ?? '',
  ]
    .filter(Boolean)
    .join(', ');
  const drawing = outlineOf(node.kind, shape);
  // A new shape arrives softly; the first drawing is the diagram's own arrival.
  const first = useRef(shape);
  const changed = useRef(false);
  if (first.current !== shape) changed.current = true;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a box holds its own rename field and pins
    <div
      className="dl-box"
      data-id={node.id}
      data-kind={node.kind}
      data-shape={shape ?? 'kind'}
      data-hue={hue}
      data-noicon={!icon || undefined}
      data-long={node.label.length > LONG_NAME || undefined}
      data-mark={node.mark}
      data-mine={node.mine.join(' ') || undefined}
      data-sel={selected || undefined}
      data-near={near || undefined}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      aria-label={said}
      style={{ transform: `translate(${at.x}px, ${at.y}px)` }}
    >
      <Sheet key={shape ?? 'kind'} drawing={drawing} ring={selected} fresh={changed.current} />
      {icon ? <Glyph icon={icon} /> : null}
      <span className="dl-kind">
        {kindWord(node.kind)}
        {node.status ? <i>{node.status}</i> : null}
      </span>
      {renaming ? (
        <input
          className="dl-rename"
          defaultValue={node.label}
          aria-label={t('live.boxName')}
          ref={(el) => {
            el?.focus();
            el?.select();
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') onRenamed(e.currentTarget.value);
            if (e.key === 'Escape') onRenamed(undefined);
          }}
          onBlur={(e) => onRenamed(e.currentTarget.value)}
        />
      ) : (
        <span className="dl-title" title={node.label}>
          {node.label}
        </span>
      )}
      {node.was ? <del className="dl-was">{t('live.was', { what: node.was })}</del> : null}
      {mine ? (
        <span className="dl-tag mine">{mine}</span>
      ) : node.mark ? (
        <span className="dl-tag" data-mark={node.mark}>
          {markTag(node.mark)}
        </span>
      ) : null}
      {pins?.length ? (
        <span className="dl-pins">
          {pins.map((p) => (
            <span key={p.key} className="dl-pin" data-kind={p.kind} data-look={p.look}>
              {p.text}
            </span>
          ))}
        </span>
      ) : null}
      {ports
        ? PORTS.map((side) => (
            <span key={side} className="dl-port" data-port={side} style={portAt(drawing, side)} />
          ))
        : null}
    </div>
  );
});
