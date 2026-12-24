import { useCallback, useMemo, useState } from 'react';
import {
  bandejaFileUrl,
  fetchBandeja,
  postBandejaAnswer,
  postBandejaReopen,
  postBandejaUnanswer,
} from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { PENDING_READ_MS } from '../../app/data.ts';
import { type BandejaEntry, isDone, ordered, stateKey } from '../../bandeja.ts';
import { StoredPicture } from '../../components/evidence/StoredPicture.tsx';
import { MarkNotes } from '../../components/mark/MarkNotes.tsx';
import { PartSign } from '../../components/mark/PartSign.tsx';
import { partOf } from '../../components/mark/part.ts';
import { useRemote, useThrottled } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import { isImage } from '../../intake-files.ts';
import { Icon, toast } from '../../kit/index.ts';
import { ClampValue } from '../detail/ClampValue.tsx';
import { noteTime } from '../detail/notes.ts';
import { AskBody } from './Branch.tsx';

// The Bandeja, beside «Lo que salió»: what you captured as a rough note and where each note stands:
// waiting for the assistant, being refined by an agent, asking you something (with its options to
// tap, there), or filed as the item it became (a link to it). You look for what came out of what
// you said here, so it lives here and not in a list of its own; a question to you shows first.

// The shape of a file's thumbnail, its height over its width (bandeja.css).
const THUMB = 48 / 64;

// How many filed entries show before the rest are asked for.
const FILED_SHOWN = 3;

export function useBandeja(): { entries: BandejaEntry[] | undefined; reload: () => void } {
  const app = useApp();
  const [bump, setBump] = useState(0);
  const load = useCallback((signal: AbortSignal) => fetchBandeja(signal), []);
  // A burst of changes reads the list once a window; a filing of this page's reads it at once.
  const version = useThrottled(app.version, PENDING_READ_MS);
  const remote = useRemote(load, version + bump, app.connection);
  return {
    entries: remote.status === 'ready' ? remote.value.entries : undefined,
    reload: () => setBump((n) => n + 1),
  };
}

export function Files({ entry }: { entry: BandejaEntry }) {
  if (entry.attachments.length === 0) return null;
  return (
    <ul className="bn-files" aria-label={t('bandeja.files', { count: entry.attachments.length })}>
      {entry.attachments.map((file) => {
        // Of a very long marked picture, the part with its marks.
        const part = file.marks && isImage(file.name) ? partOf(file.marks, THUMB) : null;
        return (
          <li key={file.id}>
            <a
              href={bandejaFileUrl(file.id)}
              target="_blank"
              rel="noreferrer"
              data-part={part ? '' : undefined}
            >
              {isImage(file.name) ? (
                <StoredPicture
                  src={bandejaFileUrl(file.id)}
                  alt={part ? `${file.name}. ${t('markup.partOf')}` : file.name}
                  loading="lazy"
                  style={part ? { objectPosition: `50% ${part.position}%` } : undefined}
                />
              ) : (
                <span className="bn-fname">{file.name}</span>
              )}
              {part ? <PartSign part={part} /> : null}
            </a>
            {file.marks ? <MarkNotes marks={file.marks} name={file.name} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

// A refiner's question on a note, with its options to tap, your own words, or the decision left to
// the refiner: in the Bandeja's row, and at the foot of the conversation, where it is seen.
export function BandejaAsk({ entry, onAnswered }: { entry: BandejaEntry; onAnswered: () => void }) {
  const asking = entry.asking;
  if (!asking) return null;
  return (
    <AskBody
      key={asking.question}
      by={asking.by}
      about={entry.ref}
      text={asking.text}
      options={asking.options ?? []}
      recommended={asking.recommended}
      optionText={asking.optionText ?? []}
      joined
      // The card says what you answered, with its Deshacer.
      retract={async () => {
        await postBandejaUnanswer(entry.id);
        onAnswered();
      }}
      send={async (given) => {
        await postBandejaAnswer(entry.id, { ...given, question: asking.question });
        onAnswered();
      }}
    />
  );
}

function Row({
  entry,
  now,
  onAnswered,
  lit,
  answerBelow,
}: {
  entry: BandejaEntry;
  now: number;
  onAnswered: () => void;
  lit: boolean;
  answerBelow: boolean;
}) {
  const app = useApp();
  // A second tap while the first is on its way is the same tap.
  const [reopening, setReopening] = useState(false);
  const asking = entry.asking;
  const known = entry.item !== null && app.all.some(({ id }) => id === entry.item);
  // A note filed as an item that its refiner then set aside for later says so: «filed as CHA-4»
  // alone read as an item on its way (D-e4c130).
  const aside =
    entry.state === 'filed' &&
    known &&
    app.all.some(({ id, setAside }) => id === entry.item && setAside);
  const state = t(aside ? 'bandeja.st.filedAside' : stateKey(entry), {
    agent: entry.claimedBy ?? '',
    item: entry.item ?? '',
    reason: entry.closeReason ?? '',
  });
  return (
    <li
      className="bn-row"
      id={`bn-${entry.ref}`}
      data-state={entry.state}
      data-lit={lit || undefined}
    >
      <div className="bn-meta">
        <span className="bn-ref">{entry.ref}</span>
        <time dateTime={entry.at}>{noteTime(entry.at, now)}</time>
        {entry.state === 'filed' && entry.item !== null && known ? (
          <button
            type="button"
            className="bn-st bn-link"
            data-state="filed"
            onClick={() => app.openItem(entry.item ?? '')}
          >
            {state}
          </button>
        ) : (
          <span className="bn-st" data-state={entry.state}>
            {state}
          </span>
        )}
      </div>
      {/* The whole note, held to a few lines with «ver todo»: only its first line showed, and the rest
          was in `otea notes B-1` alone (D-eb2c74). */}
      <div className="bn-title">
        <ClampValue>{entry.text.trim() || t('bandeja.onlyFiles')}</ClampValue>
      </div>
      <Files entry={entry} />
      {entry.state === 'closed' ? (
        <button
          type="button"
          className="bn-reopen"
          disabled={!app.session.canWrite || reopening}
          onClick={() => {
            if (reopening) return;
            setReopening(true);
            postBandejaReopen(entry.id)
              .then(onAnswered)
              .catch((error: unknown) =>
                toast({
                  msg: error instanceof Error ? error.message : String(error),
                  fail: 'reopen',
                }),
              )
              .finally(() => setReopening(false));
          }}
        >
          {t('bandeja.reopen')}
        </button>
      ) : null}
      {asking ? (
        answerBelow ? (
          <p className="bn-below">{t('bandeja.below')}</p>
        ) : (
          <BandejaAsk entry={entry} onAnswered={onAnswered} />
        )
      ) : null}
    </li>
  );
}

export type BandejaProps = {
  // Undefined while they are being read.
  entries: BandejaEntry[] | undefined;
  reload: () => void;
  // The note a link opened at (B-3): it lights for a moment.
  lit?: string | undefined;
  // The conversation shows its foot, where a question is answered: the list only says where the
  // question stands, so a question never has two forms.
  answerBelow?: boolean | undefined;
};

export function Bandeja({ entries, reload, lit, answerBelow = false }: BandejaProps) {
  const app = useApp();
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => ordered(entries ?? []), [entries]);
  const open = sorted.filter((entry) => !isDone(entry));
  const filed = sorted.filter(isDone);
  const shown = all ? filed : filed.slice(0, FILED_SHOWN);
  if (entries === undefined) return null;
  // Nothing jotted yet: it says what it is for, in a sentence, so the person who looked for a place
  // to leave an idea (s-real D-a0b4a2: a tablet, a 63-year-old at 150%) finds it and knows it is it.
  if (sorted.length === 0)
    return (
      <section className="bn-box" aria-label={t('bandeja.title')}>
        <h3 className="bn-h">
          {t('bandeja.title')}
          <small>0</small>
        </h3>
        <p className="bn-dek">{t('bandeja.empty')}</p>
        {/* The text names «Anotar idea»: the chip row that holds it hides on a short window, so the
            control it names is here too, where the sentence is (D-a282b4, D-8d9086). */}
        <button
          type="button"
          className="hb-jot bn-jot"
          disabled={!app.session.canWrite}
          onClick={() => app.newItem()}
        >
          <Icon name="note" />
          {t('nav.jot')}
        </button>
      </section>
    );
  return (
    <section className="bn-box" aria-label={t('bandeja.title')}>
      <h3 className="bn-h">
        {t('bandeja.title')}
        <small>{t('bandeja.open', { count: open.length })}</small>
      </h3>
      <p className="bn-dek">{t('bandeja.dek')}</p>
      {/* The composer's «Anotar idea» chip goes on a short window; the column that lists the notes
          keeps its way to the next one, drawn only then (rc16 D-abde90). */}
      <button
        type="button"
        className="hb-jot bn-jot bn-jot-next"
        disabled={!app.session.canWrite}
        onClick={() => app.newItem()}
      >
        <Icon name="note" />
        {t('nav.jot')}
      </button>
      <ul className="bn-list">
        {[...open, ...shown].map((entry) => (
          <Row
            key={entry.id}
            entry={entry}
            now={app.now}
            onAnswered={reload}
            lit={lit === entry.ref}
            answerBelow={answerBelow}
          />
        ))}
      </ul>
      {filed.length > FILED_SHOWN ? (
        <button type="button" className="bn-more" onClick={() => setAll((on) => !on)}>
          {all ? t('bandeja.fewer') : t('bandeja.more', { count: filed.length - FILED_SHOWN })}
        </button>
      ) : null}
    </section>
  );
}
