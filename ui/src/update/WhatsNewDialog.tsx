import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { workersOf } from '../listening.ts';
import { agentCounts, agentRows } from '../shell/topbar-model.ts';
import { CutList, sawCut, unseenCut, useCut, useStopped } from './Cut.tsx';
import { RestartNewer } from './RestartNewer.tsx';
import {
  closeWindow,
  dismissWindow,
  lookForUpdates,
  setView,
  useUpdate,
  useWindow,
} from './store.ts';
import {
  COMMANDS,
  desktopUpdate,
  type Earlier,
  isOlder,
  readUpdateView,
  setTerminalSwitch,
  shortVersion,
  type TerminalView,
  type UpdateView,
  type Words,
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
  // It stays while there is a newer version, also while one still newer takes its place or did not
  // download: it says so.
  const open = !!w && !!view && (w.of === 'now' || view.next !== undefined);
  // A window about an update that is gone (it was applied): it goes.
  useEffect(() => {
    if (w?.of === 'next' && view && view.next === undefined) closeWindow();
  }, [w, view]);
  return (
    <Dialog
      open={open}
      label={w?.done ? t('update.titleDone') : t('update.title')}
      onClose={dismissWindow}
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
  const ready = of === 'next' && view.phase === 'ready';
  const npm = of === 'next' && view.npm === true;
  const link = of === 'next' && view.phase === 'link' && !npm;
  const coming = of === 'next' && (view.phase === 'available' || view.phase === 'downloading');
  const failed = of === 'next' && view.phase === 'failed';
  const newer = of === 'next' && view.restarting === 'newer';
  // In the browser the command installs the latest there is: the server looks again when this window
  // opens and when the command is copied, and until it has answered no version is promised.
  const [asked, setAsked] = useState<'yes' | 'no answer'>();
  const askAgain = useCallback(() => {
    void bridge?.wantWords?.().then(
      (raw) => {
        setView(raw);
        setAsked(readUpdateView(raw) ? 'yes' : 'no answer');
      },
      () => setAsked('no answer'),
    );
  }, [bridge]);
  // The words of a new version are read when this window opens (the npm desk fetches them only now).
  // biome-ignore lint/correctness/useExhaustiveDependencies: another version has other words
  useEffect(() => {
    if (of === 'next') askAgain();
  }, [of, askAgain, view.next]);
  const checking = npm && !!bridge?.wantWords && asked === undefined;
  const unsure = npm && !checking && (view.lookFailed === true || asked === 'no answer');
  const named = !checking && !unsure;
  const said = named && words.state === 'ok' ? words.notes[language()] : undefined;
  const earlier = of === 'next' ? view.notesEarlier : view.nowEarlier;
  const { cut, read: readCut } = useCut(ready && !npm, view.restarting);
  const stopped = useStopped(of === 'now' && done);
  // Restarts only over what has been on the screen: the list is read again at the press, and one
  // that holds an agent the person has not seen is shown first. Reading takes seconds: a window
  // closed or a page out of sight meanwhile restarts nothing.
  const [looking, setLooking] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const restart = async () => {
    if (cut) sawCut(cut);
    setLooking(true);
    const now = await readCut();
    setLooking(false);
    if (!here.current || document.visibilityState === 'hidden' || unseenCut(now)) return;
    await bridge?.restart();
  };
  return (
    <>
      <header className="wn-head" data-i="">
        <h4>{done ? t('update.titleDone') : t('update.title')}</h4>
        {named ? (
          <span className="wn-meta">
            {words.state === 'ok'
              ? t('update.meta', { version: words.notes.version, date: dayOf(words.notes.date) })
              : t('update.metaBare', { version })}
          </span>
        ) : null}
        <button
          type="button"
          className="wn-x"
          aria-label={t('update.close')}
          data-tip={t('update.close')}
          onClick={dismissWindow}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="wn-list" data-i="">
        {checking ? <p className="wn-note">{t('update.npm.checking')}</p> : null}
        {unsure ? (
          <div className="wn-note">
            <p>{t('update.npm.unsure')}</p>
            <button
              type="button"
              className="wn-link"
              onClick={() => void bridge?.openRelease('all')}
            >
              {t('update.older.all')}
            </button>
          </div>
        ) : null}
        {named && words.state === 'loading' ? (
          <p className="wn-note">{t('update.reading')}</p>
        ) : null}
        {named && words.state === 'missing' ? (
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
        {said ? <Said words={said} /> : null}
        {named && earlier ? (
          <Older earlier={earlier} onAll={() => void bridge?.openRelease('all')} />
        ) : null}
      </div>
      <footer className="wn-foot" data-i="">
        {of === 'next' && working > 0 ? (
          <p className="wn-warn">{t('update.agents', { count: working })}</p>
        ) : null}
        {ready && cut ? (
          <CutList title={t(cut.ends ? 'update.cut.ends' : 'update.cut.stays')} lines={cut.lines} />
        ) : null}
        {ready && cut?.unknown ? (
          <p className="wn-warn" role="status">
            {t('update.cut.unknown')}
          </p>
        ) : null}
        <CutList title={t('update.cut.stopped')} lines={stopped} />
        {npm ? (
          <div className="wn-term">
            <p className="wn-warn">{t('update.npm.advice')}</p>
            <Command command={COMMANDS[view.via ?? 'npm']} autoFocus onCopy={askAgain} />
          </div>
        ) : null}
        {of === 'now' && !view.npm ? (
          <TerminalNote terminal={terminal} current={view.current} sync={view.terminal} />
        ) : null}
        {coming && !newer ? (
          <p className="wn-warn" role="status">
            {t('update.coming', { version: view.next ?? '' })}
          </p>
        ) : null}
        {failed ? (
          <p className="wn-warn" role="status">
            {t('update.cfg.downloadFailed', { version: view.next ?? '' })}
          </p>
        ) : null}
        {newer && view.next !== undefined ? (
          <RestartNewer view={{ ...view, next: view.next }} />
        ) : null}
        <div className="wn-actions">
          {newer ? null : of === 'now' ? (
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
              <Button variant="text" onClick={dismissWindow}>
                {t('update.later')}
              </Button>
              {ready ? (
                <Button
                  variant="primary"
                  data-autofocus=""
                  disabled={looking || view.restarting !== undefined}
                  onClick={() => void restart()}
                >
                  {t(
                    looking
                      ? 'update.restart.reading'
                      : view.restarting === 'checking'
                        ? 'update.restart.checking'
                        : view.restarting === 'waiting'
                          ? 'update.finishing'
                          : 'update.restart',
                  )}
                </Button>
              ) : null}
              {failed && view.look ? (
                <Button variant="primary" data-autofocus="" onClick={() => void lookForUpdates()}>
                  {t('update.again')}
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

function Said({ words }: { words: Words }) {
  return (
    <>
      {words.title ? <p className="wn-lede">{words.title}</p> : null}
      {words.news.map((n) => (
        <section className="wn-item" key={n.title}>
          <h5>{n.title}</h5>
          <p>{n.text}</p>
        </section>
      ))}
      {words.fixes.length > 0 ? (
        <details className="wn-fixes">
          <summary>{t('update.fixes', { count: words.fixes.length })}</summary>
          <ul>
            {words.fixes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

// The versions skipped, newest first, each folded under its number and date; one whose text could not
// be read is said in a line.
function Older({ earlier, onAll }: { earlier: Earlier; onAll: () => void }) {
  return (
    <>
      {earlier.list.map(({ version, notes }) =>
        notes ? (
          <details className="wn-older" key={version}>
            <summary>{t('update.meta', { version, date: dayOf(notes.date) })}</summary>
            <Said words={notes[language()]} />
          </details>
        ) : (
          <p className="wn-older-missing" key={version}>
            {t('update.older.missing', { version })}
          </p>
        ),
      )}
      {earlier.unknown ? <p className="wn-note">{t('update.older.unknown')}</p> : null}
      {earlier.unknown || earlier.more ? (
        <button type="button" className="wn-link" onClick={onAll}>
          {t('update.older.all')}
        </button>
      ) : null}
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
  onCopy,
}: {
  command?: string;
  autoFocus?: boolean;
  onCopy?: () => void;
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
        onClick={() => {
          onCopy?.();
          void navigator.clipboard?.writeText(command).then(
            () => setCopied(true),
            () => {},
          );
        }}
      >
        {copied ? t('update.copied') : t('update.copy')}
      </button>
    </span>
  );
}
