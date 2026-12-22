import { useEffect, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { workersOf } from '../listening.ts';
import { agentCounts, agentRows } from '../shell/topbar-model.ts';
import { closeWindow, setView, useUpdate, useWindow } from './store.ts';
import {
  COMMANDS,
  desktopUpdate,
  isNewReady,
  isOlder,
  setTerminalSwitch,
  shortVersion,
  type TerminalView,
  type UpdateView,
} from './view.ts';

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
  const terminal = useTerminal(of === 'now' && !view.npm, view.terminal.state);
  // The words of a new version are read when this window opens (the npm desk fetches them only now).
  useEffect(() => {
    if (of === 'next') void bridge?.wantWords?.().then(setView, () => {});
  }, [of, bridge]);
  const ready = of === 'next' && view.phase === 'ready';
  const npm = of === 'next' && view.npm === true;
  const link = of === 'next' && view.phase === 'link' && !npm;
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
        {npm ? (
          <div className="wn-term">
            <p className="wn-warn">{t('update.npm.advice')}</p>
            <Command command={COMMANDS[view.via ?? 'npm']} autoFocus />
          </div>
        ) : null}
        {of === 'now' && !view.npm ? (
          <TerminalNote terminal={terminal} current={view.current} sync={view.terminal} />
        ) : null}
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
                <Button
                  variant="primary"
                  data-autofocus=""
                  disabled={view.restarting === 'waiting'}
                  onClick={() => void bridge?.restart()}
                >
                  {t(view.restarting === 'waiting' ? 'update.finishing' : 'update.restart')}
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
function useTerminal(ask: boolean, state: string): string | undefined {
  const [version, setVersion] = useState<string>();
  // The window about the running version was opened: main may look at the terminal's otea again.
  useEffect(() => {
    if (ask)
      void desktopUpdate()
        ?.terminalSync()
        .catch(() => {});
  }, [ask]);
  // Asked again whenever main's state changes: what is said is what the terminal answers now.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `state` is the trigger, not a value read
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
  }, [ask, state]);
  return version;
}

function TerminalNote({
  terminal,
  current,
  sync,
}: {
  terminal: string | undefined;
  current: string;
  sync: TerminalView;
}) {
  return (
    <>
      <TerminalSaid terminal={terminal} current={current} sync={sync} />
      {sync.npm || !sync.enabled ? <TerminalSwitch on={sync.enabled} /> : null}
    </>
  );
}

// What is said of the terminal: only what main verified, and what the terminal answers now.
function TerminalSaid({
  terminal,
  current,
  sync,
}: {
  terminal: string | undefined;
  current: string;
  sync: TerminalView;
}) {
  const version = sync.version ? shortVersion(sync.version) : '';
  if (sync.state === 'updating')
    return <p className="wn-warn">{t('update.terminal.updating', { version })}</p>;
  // «Updated too» only while the terminal answers the version main verified.
  if (sync.state === 'done' && terminal !== undefined && terminal === sync.version)
    return <p className="wn-warn">{t('update.terminal.done', { version })}</p>;
  if (
    (sync.state === 'unpublished' || sync.state === 'busy') &&
    terminal &&
    isOlder(terminal, current)
  ) {
    const args = { version, terminal: shortVersion(terminal) };
    const key =
      sync.state === 'busy'
        ? sync.reason === 'elsewhere'
          ? 'update.terminal.elsewhere'
          : sync.reason === 'server'
            ? 'update.terminal.server'
            : 'update.terminal.busy'
        : 'update.terminal.unpublished';
    return (
      <p className="wn-warn">
        {sync.next === undefined
          ? t(`${key}Later`, args)
          : t(key, {
              ...args,
              time: new Date(sync.next).toLocaleTimeString(language(), {
                hour: 'numeric',
                minute: '2-digit',
              }),
            })}
      </p>
    );
  }
  if (
    sync.state === 'failed' &&
    sync.reason &&
    (terminal === undefined ||
      isOlder(terminal, current) ||
      sync.reason === 'broken' ||
      sync.reason === 'unverified')
  ) {
    return (
      <div className="wn-term">
        <p className="wn-warn">
          {t(
            `update.terminal.why.${sync.reason as Exclude<typeof sync.reason, 'elsewhere' | 'server'>}`,
          )}
          {sync.reason === 'broken'
            ? ` ${t(sync.rolledBack ? 'update.terminal.back' : 'update.terminal.notBack')}`
            : ''}
        </p>
        <p className="wn-warn">{t('update.terminal.paste')}</p>
        <Command />
      </div>
    );
  }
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

// The one line to turn it off (or on again): the terminal's otea follows the app's version.
function TerminalSwitch({ on }: { on: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="ntog wn-auto"
      onClick={() => void setTerminalSwitch(!on)}
    >
      <span className="nsw" aria-hidden="true" />
      <span className="ntx">{t('update.terminal.auto')}</span>
    </button>
  );
}

function Command({
  command = COMMAND,
  autoFocus = false,
}: {
  command?: string;
  autoFocus?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <span className="wn-cmd">
      <code>{command}</code>
      <button
        type="button"
        {...(autoFocus ? { 'data-autofocus': '' } : {})}
        onClick={() =>
          navigator.clipboard?.writeText(command).then(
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
