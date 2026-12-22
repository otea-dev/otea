// One box: a sheet with a hairline, its kind drawn and named, its name in the serif. The kind also
// shapes the sheet (a pill for who starts, a ledger's foot for data, ticks for a queue, a broken
// outline for what is not ours), so it reads before any word.

import { memo } from 'react';
import { type DrawnNode, kindWord, type Point } from './model.ts';

const GLYPHS: Record<string, string> = {
  client: 'M2.25 3.25h11.5v9.5H2.25Z M2.25 6h11.5 M4.25 4.6h.01 M6 4.6h.01',
  service: 'M8 2 13.25 5v6L8 14 2.75 11V5Z M8 6.25a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5Z',
  worker: 'M13.25 8a5.25 5.25 0 1 1-1.7-3.85 M12 1.9v2.5h-2.5 M8 5.6V8l1.7 1.2',
  store:
    'M3 4c0-1.1 2.25-2 5-2s5 .9 5 2-2.25 2-5 2-5-.9-5-2Z M3 4v8c0 1.1 2.25 2 5 2s5-.9 5-2V4 M3 8c0 1.1 2.25 2 5 2s5-.9 5-2',
  queue: 'M2.5 4v8 M5.75 4v8 M9 4v8 M11.5 8h3 M12.9 6.2 14.7 8l-1.8 1.8',
  external: 'M9.25 2.75h4v4 M13 3 7.5 8.5 M11.25 9.5v3.75H2.75v-8.5H6.5',
  other: 'M3 3h10v10H3Z',
};

export function KindGlyph({ kind = 'other' }: { kind?: string | undefined }) {
  return (
    <svg className="dl-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d={GLYPHS[kind] ?? GLYPHS.other} />
    </svg>
  );
}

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
      <span className="dl-sheet" />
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
      {ports ? PORTS.map((side) => <span key={side} className="dl-port" data-port={side} />) : null}
    </div>
  );
});
