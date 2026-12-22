import { useState } from 'react';
import { closeBrowser, closeOtherBrowsers, fetchBrowsers } from '../api.ts';
import { momentParts } from '../format.ts';
import { type Connection, useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import { serverNow } from '../server-clock.ts';
import type { BrowserSession, ClosedOthers } from '../types.ts';

const OS_NAMES: Partial<Record<BrowserSession['os'], string>> = {
  windows: 'Windows',
  mac: 'macOS',
  linux: 'Linux',
};

const NAMES: Partial<Record<BrowserSession['browser'], string>> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
};

const OWN_NAMES = {
  app: 'browsers.app',
  command: 'browsers.command',
  other: 'browsers.other',
} as const;

export function browserLabel({ browser, os }: BrowserSession): string {
  const name =
    NAMES[browser] ?? t(OWN_NAMES[browser as keyof typeof OWN_NAMES] ?? 'browsers.other');
  return [name, OS_NAMES[os]].filter(Boolean).join(' · ');
}

// The desktop app stays signed in while it is in use, so it has no close of its own.
function metaOf({ browser, current }: BrowserSession) {
  if (browser === 'app') return current ? 'browsers.metaAppCurrent' : 'browsers.metaApp';
  return current ? 'browsers.metaCurrent' : 'browsers.meta';
}

// The last use is noted once an hour at most, so it is told by its day.
const dayOf = (iso: string, now: number) => momentParts(iso, now).day ?? t('browsers.today');

export function BrowserRow({
  browser,
  now,
  disabled,
  onClose,
}: {
  browser: BrowserSession;
  now: number;
  disabled: boolean;
  onClose: () => void;
}) {
  const name = browserLabel(browser);
  return (
    <div>
      <span>
        {name}
        <small>
          {t(metaOf(browser), {
            since: dayOf(browser.createdAt, now),
            used: dayOf(browser.lastSeenAt, now),
          })}
        </small>
      </span>
      <span className="dev-acts">
        {browser.browser === 'app' ? null : (
          <Button
            variant="text"
            size="sm"
            disabled={disabled}
            aria-label={browser.current ? undefined : t('browsers.closeLabel', { name })}
            onClick={onClose}
          >
            {t(browser.current ? 'browsers.signOut' : 'browsers.close')}
          </Button>
        )}
      </span>
    </div>
  );
}

// The browsers signed in on this computer, to see and close: the signed-in desk's own.
export function BrowsersSetting({
  version,
  connection,
}: {
  version: number;
  connection: Connection;
}) {
  const [changes, setChanges] = useState(0);
  const read = useRemote(fetchBrowsers, version * 1000 + changes, connection);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [closed, setClosed] = useState<ClosedOthers>();
  if (read.status !== 'ready') {
    return (
      <p className={read.status === 'failed' ? 'action-error t-small' : 'pj-hint'}>
        {read.status === 'failed' ? read.message : t('common.loading')}
      </p>
    );
  }
  const act = async (close: () => Promise<void>, signsOut = false) => {
    setBusy(true);
    setError(undefined);
    setClosed(undefined);
    try {
      await close();
      // This browser is signed out: the page is read again, as whoever opens it now.
      if (signsOut) window.location.reload();
      else setChanges((count) => count + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      // What is signed in may no longer be what is drawn: closed meanwhile from somewhere else.
      setChanges((count) => count + 1);
    } finally {
      setBusy(false);
    }
  };
  const now = serverNow();
  return (
    <>
      <div className="devs">
        {read.value.map((browser) => (
          <BrowserRow
            key={browser.id}
            browser={browser}
            now={now}
            disabled={busy}
            onClose={() => void act(() => closeBrowser(browser.id), browser.current)}
          />
        ))}
      </div>
      {/* Offered also with no other listed: what still holds the home's key from before the
          upgrade is in no list, and this ends it. */}
      <div className="pj-add">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void act(async () => setClosed(await closeOtherBrowsers()))}
        >
          {t('browsers.closeOthers')}
        </Button>
      </div>
      {closed ? (
        <p className="pj-hint" role="status">
          {closed.closed > 0
            ? t('browsers.closedOthers', { count: closed.closed })
            : t('browsers.noneClosed')}
          {closed.earlier ? ` ${t('browsers.earlier')}` : null}
        </p>
      ) : null}
      {error ? (
        <p className="action-error t-small" role="alert">
          {error}
        </p>
      ) : null}
      <p className="pj-hint">{t('browsers.hint')}</p>
    </>
  );
}
