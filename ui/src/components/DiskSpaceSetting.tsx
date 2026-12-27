import { useState } from 'react';
import {
  type DiskView,
  FREE_AFTER_DAYS,
  type FreeAfterDays,
  TRASH_DAYS,
} from '../../../src/core/disk.ts';
import { fetchDiskSpace, postFreeAfter, postRestore } from '../api.ts';
import { type Connection, useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { Seg } from '../kit/Seg.tsx';
import { sizeLabel } from '../projects.ts';
import { dayOf } from './evidence/Freed.tsx';
import { WorkingCopies } from './WorkingCopies.tsx';

// Configuración's disk space (src/app/disk.ts): what the project takes, the time after which closed
// items free their heavy files, and what waits in the trash to be brought back. «Never» until the
// person chooses; choosing a time first says what goes now, what stays, and for how long it can be
// brought back.

type Value = 'never' | `${FreeAfterDays}`;

export function DiskSpaceSetting({
  version,
  connection,
}: {
  version: number;
  connection: Connection;
}) {
  const [changes, setChanges] = useState(0);
  const read = useRemote(fetchDiskSpace, version * 1000 + changes, connection);
  // The time asked for, while its confirmation is up.
  const [asked, setAsked] = useState<FreeAfterDays>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Files of the last restore that another program holds.
  const [held, setHeld] = useState(0);
  if (read.status !== 'ready') {
    return (
      <p className={read.status === 'failed' ? 'action-error t-small' : 'pj-hint'}>
        {read.status === 'failed' ? read.message : t('common.loading')}
      </p>
    );
  }
  const view = read.value;
  const takes = (
    <p className="pj-hint">
      {t('space.takes', { size: sizeLabel(view.bytes), total: sizeLabel(view.total) })}
    </p>
  );
  if (!view.available) {
    return (
      <>
        {takes}
        <p className="pj-hint">{t('space.local')}</p>
        <WorkingCopies version={version} connection={connection} />
      </>
    );
  }
  // One write at a time; the section is read again once it is done.
  const write = (done: Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    done.then(
      () => {
        setBusy(false);
        setAsked(undefined);
        setChanges((n) => n + 1);
      },
      (failure: unknown) => {
        setBusy(false);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };
  const choose = (after: 'never' | FreeAfterDays) => write(postFreeAfter(after));
  const restore = (item: string) =>
    write(
      postRestore({ item }).then(({ restored }) => {
        setHeld(restored.held);
      }),
    );
  return (
    <div className="pj-space">
      {takes}
      <h3 className="pj-subhead">{t('space.label')}</h3>
      <Seg<Value>
        label={t('space.label')}
        value={`${view.after}` as Value}
        options={[
          { value: 'never', label: t('space.never') },
          ...FREE_AFTER_DAYS.map((days) => ({
            value: `${days}` as Value,
            label: t('space.days', { days }),
          })),
        ]}
        onChange={(value) => {
          if (busy || value === `${view.after}`) return;
          setError(undefined);
          if (value === 'never') choose('never');
          else setAsked(Number(value) as FreeAfterDays);
        }}
      />
      <p className="pj-hint">
        {view.after === 'never'
          ? t('space.after.never')
          : t('space.after.days', { days: view.after, trash: TRASH_DAYS })}
      </p>
      <p className="pj-hint">{t('space.stays')}</p>
      {view.trash.files > 0 ? (
        <div className="pj-space-trash">
          <p className="pj-hint">
            {t('space.trash', {
              size: sizeLabel(view.trash.bytes),
              files: t('common.files', { count: view.trash.files }),
            })}
          </p>
          <ul>
            {view.trash.items.map((item) => (
              <li key={item.id}>
                <span className="t-small">
                  <b>{item.id}</b> {item.title}
                </span>
                <span className="t-cap">
                  {t('space.trash.item', {
                    files: t('common.files', { count: item.files }),
                    size: sizeLabel(item.bytes),
                    when:
                      item.daysLeft === 0
                        ? t('space.trash.due')
                        : t('space.trash.after', { count: item.daysLeft }),
                  })}
                </span>
                <Button
                  size="sm"
                  disabled={busy}
                  aria-label={t('space.restore.of', { item: item.id })}
                  onClick={() => restore(item.id)}
                >
                  {t('space.restore')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {held > 0 ? (
        <p className="pj-hint" role="status">
          {t('space.held', { count: held })}
        </p>
      ) : null}
      {view.freed.bytes > 0 && view.freed.at !== null ? (
        <p className="pj-hint">
          {t('space.freed', { size: sizeLabel(view.freed.bytes), date: dayOf(view.freed.at) })}
        </p>
      ) : null}
      {view.finishing > 0 ? (
        <p className="pj-hint">{t('space.finishing', { count: view.finishing })}</p>
      ) : null}
      {error && asked === undefined ? <p className="action-error t-small">{error}</p> : null}
      <WorkingCopies version={version} connection={connection} />
      <Confirm
        view={view}
        days={asked}
        busy={busy}
        error={error}
        onClose={() => setAsked(undefined)}
        onConfirm={choose}
      />
    </div>
  );
}

function Confirm({
  view,
  days,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  view: DiskView;
  days: FreeAfterDays | undefined;
  busy: boolean;
  error: string | undefined;
  onClose: () => void;
  onConfirm: (days: FreeAfterDays) => void;
}) {
  // The last one asked stays drawn while the dialog leaves.
  const [shown, setShown] = useState<FreeAfterDays>(FREE_AFTER_DAYS[0]);
  if (days !== undefined && days !== shown) setShown(days);
  const plan = view.plans[shown];
  const title = t('space.confirm.title', { days: shown });
  return (
    <Dialog open={days !== undefined} label={title} onClose={onClose} className="sh-dlg">
      <h4 data-i="">{title}</h4>
      <p className="lede" data-i="">
        {plan.files === 0
          ? t('space.confirm.nothing')
          : t('space.confirm.now', {
              size: sizeLabel(plan.bytes),
              files: t('common.files', { count: plan.files }),
              items: t('space.closedItems', { count: plan.items }),
            })}{' '}
        {plan.previews > 0
          ? `${t('space.confirm.previews', { size: sizeLabel(plan.previews) })} `
          : ''}
        {t('space.confirm.later')}
      </p>
      <p className="pj-hint" data-i="">
        {t('space.stays')}
      </p>
      <p className="pj-hint" data-i="">
        <b>{t('space.confirm.trash', { days: TRASH_DAYS })}</b>
      </p>
      {error ? (
        <p className="action-error t-small" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dbtns" data-i="">
        <Button variant="quiet" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => onConfirm(shown)}>
          {plan.files === 0
            ? t('space.confirm.on')
            : t('space.confirm.free', { size: sizeLabel(plan.bytes) })}
        </Button>
      </div>
    </Dialog>
  );
}
