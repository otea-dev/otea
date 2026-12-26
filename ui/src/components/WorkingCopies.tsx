import { type ReactNode, useEffect, useMemo, useState } from 'react';
import {
  type Copy,
  type CopyGroup,
  type CopyReason,
  type CopySituation,
  lossNothing,
} from '../../../src/core/copies.ts';
import {
  fetchCopies,
  fetchCopy,
  fetchCopyCount,
  fetchCopySize,
  postDeleteCopy,
  Refused,
} from '../api.ts';
import { useAppPick } from '../app/context.tsx';
import { type Connection, useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { sizeLabel } from '../projects.ts';
import { dayOf } from './evidence/Freed.tsx';

// The working copies of the agents still on the disk (src/app/copies.ts): one quiet line in Disk
// space, and, only when asked, the dialog that says what each is and lets the person delete the ones
// of closed tasks and of no task. Delete asks first, saying what is lost.

export function WorkingCopies({
  version,
  connection,
}: {
  version: number;
  connection: Connection;
}) {
  const [changes, setChanges] = useState(0);
  const read = useRemote(fetchCopyCount, version * 1000 + changes, connection);
  const [open, setOpen] = useState(false);
  const count = read.status === 'ready' ? read.value : 0;
  // The dialog stays up when the last one is deleted: it says there is none left.
  if (count === 0 && !open) return null;
  return (
    <>
      {count > 0 ? (
        <p className="pj-hint wc-line">
          <span>{t('copies.line', { count })}</span>
          <Button size="sm" onClick={() => setOpen(true)}>
            {t('copies.see')}
          </Button>
        </p>
      ) : null}
      <Dialog
        open={open}
        label={t('copies.title')}
        onClose={() => setOpen(false)}
        size="md"
        className="wc-dlg"
      >
        <Copies
          connection={connection}
          onClose={() => setOpen(false)}
          onDeleted={() => setChanges((n) => n + 1)}
        />
      </Dialog>
    </>
  );
}

// The sizes, asked for once the list is up, two at a time. One not known yet is not shown.
function useSizes(copies: readonly Copy[]): ReadonlyMap<string, number> {
  const [sizes, setSizes] = useState<ReadonlyMap<string, number>>(new Map());
  const keys = copies.map((copy) => copy.key).join('\n');
  useEffect(() => {
    const leave = new AbortController();
    const waiting = keys === '' ? [] : keys.split('\n');
    const next = async () => {
      for (let key = waiting.shift(); key !== undefined; key = waiting.shift()) {
        try {
          const bytes = await fetchCopySize(key, leave.signal);
          const known = key;
          setSizes((was) => new Map(was).set(known, bytes));
        } catch {
          if (leave.signal.aborted) return;
        }
      }
    };
    void next();
    void next();
    return () => leave.abort();
  }, [keys]);
  return sizes;
}

const GROUPS: readonly (CopyGroup | 'unknown')[] = ['open', 'closed', 'none', 'unknown'];

// With no list from git a copy no name or mark places is not said to have no task.
const groupOf = (copy: Copy) => (copy.group === 'none' && copy.cannotTell ? 'unknown' : copy.group);

function Copies({
  connection,
  onClose,
  onDeleted,
}: {
  connection: Connection;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [reads, setReads] = useState(0);
  const read = useRemote(fetchCopies, reads, connection);
  const [asked, setAsked] = useState<Copy>();
  const copies = read.status === 'ready' ? read.value : [];
  const sizes = useSizes(copies);
  const reread = () => setReads((n) => n + 1);
  return (
    <>
      {asked !== undefined ? (
        <Confirm
          key={asked.key}
          listed={asked}
          size={sizes.get(asked.key)}
          connection={connection}
          onBack={() => {
            setAsked(undefined);
            reread();
          }}
          onDeleted={() => {
            setAsked(undefined);
            reread();
            onDeleted();
          }}
        />
      ) : null}
      {/* Kept while the question is up, so the list is where it was on the way back. */}
      <div hidden={asked !== undefined}>
        <h4>{t('copies.title')}</h4>
        <p className="lede">{t('copies.what')}</p>
        {read.status !== 'ready' ? (
          <p className={read.status === 'failed' ? 'action-error t-small' : 'wc-note'}>
            {read.status === 'failed' ? read.message : t('common.loading')}
          </p>
        ) : copies.length === 0 ? (
          <p className="wc-note">{t('copies.none')}</p>
        ) : null}
        {GROUPS.map((group) => {
          const own = copies.filter((copy) => groupOf(copy) === group);
          if (own.length === 0) return null;
          const allGo = own.every((copy) => copy.group === 'open' && copy.goes);
          return (
            <section key={group} className="wc-group">
              <h5>{t(`copies.group.${group}`)}</h5>
              <p className="wc-note">
                {group === 'open' && !allGo
                  ? t('copies.group.open.stay')
                  : t(`copies.group.${group}.note`)}
              </p>
              <ul>
                {own.map((copy) => (
                  <Row
                    key={copy.key}
                    copy={copy}
                    size={sizes.get(copy.key)}
                    sayGoes={!allGo}
                    onAsk={() => setAsked(copy)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
        <div className="dbtns">
          <Button variant="quiet" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>
    </>
  );
}

function situationText(situation: CopySituation): string {
  switch (situation.is) {
    case 'stuck':
      return t('copies.stuck');
    case 'yours':
      return t(`copies.yours.${situation.kind}`);
    case 'waiting':
      return t('copies.waiting', { who: situation.who });
    case 'held':
      return t('copies.held', {
        agent: situation.holder,
        status: t(`agent.status.${situation.status}`),
      });
    case 'queued':
      return t('copies.queued');
  }
}

const reasonText = (reason: CopyReason, files: number): string =>
  reason === 'files'
    ? t('copies.why.files', { count: files })
    : t(`copies.why.${reason}` as 'copies.why.left');

function Row({
  copy,
  size,
  sayGoes,
  onAsk,
}: {
  copy: Copy;
  size: number | undefined;
  // Only some open items' copies go by themselves: those rows say it.
  sayGoes: boolean;
  onAsk: () => void;
}) {
  const openItem = useAppPick((app) => app.openItem);
  const title =
    copy.group === 'none' ? (
      <b className="wc-name">{copy.name}</b>
    ) : (
      <button type="button" className="wc-item" onClick={() => openItem(copy.item.id)}>
        <b>{copy.item.id}</b> {copy.item.title}
      </button>
    );
  const facts: ReactNode[] = [];
  if (copy.repo !== undefined) facts.push(copy.repo);
  if (copy.group === 'open') {
    facts.push(situationText(copy.situation));
    if (sayGoes && copy.goes) facts.push(t('copies.goes'));
  } else if (copy.cannotTell) {
    // With no task the group's heading says it.
    if (copy.group === 'closed') facts.push(t('copies.why.cannotTell'));
  } else if (copy.group === 'closed') facts.push(reasonText(copy.reason, copy.loss.files));
  else {
    if (copy.removing) facts.push(t('copies.why.removing'));
    if (copy.branch !== null) facts.push(<code key="branch">{copy.branch}</code>);
    if (copy.committedAt !== null)
      facts.push(t('copies.lastCommit', { date: dayOf(copy.committedAt) }));
  }
  return (
    <li>
      <span className="wc-what">
        {title}
        <span className="wc-facts">
          {facts.map((fact, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the facts of one row keep their order
            <span key={at}>{fact}</span>
          ))}
        </span>
      </span>
      <span className="wc-size">{size === undefined ? '' : sizeLabel(size)}</span>
      {copy.group === 'open' || copy.cannotTell ? null : (
        <Button size="sm" aria-label={t('copies.delete.of', { name: copy.name })} onClick={onAsk}>
          {t('copies.delete')}
        </Button>
      )}
    </li>
  );
}

// What deleting it loses, one line each.
export function lossLines(copy: Pick<Copy, 'loss'>): string[] {
  const { loss } = copy;
  const lines: string[] = [];
  if (loss.files > 0) {
    const rest = loss.files - loss.names.length;
    const names = loss.names.join(', ');
    lines.push(
      t('copies.lose.files', {
        count: loss.files,
        names: rest > 0 ? t('copies.lose.more', { names, count: rest }) : names,
      }),
    );
  }
  if (loss.commits > 0) lines.push(t('copies.lose.commits', { count: loss.commits }));
  if (loss.hidden > 0) lines.push(t('copies.lose.hidden', { count: loss.hidden }));
  if (loss.half !== null) lines.push(t(`copies.lose.half.${loss.half}`));
  if (loss.inside) lines.push(t('copies.lose.inside'));
  if (loss.unknown) lines.push(t('copies.lose.unknown'));
  if (loss.unseen) lines.push(t('copies.lose.unseen'));
  if (lossNothing(loss)) lines.push(loss.empty ? t('copies.lose.empty') : t('copies.lose.nothing'));
  if (loss.locked) lines.push(t('copies.lose.locked'));
  return lines;
}

const REFUSALS = [
  'copy_open',
  'copy_cannot_tell',
  'copy_changed',
  'copy_in_use',
  'copy_holds_copies',
  'copy_left',
  'copy_unfinished',
];

// The question before a delete. The copy is read again, whole, and what it says now is what is asked
// and what the delete takes.
function Confirm({
  listed,
  size,
  connection,
  onBack,
  onDeleted,
}: {
  listed: Copy;
  size: number | undefined;
  connection: Connection;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const load = useMemo(() => (signal: AbortSignal) => fetchCopy(listed.key, signal), [listed.key]);
  const read = useRemote(load, 0, connection);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const copy = read.status === 'ready' ? read.value : undefined;
  const refused =
    copy === undefined
      ? undefined
      : copy.group === 'open'
        ? 'copy_open'
        : copy.cannotTell
          ? 'copy_cannot_tell'
          : undefined;
  const remove = (stamp: string) => {
    setBusy(true);
    setError(undefined);
    postDeleteCopy(listed.key, stamp).then(onDeleted, (failure: unknown) => {
      setBusy(false);
      const code = failure instanceof Refused ? failure.code : undefined;
      setError(
        code !== undefined && REFUSALS.includes(code)
          ? t(`copies.refused.${code}` as 'copies.refused.copy_open')
          : failure instanceof Error
            ? failure.message
            : String(failure),
      );
    });
  };
  return (
    <div className="wc-confirm">
      <h4>{t('copies.confirm.title', { name: listed.name })}</h4>
      {size === undefined ? null : (
        <p className="wc-note">{t('copies.confirm.size', { size: sizeLabel(size) })}</p>
      )}
      {copy === undefined ? (
        <p className={read.status === 'failed' ? 'action-error t-small' : 'wc-note'}>
          {read.status === 'failed' ? read.message : t('common.loading')}
        </p>
      ) : refused !== undefined ? (
        <p className="action-error t-small">{t(`copies.refused.${refused}`)}</p>
      ) : (
        <>
          <ul className="wc-loses">
            {lossLines(copy).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="wc-note">
            {copy.useUnseen ? `${t('copies.confirm.useUnseen')} ` : null}
            {copy.loss.empty ? null : `${t('copies.confirm.ignored')} `}
            {copy.branch === null
              ? t('copies.confirm.branches')
              : t('copies.confirm.branch', { branch: copy.branch })}{' '}
            <b>{t('copies.confirm.forever')}</b>
          </p>
        </>
      )}
      {error ? (
        <p className="action-error t-small" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dbtns">
        <Button variant="quiet" onClick={onBack}>
          {t('copies.confirm.back')}
        </Button>
        {copy === undefined || refused !== undefined ? null : (
          <Button variant="danger" disabled={busy} onClick={() => remove(copy.stamp)}>
            {t('copies.confirm.yes')}
          </Button>
        )}
      </div>
    </div>
  );
}
