// The card of a box or of an arrow: what it is, what it is joined to, what the person has said on
// it, and what they can ask or propose.

import { useState } from 'react';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { MenuItem } from '../kit/pop/Menu.tsx';
import { Pop } from '../kit/pop/Pop.tsx';
import { KindGlyph, MARK_TAG } from './Box.tsx';
import type { DiagramFile, DiagramZone, EdgeStyle } from './format.ts';
import { kindOf, kindWord } from './kinds.ts';
import {
  type Change,
  type Drawn,
  type DrawnEdge,
  type DrawnNode,
  fieldsChanged,
  type Note,
  type Proposal,
  phrase,
  type Question,
  STYLE_WORD,
  type Target,
  targetOfProposal,
} from './model.ts';

const FIELD_WORD: Record<string, string> = {
  label: 'nombre',
  kind: 'tipo',
  zone: 'zona',
  status: 'estado',
  description: 'descripción',
  files: 'archivos',
};

export type CardActions = {
  close: () => void;
  go: (t: Target) => void;
  ask: (t: Target, text: string) => void;
  note: (t: Target, text: string) => void;
  dropNote: (id: string) => void;
  dropChange: (id: string) => void;
  rename: (t: Target) => void;
  relabel: (t: Target, label: string) => void;
  restyle: (edge: string, style: EdgeStyle) => void;
  remove: (t: Target) => void;
  moveZone: (node: string, zone: string | undefined) => void;
};

type Props = {
  target: Target;
  drawn: Drawn;
  files: readonly DiagramFile[];
  before: DiagramFile | undefined;
  zones: readonly DiagramZone[];
  changes: readonly Change[];
  notes: readonly Note[];
  questions: readonly Question[];
  round: number;
  agent: string;
  // Boxes and arrows can be changed: on the desk, before the round is sent.
  editable: boolean;
  phone: boolean;
  sent: boolean;
  actions: CardActions;
};

function Composer({
  kind,
  agent,
  onSend,
  onCancel,
}: {
  kind: 'ask' | 'note';
  agent: string;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const send = () => text.trim() && onSend(text.trim());
  return (
    <form
      className="dl-composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        aria-label={kind === 'ask' ? 'Tu pregunta' : 'Tu nota'}
        placeholder={kind === 'ask' ? '¿Qué quieres saber de esto?' : 'Qué hay que corregir aquí'}
        rows={3}
        value={text}
        ref={(el) => el?.focus({ preventScroll: true })}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onCancel();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
        }}
      />
      <p className="dl-hint">
        {kind === 'ask'
          ? `Le llega a ${agent} ahora, sin esperar a que mandes tus cambios.`
          : 'Se manda junto con tus cambios.'}
      </p>
      <div className="dl-row">
        <Button size="sm" variant="text" onClick={onCancel}>
          Cancelar
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!text.trim()}>
          {kind === 'ask' ? 'Enviar pregunta' : 'Guardar nota'}
        </Button>
      </div>
    </form>
  );
}

// A choice from Otea's own menu, never the browser's list.
function Choose({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  // What the button says.
  value: string;
  options: readonly { value: string; word: string; on?: boolean }[];
  onPick: (value: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={setAnchor}
        type="button"
        className="dl-choose"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {value}
        <Icon name="chevron" />
      </button>
      <Pop
        open={open}
        anchor={anchor}
        place="above"
        edge="bottom"
        label={label}
        className="dl-menu"
        onClose={() => setOpen(false)}
      >
        {options.map((o) => (
          <MenuItem key={o.value} on={!!o.on} onPick={() => onPick(o.value)}>
            {o.word}
          </MenuItem>
        ))}
      </Pop>
    </>
  );
}

export function Card(props: Props) {
  const { target, drawn, zones, changes, notes, questions, agent, actions, editable, phone } =
    props;
  const [composing, setComposing] = useState<'ask' | 'note'>();
  const node: DrawnNode | undefined =
    'node' in target ? drawn.nodes.find((n) => n.id === target.node) : undefined;
  const edge: DrawnEdge | undefined =
    'edge' in target ? drawn.edges.find((e) => e.id === target.edge) : undefined;
  const item = node ?? edge;
  if (!item) return null;

  const same = (t: Target) =>
    'node' in t
      ? 'node' in target && t.node === target.node
      : 'edge' in target && t.edge === target.edge;
  const name = (id: string) => drawn.nodes.find((n) => n.id === id)?.label ?? id;
  const zoneName = (id: string | undefined) => zones.find((z) => z.id === id)?.label;
  const mineHere = changes.filter((c) => same(targetOfProposal(c.proposal)));
  const notesHere = notes.filter((n) => same(n.target));
  const askedHere = questions.filter((q) => same(q.target));
  const isNew = item.mine.includes('new');
  const gone = item.mark === 'removed';
  const removing = item.mine.includes('removed');
  const extra: Proposal[] = changes.map((c) => c.proposal);

  // What the agent changed here since the round before.
  let changedFields = '';
  let wasText: string | undefined;
  if (node && node.mark === 'changed') {
    const old = props.before?.nodes.find((n) => n.id === node.id);
    const now = props.files.at(-1)?.nodes.find((n) => n.id === node.id);
    if (old && now) {
      changedFields = fieldsChanged(old, now)
        .map((f) => FIELD_WORD[f])
        .join(', ');
      if (old.description && old.description !== now.description) wasText = old.description;
    }
  }
  if (edge && edge.mark === 'changed') {
    const old = props.before?.edges.find((e) => e.id === edge.id);
    if (old?.label && old.label !== edge.label) wasText = old.label;
  }

  const joins = node
    ? drawn.edges.filter((e) => (e.from === node.id || e.to === node.id) && e.mark !== 'removed')
    : [];

  return (
    <section
      className="dl-card dl-float"
      aria-label={node ? 'Ficha de la caja' : 'Ficha de la conexión'}
    >
      <header>
        <p className="dl-card-kind" data-family={node ? kindOf(node.kind).family : undefined}>
          {node ? <KindGlyph kind={node.kind} /> : null}
          {node
            ? `${kindWord(node.kind)}${zoneName(node.zone) ? ` · ${zoneName(node.zone)}` : ''}`
            : `Conexión · ${STYLE_WORD[edge?.style ?? 'sync']}`}
        </p>
        <button type="button" className="dl-x" aria-label="Cerrar la ficha" onClick={actions.close}>
          <Icon name="close" />
        </button>
        {node ? (
          <h2>{node.label}</h2>
        ) : (
          <h2 className="dl-ends">
            <button type="button" onClick={() => actions.go({ node: edge?.from ?? '' })}>
              {name(edge?.from ?? '')}
            </button>
            <span aria-hidden="true">→</span>
            <span className="visually-hidden"> hacia </span>
            <button type="button" onClick={() => actions.go({ node: edge?.to ?? '' })}>
              {name(edge?.to ?? '')}
            </button>
          </h2>
        )}
        {edge?.label ? <p className="dl-dek">«{edge.label}»</p> : null}
        {node?.status ? <p className="dl-state">{node.status}</p> : null}
      </header>

      <div className="dl-card-body">
        {item.mark ? (
          <p className="dl-since" data-mark={item.mark}>
            <b>{MARK_TAG[item.mark]}</b>
            {item.mark === 'changed' && changedFields ? ` ${changedFields}` : ' en esta ronda'}
            {item.was && item.mine.length === 0 ? <del>antes: {item.was}</del> : null}
            {wasText ? <del>antes: {wasText}</del> : null}
          </p>
        ) : null}
        {mineHere.map((c) => (
          <p key={c.id} className="dl-mine">
            <span>
              {phrase(c.proposal, props.files, extra)}
              {props.sent ? <i> · enviado</i> : null}
            </span>
            {props.sent ? null : (
              <button type="button" onClick={() => actions.dropChange(c.id)}>
                Deshacer
              </button>
            )}
          </p>
        ))}
        {node?.description ? <p className="dl-text">{node.description}</p> : null}
        {edge && isNew && editable ? (
          <div className="dl-new-edge">
            <label>
              <span>Qué pasa por aquí</span>
              <input
                defaultValue={edge.label ?? ''}
                key={edge.id}
                placeholder="por ejemplo: avisa que se pagó"
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                onBlur={(e) => actions.relabel({ edge: edge.id }, e.currentTarget.value.trim())}
              />
            </label>
            <div className="dl-how">
              <span>Cómo</span>
              <Choose
                label="Cómo viaja"
                value={STYLE_WORD[edge.style ?? 'sync']}
                options={Object.entries(STYLE_WORD).map(([v, w]) => ({
                  value: v,
                  word: w,
                  on: v === (edge.style ?? 'sync'),
                }))}
                onPick={(v) => actions.restyle(edge.id, v as EdgeStyle)}
              />
            </div>
          </div>
        ) : null}
        {node?.files?.length ? (
          <>
            <h3>Archivos</h3>
            <ul className="dl-files">
              {node.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </>
        ) : null}
        {joins.length ? (
          <>
            <h3>Conexiones</h3>
            <ul className="dl-joins">
              {joins.map((e) => {
                const out = e.from === node?.id;
                return (
                  <li key={e.id}>
                    <button type="button" onClick={() => actions.go({ edge: e.id })}>
                      <span className="dl-dir">{out ? 'a' : 'de'}</span>
                      <b>{name(out ? e.to : e.from)}</b>
                      {e.label ? <i>{e.label}</i> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
        {notesHere.length ? (
          <>
            <h3>Tus notas</h3>
            <ul className="dl-said">
              {notesHere.map((n) => (
                <li key={n.id}>
                  <p>{n.text}</p>
                  {n.round < props.round ? <p className="dl-hint">De la ronda {n.round}</p> : null}
                  {n.reply ? (
                    <p className="dl-reply">
                      {agent}: {n.reply}
                    </p>
                  ) : null}
                  {props.sent || n.reply || n.round < props.round ? null : (
                    <button type="button" onClick={() => actions.dropNote(n.id)}>
                      Quitar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {askedHere.length ? (
          <>
            <h3>Preguntas</h3>
            <ul className="dl-said">
              {askedHere.map((q) => (
                <li key={q.id}>
                  <p>{q.text}</p>
                  <p className="dl-reply">
                    {q.answer
                      ? `${agent}: ${q.answer}`
                      : `Enviada a ${agent}, sin respuesta todavía`}
                  </p>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>

      <footer>
        {composing ? (
          <Composer
            kind={composing}
            agent={agent}
            onCancel={() => setComposing(undefined)}
            onSend={(text) => {
              (composing === 'ask' ? actions.ask : actions.note)(target, text);
              setComposing(undefined);
            }}
          />
        ) : (
          <>
            <div className="dl-row">
              <Button onClick={() => setComposing('ask')}>Preguntar sobre esto</Button>
              {props.sent ? null : <Button onClick={() => setComposing('note')}>Anotar</Button>}
            </div>
            {editable && !gone ? (
              <div className="dl-row dl-edit">
                {removing ? null : (
                  <Button size="sm" variant="text" onClick={() => actions.rename(target)}>
                    {node ? 'Renombrar' : 'Cambiar texto'}
                  </Button>
                )}
                {node && !removing ? (
                  <Choose
                    label="Mover a otra zona"
                    value="Mover a…"
                    options={[
                      ...zones
                        .filter((z) => z.id !== node.zone)
                        .map((z) => ({
                          value: z.id,
                          word: z.parent ? `${zoneName(z.parent) ?? ''} · ${z.label}` : z.label,
                        })),
                      ...(node.zone ? [{ value: '', word: 'Fuera de las zonas' }] : []),
                    ]}
                    onPick={(v) => actions.moveZone(node.id, v || undefined)}
                  />
                ) : null}
                <Button
                  size="sm"
                  variant="text"
                  className="dl-drop"
                  onClick={() => actions.remove(target)}
                >
                  {removing ? 'No quitar' : 'Quitar'}
                </Button>
              </div>
            ) : null}
            {phone && !props.sent ? (
              <p className="dl-hint">Mover, conectar y cambiar cajas se hace en el escritorio.</p>
            ) : null}
            {props.sent && !phone ? (
              <p className="dl-hint">Ya mandaste esta ronda. Lo que sigue se ve en la próxima.</p>
            ) : null}
          </>
        )}
      </footer>
    </section>
  );
}
