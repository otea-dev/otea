// The two things that stand over the canvas with words: the bar that gathers what the person would
// send, and the list of what a new round changed and how their notes stand in it.

import { useState } from 'react';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import type { DiagramFile } from './format.ts';
import {
  type Change,
  compare,
  fieldsChanged,
  type Note,
  nameOf,
  noteStanding,
  phrase,
  proposalStanding,
  type Standing,
  type Target,
} from './model.ts';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type BarProps = {
  files: readonly DiagramFile[];
  changes: readonly Change[];
  notes: readonly Note[];
  sent: boolean;
  general: string;
  agent: string;
  onGeneral: (text: string) => void;
  onGo: (t: Target) => void;
  onDropChange: (id: string) => void;
  onDropNote: (id: string) => void;
  onDiscard: () => void;
  onSend: () => void;
  // The prototype only: the round that answers.
  onNext?: (() => void) | undefined;
};

export const targetOfChange = (c: Change): Target => {
  const p = c.proposal;
  if (p.op === 'add-node') return { node: p.node.id };
  if (p.op === 'add-edge') return { edge: p.edge.id };
  if (p.op === 'move-zone') return { node: p.node };
  return p.target;
};

// The whole send as the agent reads it: the list it can act on.
export function asRead(
  files: readonly DiagramFile[],
  changes: readonly Change[],
  notes: readonly Note[],
  general: string,
): string {
  const extra = changes.map((c) => c.proposal);
  const lines = [
    ...changes.map((c) => `- ${phrase(c.proposal, files, extra)}`),
    ...notes.map((n) => {
      const what = 'node' in n.target ? 'caja' : 'conexión';
      return `- diagrama · ${what} ${nameOf(files, extra, n.target)} · ${n.text}`;
    }),
  ];
  return [general, ...lines].filter(Boolean).join('\n');
}

export function ChangeBar(props: BarProps) {
  const { files, changes, notes, sent, general, agent } = props;
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const total = changes.length + notes.length;
  if (!total) return null;
  const extra = changes.map((c) => c.proposal);
  const said = count(total, 'cambio', 'cambios');
  return (
    <div className="dl-bar-wrap">
      {open ? (
        <div className="dl-bar-list dl-float">
          <ol>
            {changes.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => props.onGo(targetOfChange(c))}>
                  {phrase(c.proposal, files, extra)}
                </button>
                {sent ? null : (
                  <button
                    type="button"
                    className="dl-x"
                    aria-label="Quitar de la lista"
                    onClick={() => props.onDropChange(c.id)}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </li>
            ))}
            {notes.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => props.onGo(n.target)}>
                  <i>Nota en {nameOf(files, extra, n.target)}:</i> {n.text}
                </button>
                {sent ? null : (
                  <button
                    type="button"
                    className="dl-x"
                    aria-label="Quitar de la lista"
                    onClick={() => props.onDropNote(n.id)}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </li>
            ))}
          </ol>
          <details>
            <summary>Así lo lee {agent}</summary>
            <pre>{asRead(files, changes, notes, general)}</pre>
          </details>
        </div>
      ) : null}
      <div className="dl-bar dl-float" data-sent={sent || undefined}>
        <button
          type="button"
          className="dl-count"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {sent ? `Enviado a ${agent} · ${said}` : said}
          <Icon name="chevron" />
        </button>
        {sent ? (
          <>
            <span className="dl-wait">Espera la vuelta siguiente</span>
            {props.onNext ? (
              <Button size="sm" onClick={props.onNext}>
                Ver la vuelta 2 (ejemplo)
              </Button>
            ) : null}
          </>
        ) : (
          <>
            {writing || general ? (
              <input
                className="dl-general"
                aria-label="Nota general"
                placeholder="Lo que quieras decirle sobre todo"
                defaultValue={general}
                ref={(el) => {
                  if (writing) el?.focus();
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  setWriting(false);
                  props.onGeneral(e.target.value.trim());
                }}
              />
            ) : (
              <button type="button" className="dl-add-note" onClick={() => setWriting(true)}>
                Agregar una nota…
              </button>
            )}
            <span className="dl-bar-end">
              <Button
                size="sm"
                variant="text"
                onClick={() => {
                  setOpen(false);
                  props.onDiscard();
                }}
              >
                Descartar
              </Button>
              <Button size="sm" variant="primary" onClick={props.onSend}>
                Mandar al agente
              </Button>
            </span>
          </>
        )}
      </div>
    </div>
  );
}

const STANDING: Record<Standing, string> = {
  attended: 'Atendida',
  moved: 'Este lugar cambió',
  open: 'Sin atender',
};

const FIELD: Record<string, string> = {
  label: 'nombre',
  kind: 'tipo',
  zone: 'zona',
  status: 'estado',
  description: 'descripción',
  files: 'archivos',
};

export type RoundItem = {
  key: string;
  mark: 'added' | 'removed' | 'changed';
  text: string;
  sub?: string;
  target: Target;
};

export function roundItems(before: DiagramFile, after: DiagramFile): RoundItem[] {
  const c = compare(before, after);
  const files = [before, after];
  const out: RoundItem[] = [];
  for (const [id, mark] of c.nodes) {
    const now = after.nodes.find((n) => n.id === id);
    const old = before.nodes.find((n) => n.id === id);
    let sub: string | undefined;
    if (mark === 'changed' && now && old)
      sub = fieldsChanged(old, now)
        .map((f) => (f === 'label' ? `antes «${old.label}»` : FIELD[f]))
        .join(', ');
    out.push({
      key: `n:${id}`,
      mark,
      text: nameOf(files, [], { node: id }),
      ...(sub ? { sub } : {}),
      target: { node: id },
    });
  }
  for (const [id, mark] of c.edges) {
    const e = after.edges.find((x) => x.id === id) ?? before.edges.find((x) => x.id === id);
    out.push({
      key: `e:${id}`,
      mark,
      text: nameOf(files, [], { edge: id }),
      ...(e?.label ? { sub: e.label } : {}),
      target: { edge: id },
    });
  }
  const order = { added: 0, changed: 1, removed: 2 };
  return out.sort((a, b) => order[a.mark] - order[b.mark]);
}

type PanelProps = {
  round: number;
  before: DiagramFile;
  after: DiagramFile;
  changes: readonly Change[];
  notes: readonly Note[];
  general: string;
  agent: string;
  dimSame: boolean;
  onDimSame: (on: boolean) => void;
  onGo: (t: Target) => void;
  onClose: () => void;
};

const SIGN = { added: '+', changed: '~', removed: '−' } as const;

export function RoundPanel(props: PanelProps) {
  const { round, before, after, changes, notes, agent } = props;
  const items = roundItems(before, after);
  const files = [before, after];
  const extra = changes.map((c) => c.proposal);
  const asked = [
    ...changes.map((c) => ({
      id: c.id,
      text: phrase(c.proposal, files, extra),
      standing: proposalStanding(c.proposal, before, after),
      reply: undefined as string | undefined,
      target: targetOfChange(c),
    })),
    ...notes.map((n) => ({
      id: n.id,
      text: n.text,
      standing: noteStanding(n, before, after),
      reply: n.reply,
      target: n.target,
    })),
  ];
  return (
    <aside className="dl-panel dl-float" aria-label={`Vuelta ${round}`}>
      <header>
        <p className="dl-card-kind">Vuelta {round}</p>
        <button type="button" className="dl-x" aria-label="Cerrar la lista" onClick={props.onClose}>
          <Icon name="close" />
        </button>
        <h2>Lo que cambió</h2>
        <label className="dl-switch">
          <input
            type="checkbox"
            checked={props.dimSame}
            onChange={(e) => props.onDimSame(e.target.checked)}
          />
          Atenuar lo que sigue igual
        </label>
      </header>
      <div className="dl-panel-body">
        {items.length ? (
          <ul className="dl-changed">
            {items.map((i) => (
              <li key={i.key} data-mark={i.mark}>
                <button type="button" onClick={() => props.onGo(i.target)}>
                  <span className="dl-sign" aria-hidden="true">
                    {SIGN[i.mark]}
                  </span>
                  <span>
                    <b>{i.text}</b>
                    {i.sub ? <i>{i.sub}</i> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dl-hint">Sin cambios desde la vuelta anterior.</p>
        )}
        {asked.length ? (
          <>
            <h3>Lo que pediste en la vuelta {round - 1}</h3>
            {props.general ? <p className="dl-general-said">«{props.general}»</p> : null}
            <ol className="dl-asked">
              {asked.map((a, i) => (
                <li key={a.id} data-standing={a.standing}>
                  <button type="button" onClick={() => props.onGo(a.target)}>
                    <span className="dl-pin" data-look={a.standing} data-kind="note">
                      {i + 1}
                    </span>
                    <span>
                      <span className="dl-asked-text">{a.text}</span>
                      <em>{STANDING[a.standing]}</em>
                      {a.reply ? (
                        <span className="dl-reply">
                          {agent}: {a.reply}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </div>
    </aside>
  );
}
