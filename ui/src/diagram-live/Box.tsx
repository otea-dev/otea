// One box: a sheet with a hairline, its kind drawn and named, its name in the serif. The kind also
// shapes the sheet (kinds.ts), so it reads before any word; all shapes share one size and one place
// for the words, so no layout depends on them.

import { memo } from 'react';
import { edgeAt, kindOf, kindWord, type Side } from './kinds.ts';
import type { DrawnNode, Point } from './model.ts';

export function KindGlyph({ kind }: { kind?: string | undefined }) {
  return (
    <svg className="dl-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d={kindOf(kind).glyph} />
    </svg>
  );
}

// The ring is drawn only where it shows: hundreds of boxes are that many paths less.
function Sheet({ kind, ring }: { kind?: string | undefined; ring: boolean }) {
  const { outline, face, detail } = kindOf(kind);
  return (
    <svg className="dl-sheet" viewBox="0 0 216 64" aria-hidden="true">
      <path className="dl-shade" d={outline} />
      {ring ? <path className="dl-ring" d={outline} /> : null}
      <path className="dl-outline" d={outline} />
      {face ? <path className="dl-face" d={face} /> : null}
      {detail ? <path className="dl-detail" d={detail} /> : null}
    </svg>
  );
}

// The dot an arrow is pulled from sits on the outline, not on the box around it.
const portAt = (kind: string | undefined, side: Side): React.CSSProperties => {
  const depth = edgeAt(kind, side, 0).in;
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

export const MARK_TAG = { added: '+ nuevo', removed: '− quitado', changed: '~ cambió' } as const;

export function mineTag(n: { mine: readonly string[] }): string | undefined {
  if (n.mine.includes('removed')) return 'quitar';
  if (n.mine.includes('new')) return 'tu caja nueva';
  if (n.mine.includes('moved')) return 'cambiar de zona';
  if (n.mine.includes('renamed')) return 'renombrar';
  return undefined;
}

type Props = {
  node: DrawnNode;
  at: Point;
  zoneName: string;
  selected: boolean;
  near: boolean;
  sent: boolean;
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
  selected,
  near,
  sent,
  ports,
  renaming,
  pins,
  onRenamed,
}: Props) {
  const mine = mineTag(node);
  const said = [
    `${kindWord(node.kind)} ${node.label}`,
    zoneName,
    node.mark ? MARK_TAG[node.mark].slice(2) : '',
    mine ? `propuesto: ${mine}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return (
    // biome-ignore lint/a11y/useSemanticElements: a box holds its own rename field and pins
    <div
      className="dl-box"
      data-id={node.id}
      data-kind={node.kind}
      data-family={kindOf(node.kind).family}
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
      <Sheet kind={node.kind} ring={selected} />
      <KindGlyph kind={node.kind} />
      <span className="dl-kind">
        {kindWord(node.kind)}
        {node.status ? <i>{node.status}</i> : null}
      </span>
      {renaming ? (
        <input
          className="dl-rename"
          defaultValue={node.label}
          aria-label="Nombre de la caja"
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
      {node.was ? <del className="dl-was">antes: {node.was}</del> : null}
      {mine ? (
        <span className="dl-tag mine">
          {mine}
          {sent ? ' · enviado' : ''}
        </span>
      ) : node.mark ? (
        <span className="dl-tag" data-mark={node.mark}>
          {MARK_TAG[node.mark]}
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
            <span key={side} className="dl-port" data-port={side} style={portAt(node.kind, side)} />
          ))
        : null}
    </div>
  );
});
