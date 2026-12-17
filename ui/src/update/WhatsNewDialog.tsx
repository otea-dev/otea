import { useEffect, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { workersOf } from '../listening.ts';
import { agentCounts, agentRows } from '../shell/topbar-model.ts';
import { closeWindow, useUpdate, useWindow } from './store.ts';
import { desktopUpdate, isNewReady, isOlder, shortVersion, type UpdateView } from './view.ts';

// The command that brings the terminal's Otea to the app's. The page only shows it, with a button
// that copies it: it never runs anything.
const COMMAND = 'npm i -g @otea/cli';

// «Qué hay de nuevo»: the version, its day, what is new in plain words and the fixes folded. Before
// the update it offers «Más tarde» and «Reiniciar y actualizar», and says how many agents are at work
// (their terminal still uses the version before: it is better to wait, never that nothing is lost).
// After it, the same words can be read again, and it says when the terminal's `otea` is not the
// app's (only when that is known). The words come from main as data and are drawn as text.
export function WhatsNewDialog() {
  const w = useWindow();
  const view = useUpdate();
  const open = !!w && !!view && (w.of === 'now' || isNewReady(view));
  // A window about an update that is no longer ready (it was applied): it goes.
  useEffect(() => {
    if (w?.of === 'next' && view && !isNewReady(view)) closeWindow();
  }, [w, view]);
  return (
    <Dialog
      open={open}
      label={w?.done ? t('update.titleDone') : t('update.title')}
      onClose={closeWindow}
      size="md"
      className="whatsnew"
    >
      {w && view ? <Body of={w.of} done={w.done} view={view} /> : null}
    </Dialog>
  );
}

function dayOf(date: string): string {
  const day = new Date(`${date}T12:00:00`);
  return Number.isNaN(day.getTime())
    ? date
    : day.toLocaleDateString(language(), { day: 'numeric', month: 'long' });
}

function Body({ of, done, view }: { of: 'next' | 'now'; done: boolean; view: UpdateView }) {
  const app = useApp();
  const bridge = desktopUpdate();
  const words = of === 'next' ? view.notes : view.now;
  const version = of === 'next' ? (view.next ?? view.current) : view.current;
  const working = agentCounts(agentRows(workersOf(app.agents), app.all, app.now, app.feed)).holding;
  const terminal = useTerminal(of === 'now');
  const ready = of === 'next' && view.phase === 'ready';
  const link = of === 'next' && view.phase === 'link';
  const said = words.state === 'ok' ? words.notes[language()] : undefined;
  return (
    <>
      <header className="wn-head" data-i="">
        <h4>{done ? t('update.titleDone') : t('update.title')}</h4>
        <span className="wn-meta">
          {words.state === 'ok'
            ? t('update.meta', { version: words.notes.version, date: dayOf(words.notes.date) })
            : t('update.metaBare', { version })}
        </span>
        <button
          type="button"
          className="wn-x"
          aria-label={t('update.close')}
          data-tip={t('update.close')}
          onClick={closeWindow}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="wn-list" data-i="">
        {words.state === 'loading' ? <p className="wn-note">{t('update.reading')}</p> : null}
        {words.state === 'missing' ? (
          <div className="wn-note">
            <p>{t('update.missing')}</p>
            <button
              type="button"
              className="wn-link"
              onClick={() => void bridge?.openRelease(of === 'now' ? 'current' : undefined)}
            >
              {t('update.release')}
            </button>
          </div>
        ) : null}
        {said ? (
          <>
            {said.title ? <p className="wn-lede">{said.title}</p> : null}
            {said.news.map((n) => (
              <section className="wn-item" key={n.title}>
                <h5>{n.title}</h5>
                <p>{n.text}</p>
              </section>
            ))}
            {said.fixes.length > 0 ? (
              <details className="wn-fixes">
                <summary>{t('update.fixes', { count: said.fixes.length })}</summary>
                <ul>
                  {said.fixes.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : null}
      </div>
      <footer className="wn-foot" data-i="">
        {of === 'next' && working > 0 ? (
          <p className="wn-warn">{t('update.agents', { count: working })}</p>
        ) : null}
        {of === 'now' ? <TerminalNote terminal={terminal} current={view.current} /> : null}
        <div className="wn-actions">
          {of === 'now' ? (
            <>
              {done ? (
                <Button variant="text" onClick={() => void bridge?.openRelease('current')}>
                  {t('update.all')}
                </Button>
              ) : null}
              <Button variant="primary" data-autofocus="" onClick={closeWindow}>
                {t('update.ok')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="text" onClick={closeWindow}>
                {t('update.later')}
              </Button>
              {ready ? (
                <Button variant="primary" data-autofocus="" onClick={() => void bridge?.restart()}>
                  {t('update.restart')}
                </Button>
              ) : null}
              {link ? (
                <Button
                  variant="primary"
                  data-autofocus=""
                  onClick={() => void bridge?.openRelease()}
                >
                  {t('update.download')}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </footer>
    </>
  );
}

// Which Otea the terminal runs, asked of main when the window is about the running version; undefined
// when it is not known (no `otea` found, another program, no answer): then nothing is said of it.
function useTerminal(ask: boolean): string | undefined {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    if (!ask) return;
    let live = true;
    desktopUpdate()
      ?.terminalVersion()
      .then(
        (v) =>
          live && setVersion(typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : undefined),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [ask]);
  return version;
}

function TerminalNote({ terminal, current }: { terminal: string | undefined; current: string }) {
  if (!terminal || terminal === current) return null;
  if (isOlder(terminal, current)) {
    return (
      <div className="wn-term">
        <p className="wn-warn">{t('update.terminal.old', { terminal: shortVersion(terminal) })}</p>
        <Command />
      </div>
    );
  }
  return (
    <p className="wn-warn">
      {t('update.terminal.newer', {
        terminal: shortVersion(terminal),
        current: shortVersion(current),
      })}
    </p>
  );
}

function Command() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <span className="wn-cmd">
      <code>{COMMAND}</code>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard?.writeText(COMMAND).then(
            () => setCopied(true),
            () => {},
          )
        }
      >
        {copied ? t('update.copied') : t('update.copy')}
      </button>
    </span>
  );
}
