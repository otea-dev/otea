// One box: a sheet with a hairline, its icon, its kind named, its name in the serif, and under them
// its details as a short list. The shape and the colour are the kind's, the file's or the person's
// (looks.ts). Its size is its words' (box-size.ts), never a look's: a box with details is a sheet,
// since a pill or a drum cannot hold a list.

import { memo, useRef, useState } from 'react';
import type { BoxShape, Hue, IconName } from '../../../src/core/diagram-look.ts';
import { evidenceFileUrl } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { BOX, boxHeight, boxWidth, linesOf, sheetPath } from './box-size.ts';
import { selectOnce } from './focus.ts';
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
function Sheet({
  drawing,
  ring,
  fresh,
  height,
  slim,
}: {
  drawing: Outline;
  ring: boolean;
  fresh: boolean;
  height: number;
  slim: boolean;
}) {
  const { outline, face, detail } = drawing;
  return (
    <svg
      className="dl-sheet"
      viewBox={`0 0 216 ${height}`}
      // A narrow head takes its shape's outline narrower, not smaller.
      preserveAspectRatio={slim ? 'none' : undefined}
      style={height === BOX.h ? undefined : { height }}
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

// The picture whole, never stretched; one that does not load is said in words.
function Picture({ id, name }: { id: number | string; name: string }) {
  const [failed, setFailed] = useState(false);
  const alt = t('live.picture', { name });
  return (
    <span className="dl-picture">
      {failed ? (
        t('live.pictureFailed')
      ) : (
        <img
          src={typeof id === 'number' ? evidenceFileUrl(id) : id}
          alt={alt}
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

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
  // Named where a reading order points at it.
  htmlId?: string | undefined;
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
  htmlId,
}: Props) {
  const mine = mineTag(node);
  const lines = linesOf(node);
  const height = boxHeight(node);
  const kind = kindWord(node.kind);
  const pictured = node.picture !== undefined;
  const said = [
    [kind, node.label].filter(Boolean).join(' '),
    node.when,
    node.row,
    ...lines.map((line) => line.text),
    pictured ? t('live.withPicture') : '',
    zoneName,
    node.mark ? t(`live.mark.${node.mark}`) : '',
    mine ?? '',
  ]
    .filter(Boolean)
    .join(', ');
  const tall = lines.length > 0 || pictured || height > BOX.h;
  const drawing = tall
    ? { outline: sheetPath(height, shape === 'rect' ? 0 : 12) }
    : outlineOf(node.kind, shape);
  const shown = tall ? (shape === 'rect' ? 'rect' : 'rounded') : (shape ?? 'kind');
  // A new shape arrives softly; the first drawing is the diagram's own arrival.
  const first = useRef(shape);
  const changed = useRef(false);
  if (first.current !== shape) changed.current = true;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a box holds its own rename field and pins
    <div
      className="dl-box"
      id={htmlId}
      data-id={node.id}
      data-kind={node.kind}
      data-shape={shown}
      data-hue={hue}
      data-details={tall || undefined}
      data-picture={pictured || undefined}
      data-slim={node.slim || undefined}
      data-nokind={!(kind || node.status) || undefined}
      data-noicon={!icon || undefined}
      // Where the name is written whole it has one size, however long.
      data-long={(!node.full && node.label.length > LONG_NAME) || undefined}
      data-under={node.under !== undefined || undefined}
      data-mark={node.mark}
      data-mine={node.mine.join(' ') || undefined}
      data-sel={selected || undefined}
      data-near={near || undefined}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      aria-label={said}
      style={{
        transform: `translate(${at.x}px, ${at.y}px)`,
        ...(tall ? { height } : {}),
      }}
    >
      <Sheet
        key={shape ?? 'kind'}
        drawing={drawing}
        ring={selected}
        fresh={changed.current}
        height={height}
        slim={boxWidth(node) !== BOX.w}
      />
      {icon ? <Glyph icon={icon} /> : null}
      {kind || node.status ? (
        <span className="dl-kind">
          {kind}
          {node.status ? <i>{node.status}</i> : null}
        </span>
      ) : null}
      {renaming ? (
        <input
          className="dl-rename"
          defaultValue={node.label}
          aria-label={t('live.boxName')}
          ref={selectOnce}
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
      {lines.length ? (
        <span className="dl-details">
          {lines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines of one text, never reordered
            <span key={i} data-bullet={line.bullet || undefined}>
              {line.text}
            </span>
          ))}
        </span>
      ) : null}
      {node.picture === undefined ? null : <Picture id={node.picture} name={node.label} />}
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
