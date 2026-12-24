// What is chosen, and everything that can be done with it: the name, what it is, how it looks, what
// it joins and taking it away.

import type { Hue } from '../../../../../src/core/diagram-look.ts';
import { KINDS } from '../../../../../ui/src/diagram-live/kinds.ts';
import { LookPanel } from '../../../../../ui/src/diagram-live/LookPanel.tsx';
import type { Diagram } from '../format/diagram.ts';
import { Button, Icon } from '../seams/controls.tsx';
import { say } from '../seams/lang.ts';
import { t } from '../seams/words.ts';
import {
  connect,
  lookArrows,
  lookBoxes,
  plain,
  relabel,
  remove,
  rename,
  reverse,
  setKind,
} from './commands.ts';
import { arrowsOf, dressedOf } from './view.ts';

type Props = {
  doc: Diagram;
  boxes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
  onDoc: (doc: Diagram, kind?: string) => void;
  onClose: () => void;
};

export function SelectionCard({ doc, boxes, edges, onDoc, onClose }: Props) {
  const nodes = doc.nodes.filter((n) => boxes.has(n.id));
  const links = doc.edges.filter((e) => edges.has(e.id));
  if (!nodes.length && !links.length) return null;
  const dressed = dressedOf(doc);
  const arrows = arrowsOf(doc);
  const one = nodes.length === 1 && !links.length ? nodes[0] : undefined;
  const link = links.length === 1 && !nodes.length ? links[0] : undefined;
  const name = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
  const many = nodes.length + links.length;
  const title = one
    ? say('Caja', 'Box')
    : link
      ? say('Flecha', 'Arrow')
      : say(`${many} cosas elegidas`, `${many} things chosen`);
  const colour = (hue: Hue | 'none') =>
    onDoc(lookArrows(lookBoxes(doc, boxes, { color: hue }), edges, { color: hue }));
  return (
    <section className="pg-card dl-float" aria-label={title}>
      <header>
        <h2>{title}</h2>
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
        {one ? (
          <>
            <label className="pg-field">
              <span>{say('Nombre', 'Name')}</span>
              <input
                key={`${one.id} ${one.label}`}
                defaultValue={one.label}
                maxLength={120}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                onBlur={(e) => onDoc(rename(doc, one.id, e.currentTarget.value))}
              />
            </label>
            <label className="pg-field">
              <span>{say('Qué es', 'What it is')}</span>
              <select
                value={Object.hasOwn(KINDS, one.kind ?? '') ? one.kind : ''}
                onChange={(e) => onDoc(setKind(doc, one.id, e.target.value))}
              >
                <option value="">{t('live.kind.other')}</option>
                {Object.keys(KINDS).map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`live.kind.${kind}`)}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        {link ? (
          <>
            <p className="pg-ends">
              {name(link.from)} <span>{say('hacia', 'to')}</span> {name(link.to)}
            </p>
            <label className="pg-field">
              <span>{say('Texto', 'Text')}</span>
              <input
                key={`${link.id} ${link.label ?? ''}`}
                defaultValue={link.label ?? ''}
                maxLength={120}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                onBlur={(e) => onDoc(relabel(doc, link.id, e.currentTarget.value))}
              />
            </label>
          </>
        ) : null}
        <LookPanel
          boxes={nodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            dressed: dressed.get(n.id) ?? {},
            own: !!(n.shape || n.color || n.icon),
          }))}
          arrows={links.map((e) => ({
            id: e.id,
            dressed: arrows.get(e.id) ?? { line: 'solid', thick: false },
            own: !!(e.color || e.line || e.width),
          }))}
          onBoxes={(change) => onDoc(lookBoxes(doc, boxes, change))}
          onArrows={(change) => onDoc(lookArrows(doc, edges, change))}
          onColour={colour}
          onOriginal={() => onDoc(plain(doc, boxes, edges))}
        />
        {one && doc.nodes.length > 1 ? (
          <label className="pg-field">
            <span>{say('Unir con', 'Join to')}</span>
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) onDoc(connect(doc, one.id, e.target.value));
              }}
            >
              <option value="">{say('Elige una caja', 'Choose a box')}</option>
              {doc.nodes
                .filter(
                  (n) =>
                    n.id !== one.id && !doc.edges.some((e) => e.from === one.id && e.to === n.id),
                )
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
      </div>
      <footer>
        {link ? (
          <Button size="sm" onClick={() => onDoc(reverse(doc, link.id))}>
            {say('Invertir', 'Reverse')}
          </Button>
        ) : null}
        <Button size="sm" variant="text" onClick={() => onDoc(remove(doc, boxes, edges))}>
          <Icon name="trash" />
          {say('Quitar', 'Remove')}
        </Button>
      </footer>
    </section>
  );
}
