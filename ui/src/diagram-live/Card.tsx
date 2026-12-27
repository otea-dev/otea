// The card of a box or of an arrow: what it is, what it is joined to, what the person has said on
// it, and what they can ask or propose.

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { proposalSay } from '../components/review/diagram-say.ts';
import { cw } from '../components/review/words-code.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { MenuItem } from '../kit/pop/Menu.tsx';
import { Pop } from '../kit/pop/Pop.tsx';
import { useDictation } from '../voice/Dictation.tsx';
import { Glyph, markTag } from './Box.tsx';
import type { DiagramZone, EdgeStyle, Proposal } from './format.ts';
import { kindWord, ofSystem } from './kinds.ts';
import type { Dressed } from './looks.ts';
import type { Drawn, DrawnEdge, DrawnNode, Target } from './model.ts';

// A change the person proposed, and the note of the round that holds it. `fixed`: it cannot be
// taken back from here.
export type Mine = { note: number; proposal: Proposal; sent: boolean; fixed?: boolean };

// A note on the diagram, numbered as the review numbers it.
export type Said = {
  id: number;
  number: number;
  text: string;
  // Its box or arrow; none for one of an earlier round written elsewhere on the diagram, which
  // says where in `where`.
  target?: Target | undefined;
  where?: string | undefined;
  // Still to go with this review.
  pending: boolean;
  // Written on an earlier round, whether its place changed since, and whether what it asked to add
  // is there now.
  earlier?: number;
  stale?: boolean;
  there?: boolean;
  fixed?: boolean;
};

export type Asking = {
  // Where the question goes, in words.
  hint: string;
  // Names the question's box for dictation: its item, file and box or arrow.
  box: (t: Target) => string;
  words: (t: Target) => string;
  keep: (t: Target, text: string) => void;
  send: (t: Target, text: string) => Promise<boolean>;
};

export type CardActions = {
  close: () => void;
  go: (t: Target) => void;
  note?: ((t: Target) => void) | undefined;
  withdraw: (note: number) => void;
  rename: (t: Target) => void;
  relabel: (t: Target, label: string) => void;
  restyle: (edge: string, style: EdgeStyle) => void;
  remove: (t: Target) => void;
  moveZone: (node: string, zone: string | undefined) => void;
  connect: (from: string, to: string) => void;
  asked: () => void;
};

type Props = {
  target: Target;
  drawn: Drawn;
  zones: readonly DiagramZone[];
  mine: readonly Mine[];
  notes: readonly Said[];
  // Boxes and arrows can be changed: on the desk, where the round keeps notes.
  editable: boolean;
  phone: boolean;
  ask?: Asking | undefined;
  actions: CardActions;
  // How the box is drawn, and the panel that changes it (none on a phone).
  dressed?: Dressed | undefined;
  look?: ReactNode;
};

function Question({
  target,
  ask,
  focus,
  onDone,
}: {
  target: Target;
  ask: Asking;
  // Not for a question found written: opening a card moves no keyboard.
  focus: boolean;
  onDone: (sent: boolean) => void;
}) {
  const [text, setText] = useState(() => ask.words(target));
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on opening only
  useEffect(() => {
    if (focus) field.current?.focus({ preventScroll: true });
  }, []);
  // What the box holds, ahead of its drawing: dictated words come in one after another.
  const held = useRef(text);
  held.current = text;
  const write = (value: string) => {
    held.current = value;
    setText(value);
    ask.keep(target, value);
  };
  const voice = useDictation({
    field,
    box: ask.box(target),
    onText: (change) => write(change(held.current)),
  });
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    setFailed(false);
    const went = await ask.send(target, text);
    setSending(false);
    if (went) onDone(true);
    else setFailed(true);
  };
  // Pressed while it listens, it takes the words still to come along.
  const submit = voice.sends(() => void send());
  return (
    <form
      className="dl-composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      // A key pressed on one of its buttons is no key of the diagram or of the review.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
      }}
    >
      <textarea
        aria-label={t('live.ask.label')}
        placeholder={t('live.ask.placeholder')}
        rows={3}
        value={text}
        ref={field}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onDone(false);
          }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
        }}
      />
      <p className="dl-hint" role={failed ? 'alert' : undefined}>
        {failed ? t('live.ask.failed') : ask.hint}
      </p>
      <div className="dl-row">
        {/* Cancel throws the words away; Escape only closes, and they stay. */}
        <Button
          size="sm"
          variant="text"
          onClick={() => {
            voice.cancel();
            ask.keep(target, '');
            onDone(false);
          }}
        >
          {t('live.ask.cancel')}
        </Button>
        {voice.button}
        <Button
          size="sm"
          variant="primary"
          type="submit"
          disabled={(!text.trim() && !voice.listening) || voice.closing || sending}
        >
          {voice.closing ? t('voice.sending') : t('live.ask.send')}
        </Button>
      </div>
      {voice.box}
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

const STYLES = ['sync', 'async', 'secret'] as const;

// Which message of the sequence it is, the frames it is in and how it travels, as far as the file
// says it.
// How a stroke is said: in a sequence it is a message or what answers or tells, not a call that
// waits or does not.
export const styleWord = (
  style: 'sync' | 'async' | 'secret',
  of: Pick<Drawn, 'form' | 'nodes'>,
): string => {
  if (style === 'secret') return t('live.style.secret');
  if (of.form === 'sequence')
    return t(style === 'sync' ? 'live.stroke.message' : 'live.stroke.reply');
  if (ofSystem(of.nodes)) return t(`live.style.${style}`);
  return t(style === 'sync' ? 'look.line.solid' : 'look.line.dashed');
};

export function messageWords(drawn: Drawn, edge: DrawnEdge): string {
  const at = drawn.edges.findIndex((e) => e.id === edge.id);
  const place = (id: string) => drawn.edges.findIndex((e) => e.id === id);
  const inside = (drawn.frames ?? []).filter((f) => place(f.from) <= at && at <= place(f.to));
  return [
    t('live.message', { n: at + 1, of: drawn.edges.length }),
    edge.arrow === 'cross' ? t('live.message.lost') : '',
    edge.style && edge.style !== 'sync' ? styleWord(edge.style, drawn) : '',
    ...inside.map((f) =>
      t('live.message.in', {
        what: [t(`live.frame.${f.kind}`), f.label].filter(Boolean).join(' · '),
      }),
    ),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function Card({
  target,
  drawn,
  zones,
  mine,
  notes,
  editable,
  phone,
  ask,
  actions,
  dressed,
  look,
}: Props) {
  // A question written and not sent is found open in its card.
  const [asking, setAsking] = useState(() => !!ask?.words(target));
  const pressed = useRef(false);
  // The composer's focus goes back to the button that opened it, never to the page.
  const back = useRef(false);
  const askButton = useCallback((el: HTMLButtonElement | null) => {
    if (!el || !back.current) return;
    back.current = false;
    el.focus({ preventScroll: true });
  }, []);
  const node: DrawnNode | undefined =
    'node' in target ? drawn.nodes.find((n) => n.id === target.node) : undefined;
  const edge: DrawnEdge | undefined =
    'edge' in target ? drawn.edges.find((e) => e.id === target.edge) : undefined;
  const item = node ?? edge;
  if (!item) return null;

  const name = (id: string) => drawn.nodes.find((n) => n.id === id)?.label ?? id;
  const zoneName = (id: string | undefined) => zones.find((z) => z.id === id)?.label;
  // A sequence's message is said by its place; a dashed one read from Mermaid is a reply, never
  // «does not wait».
  const message = drawn.form === 'sequence' && edge ? messageWords(drawn, edge) : undefined;
  const gone = item.mark === 'removed';
  const removing = item.mine.includes('removed');
  const own = item.mine.includes('new');
  const joins = node
    ? drawn.edges.filter((e) => (e.from === node.id || e.to === node.id) && e.mark !== 'removed')
    : [];

  return (
    <section
      className="dl-card dl-float"
      aria-label={node ? t('live.card.box') : t('live.card.edge')}
    >
      <header>
        <p className="dl-card-kind" data-hue={node ? dressed?.hue : undefined}>
          {node && dressed?.icon ? <Glyph icon={dressed.icon} /> : null}
          {node
            ? // In a comparison a box is its option's answer to a row: both are named.
              [kindWord(node.kind), zoneName(node.zone), node.row].filter(Boolean).join(' · ')
            : (message ?? `${t('live.card.edge')} · ${styleWord(edge?.style ?? 'sync', drawn)}`)}
        </p>
        <button
          type="button"
          className="dl-x"
          aria-label={t('live.card.close')}
          onClick={actions.close}
        >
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
            <span className="visually-hidden">{t('live.card.towards')}</span>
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
            <b>{markTag(item.mark)}</b>{' '}
            {item.mark === 'changed' && item.fields?.length
              ? item.fields.map((f) => t(`live.field.${f as 'label'}`)).join(', ')
              : t('live.card.inRound')}
            {item.was !== undefined && item.mine.length === 0 ? (
              <del>{t('live.was', { what: item.was })}</del>
            ) : null}
          </p>
        ) : null}
        {mine.map((m) => (
          <p key={m.note} className="dl-mine">
            <span>{proposalSay(m.proposal)}</span>
            {m.sent || m.fixed ? null : (
              <button type="button" onClick={() => actions.withdraw(m.note)}>
                {t('live.card.undo')}
              </button>
            )}
          </p>
        ))}
        {node?.description ? <p className="dl-text">{node.description}</p> : null}
        {edge && own && editable ? (
          <div className="dl-new-edge">
            <label>
              <span>{t('live.card.through')}</span>
              <input
                defaultValue={edge.label ?? ''}
                key={`${edge.id}:${edge.label ?? ''}`}
                placeholder={t('live.card.throughHint')}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                onBlur={(e) => actions.relabel({ edge: edge.id }, e.currentTarget.value.trim())}
              />
            </label>
            <div className="dl-how">
              <span>{t('live.card.how')}</span>
              <Choose
                label={t('live.field.style')}
                value={styleWord(edge.style ?? 'sync', drawn)}
                options={STYLES.map((s) => ({
                  value: s,
                  word: styleWord(s, drawn),
                  on: s === (edge.style ?? 'sync'),
                }))}
                onPick={(v) => actions.restyle(edge.id, v as EdgeStyle)}
              />
            </div>
          </div>
        ) : null}
        {node?.files?.length ? (
          <>
            <h3>{t('live.card.files')}</h3>
            <ul className="dl-files">
              {node.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </>
        ) : null}
        {joins.length ? (
          <>
            <h3>{t('live.card.joins')}</h3>
            <ul className="dl-joins">
              {joins.map((e) => {
                const out = e.from === node?.id;
                return (
                  <li key={e.id}>
                    <button type="button" onClick={() => actions.go({ edge: e.id })}>
                      <span className="dl-dir">{out ? t('live.card.out') : t('live.card.in')}</span>
                      <b>{name(out ? e.to : e.from)}</b>
                      {e.label ? <i>{e.label}</i> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
        {notes.length ? (
          <>
            <h3>{t('live.card.notes')}</h3>
            <ul className="dl-said">
              {notes.map((n) => (
                <li key={n.id}>
                  <p>{n.text}</p>
                  {n.earlier === undefined ? null : (
                    <p className="dl-hint">
                      {n.there ? `${t('live.there')} · ` : n.stale ? `${cw('note.stale')} · ` : ''}
                      {cw('note.earlier', { n: n.earlier })}
                    </p>
                  )}
                  {n.pending && !n.fixed ? (
                    <button type="button" onClick={() => actions.withdraw(n.id)}>
                      {t('live.card.removeNote')}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {/* what the box says comes first, how it looks after */}
        {look ? (
          <div className="dl-card-look">
            <h3>{t('look.title')}</h3>
            {look}
          </div>
        ) : null}
      </div>

      <footer>
        {asking && ask ? (
          <Question
            target={target}
            ask={ask}
            focus={pressed.current}
            onDone={(sent) => {
              back.current = true;
              setAsking(false);
              if (sent) actions.asked();
            }}
          />
        ) : (
          <>
            <div className="dl-row">
              {ask ? (
                <Button
                  ref={askButton}
                  onClick={() => {
                    pressed.current = true;
                    setAsking(true);
                  }}
                >
                  {t('live.card.ask')}
                </Button>
              ) : null}
              {actions.note ? (
                <Button onClick={() => actions.note?.(target)}>{t('live.card.note')}</Button>
              ) : null}
            </div>
            {editable && !gone ? (
              <div className="dl-row dl-edit">
                {removing ? null : (
                  <Button size="sm" variant="text" onClick={() => actions.rename(target)}>
                    {node ? t('live.card.rename') : t('live.card.relabel')}
                  </Button>
                )}
                {node && !removing ? (
                  <Choose
                    label={t('live.card.connect')}
                    value={t('live.card.connect')}
                    options={drawn.nodes
                      .filter(
                        (n) =>
                          n.id !== node.id && n.mark !== 'removed' && !n.mine.includes('removed'),
                      )
                      .map((n) => ({ value: n.id, word: n.label }))}
                    onPick={(v) => actions.connect(node.id, v)}
                  />
                ) : null}
                {node && !removing ? (
                  <Choose
                    label={t('live.card.moveLabel')}
                    value={t('live.card.moveTo')}
                    options={[
                      ...zones
                        .filter((z) => z.id !== node.zone)
                        .map((z) => ({
                          value: z.id,
                          word: z.parent ? `${zoneName(z.parent) ?? ''} · ${z.label}` : z.label,
                        })),
                      ...(node.zone ? [{ value: '', word: t('live.card.outOfZones') }] : []),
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
                  {removing
                    ? t('live.card.keep')
                    : t(node ? 'live.card.removeBox' : 'live.card.removeEdge')}
                </Button>
              </div>
            ) : null}
            {phone ? <p className="dl-hint">{t('live.card.phone')}</p> : null}
          </>
        )}
      </footer>
    </section>
  );
}
