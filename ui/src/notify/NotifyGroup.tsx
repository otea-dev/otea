import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { DEFAULT_QUIET, type NotifyPrefs } from '../../../src/core/notify/planner.ts';
import type { NotifyKind } from '../../../src/core/notify/signals.ts';
import { fetchNotify, fetchProjects, postNotifyPrefs, postTestPush } from '../api.ts';
import { PageSection } from '../components/PageSection.tsx';
import type { Platform } from '../home-screen.ts';
import { language, type PlainKey, t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { useSync } from '../offline/sync-state.ts';
import {
  announceBrowserNotices,
  browserEnv,
  readOn,
  turnOffBrowser,
  turnOnBrowser,
} from './browser-notify.ts';
import { desktopPrefs } from './desktop-prefs.ts';
import { MenuEntryChoice } from './MenuEntryChoice.tsx';
import { type NotifyOffer, type NotifyView, notifyOffer } from './offer.ts';
import {
  blockedHereOf,
  dropIfStale,
  forgetLost,
  type LocalPush,
  localPush,
  lostPrefs,
  placeHere,
  subscribeHere,
  unsubscribeHere,
} from './push-client.ts';
import { APP_NAME, testPushWords } from './test-push.ts';
import { ZoomChoice } from './ZoomChoice.tsx';

// Preferencias › Avisos. On a phone over HTTPS: turn them on (the browser asks), then what you are
// told and when, and turn them off. On a phone that cannot have them: one line that says why and
// what would make it work. In the desktop app: the same choices for the system's notifications.
// The kinds are what the server tells (core/notify/signals.ts); with several projects, each can be
// muted. The server keeps the choice per device and applies it before anything is sent.

const KINDS: {
  kind: NotifyKind;
  label: PlainKey;
  hint?: PlainKey;
}[] = [
  { kind: 'turn', label: 'notify.turn', hint: 'notify.turnHint' },
  { kind: 'ask', label: 'notify.ask' },
  { kind: 'replied', label: 'notify.replied' },
  { kind: 'stuck', label: 'notify.stuck', hint: 'notify.stuckHint' },
  { kind: 'unheard', label: 'notify.unheard', hint: 'notify.unheardHint' },
  { kind: 'assistant_reply', label: 'notify.assistantReply', hint: 'notify.assistantReplyHint' },
  {
    kind: 'assistant_offline',
    label: 'notify.assistantOffline',
    hint: 'notify.assistantOfflineHint',
  },
  { kind: 'aside', label: 'notify.aside' },
];

export type NotifyProject = { id: string; name: string };

// Mutes a project, or hears it again.
export function toggleMuted(prefs: NotifyPrefs, project: string, on: boolean): NotifyPrefs {
  const rest = prefs.muted.filter((id) => id !== project);
  return { ...prefs, muted: on ? rest : [...rest, project] };
}

function Toggle({
  on,
  onChange,
  children,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="ntog"
      onClick={() => onChange(!on)}
    >
      <span className="nsw" aria-hidden="true" />
      <span className="ntx">{children}</span>
    </button>
  );
}

export type NotifyChoicesProps = {
  prefs: NotifyPrefs;
  projects: readonly NotifyProject[];
  onChange: (next: NotifyPrefs) => void;
};

export function NotifyChoices({ prefs, projects, onChange }: NotifyChoicesProps) {
  const from = useId();
  const quiet = prefs.quiet;
  return (
    <div className="nchoices">
      {KINDS.map(({ kind, label, hint }) => (
        <Toggle
          key={kind}
          on={prefs[kind]}
          onChange={(next) => onChange({ ...prefs, [kind]: next })}
        >
          {t(label)}
          {hint ? <small>{t(hint)}</small> : null}
        </Toggle>
      ))}
      <Toggle on={prefs.askText} onChange={(next) => onChange({ ...prefs, askText: next })}>
        {t('notify.askText')}
        <small>{t('notify.askTextHint')}</small>
      </Toggle>
      <Toggle
        on={quiet !== null}
        onChange={(next) => onChange({ ...prefs, quiet: next ? DEFAULT_QUIET : null })}
      >
        {t('notify.quiet')}
      </Toggle>
      {quiet ? (
        <div className="nquiet">
          <label htmlFor={from}>{t('notify.from')}</label>
          <input
            id={from}
            type="time"
            aria-label={t('notify.quietFrom')}
            className="input"
            value={quiet.from}
            onChange={(e) => {
              if (e.target.value) onChange({ ...prefs, quiet: { ...quiet, from: e.target.value } });
            }}
          />
          <span>{t('notify.to')}</span>
          <input
            type="time"
            className="input"
            aria-label={t('notify.quietTo')}
            value={quiet.to}
            onChange={(e) => {
              if (e.target.value) onChange({ ...prefs, quiet: { ...quiet, to: e.target.value } });
            }}
          />
        </div>
      ) : null}
      {projects.length > 1 ? (
        <>
          <span className="nhead">{t('notify.projects')}</span>
          {projects.map((project) => (
            <Toggle
              key={project.id}
              on={!prefs.muted.includes(project.id)}
              onChange={(next) => onChange(toggleMuted(prefs, project.id, next))}
            >
              {project.name}
            </Toggle>
          ))}
        </>
      ) : null}
    </div>
  );
}

const WHY: Partial<
  Record<
    NotifyOffer,
    | 'notify.needsHttps'
    | 'notify.needsHome'
    | 'notify.unsupported'
    | 'notify.blocked'
    | 'notify.onPhone'
  >
> = {
  'on-phone': 'notify.onPhone',
  'needs-https': 'notify.needsHttps',
  'needs-home-screen': 'notify.needsHome',
  unsupported: 'notify.unsupported',
  blocked: 'notify.blocked',
};

export type NotifyBodyProps = {
  offer: NotifyOffer;
  view: NotifyView;
  busy: boolean;
  problem: 'notify.failed' | 'notify.saveFailed' | null;
  projects: readonly NotifyProject[];
  onOn: () => void;
  onOff: () => void;
  onPrefs: (next: NotifyPrefs) => void;
  platform?: Platform;
  // On for the server, but this browser cannot show them: its permission is denied.
  blockedHere?: boolean;
  // A test push: running, and what came back.
  testing?: boolean;
  tested?: string | null;
  onTest?: () => void;
  // Reads the permission and the subscription again (after allowing them in Android's settings).
  onRecheck?: () => void;
  // This browser lost its subscription and the server dropped it (TS-3): turn them on again.
  lost?: boolean;
  // In a browser on the computer that runs Otea (the 'browser' offer): they are on in this browser,
  // and what turns them on and off (D-7dd254).
  browserOn?: boolean;
  onBrowserOn?: () => void;
  onBrowserOff?: () => void;
};

// Where to allow them again, with a way to read it again once allowed.
// On Android, allowed again in its settings, the open app still reads them as denied until it is
// opened again (TS-25): the warning says so, naming the installed app as Android lists it (TS-30).
function Blocked({
  platform,
  lost,
  onRecheck,
}: {
  platform: Platform | undefined;
  lost: boolean;
  onRecheck: (() => void) | undefined;
}) {
  const android = platform === 'android';
  const app = APP_NAME;
  return (
    <>
      <p className="gnote nproblem" role="status">
        {android ? t('notify.androidBlocked', { app }) : t(lost ? 'notify.lost' : 'notify.blocked')}
      </p>
      {android ? <p className="gnote">{t('notify.reopen', { app })}</p> : null}
      <button type="button" className="plink" onClick={onRecheck}>
        <Icon name="check" />
        {t('notify.recheck')}
      </button>
    </>
  );
}

export function NotifyBody({
  offer,
  view,
  busy,
  problem,
  projects,
  onOn,
  onOff,
  onPrefs,
  platform,
  blockedHere = false,
  testing = false,
  tested = null,
  onTest,
  onRecheck,
  lost = false,
  browserOn = false,
  onBrowserOn,
  onBrowserOff,
}: NotifyBodyProps) {
  if (offer === 'blocked')
    return <Blocked platform={platform} lost={false} onRecheck={onRecheck} />;
  if (offer === 'browser-blocked')
    return (
      <>
        <p className="gnote nproblem" role="status">
          {t('notify.browserBlocked')}
        </p>
        <button type="button" className="plink" onClick={onRecheck}>
          <Icon name="check" />
          {t('notify.recheck')}
        </button>
      </>
    );
  if (offer === 'browser') {
    const failedHere = problem ? (
      <p className="gnote nproblem" role="status">
        {t(problem)}
      </p>
    ) : null;
    if (!browserOn)
      return (
        <>
          <button type="button" className="plink" disabled={busy} onClick={onBrowserOn}>
            <Icon name="bell" />
            {t('notify.browserOn')}
          </button>
          <p className="gnote">{t('notify.browserNote')}</p>
          {failedHere}
        </>
      );
    return (
      <>
        <NotifyChoices prefs={view.prefs} projects={projects} onChange={onPrefs} />
        <p className="gnote">{t('notify.browserNote')}</p>
        {failedHere}
        <button type="button" className="plink" disabled={busy} onClick={onBrowserOff}>
          <Icon name="x" />
          {t('notify.browserOff')}
        </button>
      </>
    );
  }
  const why = WHY[offer];
  if (why) return <p className="gnote">{t(why)}</p>;
  const failed = problem ? (
    <p className="gnote nproblem" role="status">
      {t(problem)}
    </p>
  ) : null;
  if (offer === 'push' && !view.subscribed) {
    return (
      <>
        {lost || view.lost ? (
          <p className="gnote nproblem" role="status">
            {t('notify.lostHere')}
          </p>
        ) : null}
        <button type="button" className="plink" disabled={busy} onClick={onOn}>
          <Icon name="bell" />
          {t('notify.on')}
        </button>
        <p className="gnote">{t('notify.onNote')}</p>
        {failed}
      </>
    );
  }
  return (
    <>
      {offer === 'push' && blockedHere ? (
        <Blocked platform={platform} lost onRecheck={onRecheck} />
      ) : null}
      <NotifyChoices prefs={view.prefs} projects={projects} onChange={onPrefs} />
      {offer === 'desktop' ? <p className="gnote">{t('notify.desktopNote')}</p> : null}
      {failed}
      {offer === 'push' ? (
        <>
          <button type="button" className="plink" disabled={busy || testing} onClick={onTest}>
            <Icon name="bell" />
            {testing ? t('testPush.sending') : t('testPush.send')}
          </button>
          {tested ? (
            <p className="gnote" role="status">
              {tested}
            </p>
          ) : null}
        </>
      ) : null}
      {offer === 'push' ? (
        <button type="button" className="plink" disabled={busy} onClick={onOff}>
          <Icon name="x" />
          {t('notify.off')}
        </button>
      ) : null}
    </>
  );
}

// In the desktop app: bring Otea to the front when an agent asks (the app's own choice, its Window
// section). Null until the app answers: then there is nothing to show.
export function windowShown(offer: NotifyOffer, front: boolean | null): front is boolean {
  return offer === 'desktop' && front !== null;
}

export function FrontChoice({
  front,
  onFront,
}: {
  front: boolean | null;
  onFront: (on: boolean) => void;
}) {
  if (front === null) return null;
  return (
    <div className="nchoices">
      <Toggle on={front} onChange={onFront}>
        {t('notify.front')}
        <small>{t('notify.frontHint')}</small>
      </Toggle>
    </div>
  );
}

// Without the computer, before its answer ever came: the section still shows, and says why it is
// empty (TS-24).
export function NotifyOffline() {
  return (
    <PageSection name={t('prefs.sec.notify')} stack>
      <p className="gnote">{t('notify.needsConnection')}</p>
    </PageSection>
  );
}

export function NotifyGroup() {
  const [view, setView] = useState<NotifyView | null>(null);
  // Read again once the computer answers, if the first read never got through (TS-24).
  const offline = useSync().offline;
  const loaded = view !== null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<NotifyBodyProps['problem']>(null);
  const [projects, setProjects] = useState<NotifyProject[]>([]);
  const [testing, setTesting] = useState(false);
  const [tested, setTested] = useState<string | null>(null);
  // The desktop app's own preference: bring Otea to the front when an agent asks.
  const [front, setFront] = useState<boolean | null>(null);
  const [frontFailed, setFrontFailed] = useState(false);
  // In a browser on the computer that runs Otea: whether this browser shows them (D-7dd254).
  const [browserOn, setBrowserOn] = useState(() => readOn(browserEnv().storage));
  // The server dropped a subscription this browser had lost (TS-3): it says so until turned on.
  const [lost, setLost] = useState(() => lostPrefs() !== null);
  // What this browser holds: its permission, and whether it still has a push subscription. Read as
  // the group opens and as the app comes back to the front (from Android's settings, say), each
  // read stamped with when it started: one from before the last change never counts (TS-7).
  const [here, setHere] = useState<(LocalPush & { at: number }) | null>(null);
  const changedAt = useRef(0);
  const [checks, setChecks] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Comprobar de nuevo bumps checks to read again
  useEffect(() => {
    let live = true;
    const read = () => {
      const at = performance.now();
      void localPush().then((next) => {
        if (live) setHere({ ...next, at });
      });
    };
    read();
    const front = () => {
      if (document.visibilityState === 'visible') read();
    };
    document.addEventListener('visibilitychange', front);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', front);
    };
  }, [checks]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again as the computer comes back
  useEffect(() => {
    if (loaded) return undefined;
    const controller = new AbortController();
    fetchNotify(controller.signal)
      .then((answer) => {
        if (answer && typeof answer === 'object' && 'target' in answer) setView(answer);
      })
      .catch(() => undefined);
    fetchProjects(controller.signal)
      .then((all) => {
        if (Array.isArray(all)) setProjects(all.map(({ id, name }) => ({ id, name })));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [loaded, offline]);
  useEffect(() => {
    const prefs = desktopPrefs();
    if (!prefs) return undefined;
    let live = true;
    prefs
      .bringToFront()
      .then((on) => {
        if (live) setFront(on);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  // The server still pushes to a subscription this browser lost: it is told, and drops it.
  useEffect(() => {
    if (!view || !here || here.at < changedAt.current) return;
    let live = true;
    void dropIfStale(view, here).then((next) => {
      if (!live || !next) return;
      changedAt.current = performance.now();
      setView(next);
      setLost(true);
    });
    return () => {
      live = false;
    };
  }, [view, here]);
  if (!view) return offline ? <NotifyOffline /> : null;
  const place = placeHere(view);
  const offer = notifyOffer(place);
  if (offer === null) return null;
  const blockedHere = blockedHereOf(view, here, changedAt.current);
  const act = async (
    run: () => Promise<NotifyView | null>,
    failure: NonNullable<NotifyBodyProps['problem']>,
  ) => {
    setBusy(true);
    setProblem(null);
    try {
      const next = await run();
      if (next) {
        changedAt.current = performance.now();
        setView(next);
        setChecks((n) => n + 1);
      } else setProblem(failure);
    } catch {
      setProblem(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageSection name={t('prefs.sec.notify')} stack>
        <NotifyBody
          offer={offer}
          view={view}
          busy={busy}
          problem={problem}
          projects={projects}
          lost={lost}
          onOn={() =>
            void act(async () => {
              if (!view.key) return null;
              const out = await subscribeHere(view.key, language());
              if (!('view' in out)) return null;
              // Turned on again after a lost subscription: the choices it had come back.
              const kept = lostPrefs();
              forgetLost();
              setLost(false);
              if (!kept) return out.view;
              return postNotifyPrefs(kept, language()).catch(() => out.view);
            }, 'notify.failed')
          }
          onOff={() =>
            void act(async () => {
              forgetLost();
              setLost(false);
              return unsubscribeHere();
            }, 'notify.failed')
          }
          platform={place.platform}
          blockedHere={blockedHere}
          testing={testing}
          tested={tested}
          onTest={() => {
            setTesting(true);
            setTested(null);
            postTestPush()
              .then((answer) =>
                setTested(testPushWords(answer, { blocked: blockedHere, here: place.platform })),
              )
              .catch(() => setTested(t('testPush.failed')))
              .finally(() => setTesting(false));
          }}
          onRecheck={() => setChecks((n) => n + 1)}
          browserOn={browserOn}
          onBrowserOn={() => {
            setBusy(true);
            setProblem(null);
            void turnOnBrowser(browserEnv())
              .then((outcome) => {
                if (outcome === 'failed') setProblem('notify.failed');
                setBrowserOn(outcome === 'on');
                announceBrowserNotices();
              })
              .finally(() => {
                setBusy(false);
                setChecks((n) => n + 1);
              });
          }}
          onBrowserOff={() => {
            turnOffBrowser(browserEnv().storage);
            setBrowserOn(false);
            announceBrowserNotices();
          }}
          onPrefs={(prefs) => {
            const before = view;
            setView({ ...view, prefs });
            void postNotifyPrefs(prefs, language())
              .then(setView)
              .catch(() => {
                setView(before);
                setProblem('notify.saveFailed');
              });
          }}
        />
      </PageSection>
      {windowShown(offer, front) ? (
        <PageSection name={t('prefs.sec.window')} stack>
          <FrontChoice
            front={front}
            onFront={(next) => {
              setFront(next);
              setFrontFailed(false);
              void desktopPrefs()
                ?.setBringToFront(next)
                .then(setFront)
                .catch(() => {
                  setFront(!next);
                  setFrontFailed(true);
                });
            }}
          />
          {frontFailed ? (
            <p className="gnote nproblem" role="status">
              {t('notify.saveFailed')}
            </p>
          ) : null}
          <ZoomChoice />
          <MenuEntryChoice />
        </PageSection>
      ) : null}
    </>
  );
}
