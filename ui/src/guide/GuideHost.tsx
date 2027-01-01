import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GUIDE_IDS, type GuideId } from '../../../src/core/guide.ts';
import { postGuideClaim, postGuideOn, postGuideRelease, postGuideSeen } from '../api.ts';
import { type App, useApp } from '../app/context.tsx';
import { assistantPanel } from '../assistant/panel.ts';
import { boardsOf, useBoards } from '../board-studio/home/boards-store.ts';
import { focusSettings } from '../components/settings-focus.ts';
import { useComputerSeen } from '../computer/store.ts';
import { chooseLanguageSetting, keepLanguageTold, t } from '../i18n/i18n.ts';
import { toast } from '../kit/pop/toast.tsx';
import { assistantHere } from '../listening.ts';
import { usePhoneNoteAway } from '../phone-offer.ts';
import { useFlow, useMine } from '../report/flow.ts';
import { useInvited } from '../report/ReportEntry.tsx';
import { writeQuestion } from './ask.ts';
import { guideBus, guideReturn } from './bus.ts';
import { blockedBy, watchHands } from './calm.ts';
import { choose, waiting } from './choose.ts';
import { GuideAsk } from './GuideAsk.tsx';
import { type Closing, GuideLayer, otherLanguage } from './GuideLayer.tsx';
import { canBeDue, factsOf, type GuideFacts, type Moment, momentOf } from './moments.ts';
import { TrayPicture } from './TrayPicture.tsx';
import { useOpenableAgent } from './use-direct.ts';
import { useWindowFacts } from './window.ts';
import { type AgentsPlace, type PhoneSaid, wordsOf } from './words.ts';

// The on-screen guide's engine (G1): one moment at a time, from the one list (moments.ts), told when
// its thing is in play and in sight, in a calm instant, once for the person whatever page tells it.
//
// It looks at the page only while a moment is due and unseen (a timer that stops when there is none),
// waits until the page has been calm a moment (calm.ts), asks the server to hold it (the claim: only
// the first of two pages open at once gets it, and the server holds the gap between two moments) and
// opens the stage (GuideLayer). A moment is seen only when its box was really up (long enough to read,
// or the person acted on it): one that went away by itself is given back and comes again. After the
// stage closes nothing of the guide runs.

// How long the page must have been calm, and how often it is looked at while a moment waits.
export const CALM_MS = 800;
export const LOOK_MS = 400;
// After a refused claim (the gap, another page won), the next try.
const RETRY_MS = 30_000;

const visible = (el: HTMLElement): boolean => {
  if (el.closest('.gd, [hidden], [inert], [aria-hidden="true"]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
};

// Of several marks in a thread, those of one row: the open card's, else the latest saved line's. The
// thread is read oldest first, so the latest is the last.
function latestOf(found: HTMLElement[]): HTMLElement[] {
  const rowOf = (el: HTMLElement) => el.closest('.hb-row') ?? el;
  const open = found.filter((el) => el.hasAttribute('data-guide-open'));
  const last = (open.length ? open : found).at(-1);
  return last ? found.filter((el) => rowOf(el) === rowOf(last)) : found;
}

// What a moment lights, found on the page by the names it gives: every one must be there, and every
// element of that name in sight is lit (the steps of a board are several headings).
export function litOf(m: Pick<Moment, 'lights' | 'one'>, phone: boolean): HTMLElement[] | null {
  const out: HTMLElement[] = [];
  for (const name of phone ? m.lights.phone : m.lights.desk) {
    const found = [...document.querySelectorAll<HTMLElement>(`[data-guide="${name}"]`)]
      .filter(visible)
      .slice(m.one ? -12 : 0, m.one ? undefined : 12);
    if (found.length === 0) return null;
    out.push(...(m.one ? latestOf(found) : found));
  }
  return out;
}

// The rest of a moment's row, lit only where there is room for it too.
export function alsoOf(m: Pick<Moment, 'lights' | 'one' | 'also'>, phone: boolean): HTMLElement[] {
  if (m.also === undefined) return [];
  const rows = new Set((litOf(m, phone) ?? []).map((el) => el.closest('.hb-row')));
  return [...rows].flatMap((row) =>
    row ? [...row.querySelectorAll<HTMLElement>(`[data-guide="${m.also}"]`)].filter(visible) : [],
  );
}

// A moment as it is told: what «Mostrarme dónde» lights where the moment names its own.
const momentAs = (id: GuideId, asked: boolean | undefined): Moment => {
  const m = momentOf(id);
  return asked && m.shows ? { ...m, lights: m.shows } : m;
};

// The menu's meter draws no dots in a short window (computer.css): its box says no colour then.
const noDots = (): boolean => {
  const dots = document.querySelector('[data-guide="meter"] .pc-dots');
  return dots !== null && getComputedStyle(dots).display === 'none';
};

// The question about the guides lights Preferences, where the switch is.
const ASK_LIGHTS: Pick<Moment, 'lights'> = { lights: { desk: ['prefs'], phone: ['prefs'] } };

// Whether what a moment lights is there to light. A moment the guide draws itself (the tray) has
// nothing on the page to look for: its drawing comes with its box and goes with it.
const inSight = (m: Moment, phone: boolean): boolean =>
  m.drawn === true || litOf(m, phone) !== null;

// What the first task may say of the phone, for what is true where the person is: only a desk that can
// pair one, with none paired, and whose card has not said it, says that Otea opens on the phone.
function phoneSaidOf(phone: boolean, facts: GuideFacts, away: boolean): PhoneSaid {
  if (phone) return 'none';
  if (facts.phonePaired === true) return 'paired';
  return facts.canPair && facts.phonePaired === false && !away ? 'offer' : 'none';
}

const agentsOf = (f: GuideFacts): AgentsPlace =>
  f.agentsHere ? 'here' : f.ownBoards ? 'board' : 'none';

type Shown = {
  key: number;
  id: GuideId;
  fromPage: boolean;
  facts: GuideFacts;
  canAsk: boolean;
  phoneSaid: PhoneSaid;
  // Whether this visit had a box before this one: one that goes away unseen was none.
  toldBefore: boolean;
};

export function GuideHost() {
  const app = useApp();
  const appRef = useRef(app);
  appRef.current = app;
  const boards = boardsOf(useBoards(app.version));
  const win = useWindowFacts();
  const openable = useOpenableAgent(
    app,
    app.guide?.on === true && !app.guide.seen.some((s) => s.id === 'direct'),
  );
  const away = usePhoneNoteAway().first;
  const computer = useComputerSeen();
  const invited = useInvited();
  const ctx = useRef({ boards, win, away, openable, computer, invited });
  ctx.current = { boards, win, away, openable, computer, invited };
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;
  // The drawing of the tray, while its moment is asked for from the guide's page.
  const [askedTray, setAskedTray] = useState(false);
  const busy = useRef(false);
  const visitTold = useRef(false);
  const calmSince = useRef<number | null>(null);
  const retryAt = useRef(0);
  const keyed = useRef(0);
  // The box of this key was seen (its seen was sent), and what that send is.
  const readKey = useRef(0);
  const readSent = useRef<Promise<unknown>>(Promise.resolve());
  const openRef = useRef<(id: GuideId, how: { after?: GuideId; asked?: boolean }) => Promise<void>>(
    async () => undefined,
  );

  const facts = useCallback(
    (a: App): GuideFacts =>
      factsOf(
        a,
        ctx.current.boards,
        ctx.current.win,
        ctx.current.openable,
        ctx.current.computer,
        ctx.current.invited,
      ),
    [],
  );

  // The one place that tells a moment: the claim first, so two pages never both show it.
  openRef.current = async (id, how) => {
    if (busy.current || shownRef.current) return;
    busy.current = true;
    try {
      const a = appRef.current;
      const m = momentAs(id, how.asked);
      if (!inSight(m, a.phone)) return;
      const claim = await postGuideClaim(id, how).catch(() => undefined);
      if (!claim?.claimed) {
        retryAt.current = Date.now() + RETRY_MS;
        return;
      }
      // What was true when it was claimed may not be a moment later: give it back, it comes again.
      if (!inSight(m, appRef.current.phone)) {
        void postGuideRelease(id).catch(() => undefined);
        return;
      }
      const toldBefore = visitTold.current;
      visitTold.current = true;
      const f = facts(appRef.current);
      keyed.current += 1;
      setShown({
        key: keyed.current,
        id,
        toldBefore,
        fromPage: how.asked === true,
        facts: f,
        canAsk: m.asks && assistantHere(appRef.current.assistant) !== undefined,
        phoneSaid: phoneSaidOf(appRef.current.phone, f, ctx.current.away),
      });
    } finally {
      busy.current = false;
    }
  };

  const guide = app.guide;
  // Nothing is worked out while the guide is off, or every moment has been seen, or none of those
  // left can be due on this page and device (the tray in a browser, the lanes for a new person, a
  // review where no item is open): the facts are read only where one can come.
  const place = {
    route: app.route,
    phone: app.phone,
    desktopApp: win.desktopApp,
    updated: guide?.updated === true,
    invited,
  };
  const open =
    guide?.on === true &&
    GUIDE_IDS.some((id) => !guide.seen.some((s) => s.id === id) && canBeDue(momentOf(id), place));
  // And then once for what the page has now, not at each render of its own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `boards`, `win`, `openable`, `computer` and `invited` are read through `facts`
  const current = useMemo(
    () => (open ? facts(app) : undefined),
    [open, app, facts, boards, win, openable, computer, invited],
  );
  // Who already sent a report knows how: it is not explained after. «Mis reportes» is read when
  // the person opens the window and again after a send.
  const mine = useMine();
  const justSent = useFlow().step === 'sent';
  const knowsReport =
    (justSent || (mine !== undefined && 'reports' in mine && mine.reports.length > 0)) &&
    app.session.canWrite &&
    guide !== undefined &&
    !guide.seen.some((s) => s.id === 'report');
  useEffect(() => {
    if (knowsReport) void postGuideSeen('report', 'known').catch(() => undefined);
  }, [knowsReport]);
  // Opening the resources page is knowing how to read the meter: it is not explained after.
  const knowsMeter =
    computer?.state === 'on' &&
    app.route.view === 'computer' &&
    app.session.canWrite &&
    guide !== undefined &&
    !guide.seen.some((s) => s.id === 'meter');
  useEffect(() => {
    if (knowsMeter) void postGuideSeen('meter', 'known').catch(() => undefined);
  }, [knowsMeter]);
  // And opening Te toca of every project is knowing it is there.
  const knowsEverywhere =
    app.route.view === 'projects' &&
    !app.route.list &&
    app.session.canWrite &&
    guide !== undefined &&
    !guide.seen.some((s) => s.id === 'everywhere');
  useEffect(() => {
    if (knowsEverywhere) void postGuideSeen('everywhere', 'known').catch(() => undefined);
  }, [knowsEverywhere]);
  // Whether to keep looking at the page. What only the page itself says (the editor's changes are
  // read from its button) may appear after this render, so in the editor the page is looked at; the
  // look itself reads the page as it is.
  const wants =
    guide !== undefined &&
    current !== undefined &&
    waiting({ guide, facts: { ...current, editing: current.inEditor } });
  const quietPage = app.route.view === 'guide' || app.route.view === 'preferences';
  const idle = shown === null;
  // What the person with their hands is doing is watched for as long as the app is open.
  useEffect(() => watchHands(), []);

  // A moment is due: the page is looked at until it is calm and the thing is in sight.
  useEffect(() => {
    if (!wants || !idle || quietPage) return;
    const look = () => {
      const a = appRef.current;
      if (!a.guide || busy.current || shownRef.current) return;
      if (!a.session.canWrite || a.sync.offline || Date.now() < retryAt.current) return;
      const f = facts(a);
      const id = choose({
        guide: a.guide,
        facts: f,
        now: Date.now(),
        toldThisVisit: visitTold.current,
        onScreen: (each) => inSight(momentOf(each), a.phone),
      });
      if (id === undefined || blockedBy(document, Date.now(), null) !== null) {
        calmSince.current = null;
        return;
      }
      calmSince.current ??= Date.now();
      if (Date.now() - calmSince.current < CALM_MS) return;
      calmSince.current = null;
      void openRef.current(id, {});
    };
    const timer = setInterval(look, LOOK_MS);
    return () => {
      clearInterval(timer);
      calmSince.current = null;
    };
  }, [wants, idle, quietPage, facts]);

  // «Mostrarme dónde»: the page names a moment; the engine goes to its place, waits for the thing and
  // lights it, whatever the guide's state (off included). The page offers it only where the thing is
  // there; when it is not after all, it says so and takes the person back to the guide.
  useEffect(
    () =>
      guideBus.subscribe(() => {
        const ask = guideBus.take();
        if (!ask) return;
        const a = appRef.current;
        const m = momentAs(ask.id, true);
        const place = m.where(facts(a));
        if (!place) return;
        if (ask.id === 'tray') setAskedTray(true);
        if (ask.id === 'turns') focusSettings('turns');
        if (ask.id === 'accounts') focusSettings('assistant');
        if ('route' in place) a.go(place.route);
        const started = Date.now();
        const wait = setInterval(() => {
          if (inSight(m, a.phone)) {
            clearInterval(wait);
            setTimeout(() => void openRef.current(ask.id, { asked: true }), 350);
          } else if (Date.now() - started > 4000) {
            clearInterval(wait);
            guideReturn.take();
            setAskedTray(false);
            toast({ msg: t('guide.page.notHere') });
            if ('route' in place) appRef.current.go({ view: 'guide' });
          }
        }, 150);
      }),
    [facts],
  );

  // The key that opens the guide: ?, anywhere the person is not writing, composing or has something
  // open over the page.
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== '?' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      if (
        target &&
        (target.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) ||
          /^(textbox|searchbox|combobox)$/.test(target.getAttribute('role') ?? ''))
      )
        return;
      if (shownRef.current || blockedBy(document, Date.now(), null) !== null) return;
      ev.preventDefault();
      appRef.current.go({ view: 'guide' });
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  // The box was really seen: it is said to the server once, whichever way that came.
  const read = (was: Shown) => {
    if (readKey.current === was.key) return;
    readKey.current = was.key;
    if (was.id === 'language') keepLanguageTold();
    readSent.current = postGuideSeen(was.id, was.fromPage ? 'asked' : 'told').catch(
      () => undefined,
    );
  };

  const closed = async (why: Closing) => {
    const was = shownRef.current;
    // Nothing is shown from this instant, whatever the page has drawn yet: what comes next (the
    // moment «Seguir» goes on to) starts from a clear stage.
    shownRef.current = null;
    setShown(null);
    setAskedTray(false);
    if (!was) return;
    // Gone by itself before it was seen: given back, it comes again; and no gap is owed.
    if (why === 'gone') {
      if (readKey.current !== was.key) {
        visitTold.current = was.toldBefore;
        void postGuideRelease(was.id).catch(() => undefined);
      }
      return;
    }
    read(was);
    const a = appRef.current;
    const m = momentOf(was.id);
    if (why === 'next' && m.next) {
      // «Seguir»: the next at once, the one time two are told close together; its first is seen.
      await readSent.current;
      setTimeout(() => void openRef.current(m.next as GuideId, { after: was.id }), 60);
    } else if (why === 'ask') {
      const question = wordsOf(was.id, { phone: a.phone }).ask;
      if (question !== undefined) writeQuestion(a.project?.id ?? '', question);
      if (a.route.view !== 'hablar') {
        if (a.phone) a.go({ view: 'hablar' });
        else assistantPanel.open();
      }
    } else if (why === 'swap') chooseLanguageSetting(otherLanguage());
    else if (why === 'pair') a.go({ view: 'lan' });
    else if (why === 'space' || why === 'direct') {
      focusSettings(why === 'space' ? 'disk' : 'assistant');
      a.go({ view: 'settings' });
    } else if (why === 'turns') {
      focusSettings('turns');
      a.go({ view: 'settings' });
    } else if (why === 'see' || why === 'back') a.go({ view: 'guide' });
    if (why === 'back' && guideReturn.peek() === undefined)
      guideReturn.keep({ id: was.id, scroll: 0 });
  };

  // The drawing of the tray is the box's: it stands only while the tray's box is up (or the page asked
  // to be shown it) and goes with it, never alone in a corner.
  const picture = shown?.id === 'tray' || askedTray ? <TrayPicture /> : null;

  if (!shown)
    return (
      <>
        {picture}
        <GuideAsk
          els={() => litOf(ASK_LIGHTS, appRef.current.phone)}
          quiet={quietPage}
          // The question was a box of this visit: a computer that had projects in use shows one.
          onAnswered={() => {
            visitTold.current = true;
          }}
        />
      </>
    );
  const m = momentAs(shown.id, shown.fromPage);
  const pairs = shown.id === 'task' && shown.phoneSaid === 'offer' && shown.facts.canPair;
  return (
    <>
      {picture}
      <GuideLayer
        key={shown.key}
        moment={m}
        words={wordsOf(shown.id, {
          phone: app.phone,
          phoneSaid: shown.phoneSaid,
          agents: agentsOf(shown.facts),
          quiet: shown.facts.quietGone ? 'gone' : 'unknown',
          name: app.project?.name,
          tag: shown.facts.languageTag,
          shown: shown.fromPage,
          noDots: shown.id === 'meter' && noDots(),
        })}
        phone={app.phone}
        fromPage={shown.fromPage}
        canAsk={shown.canAsk}
        pair={pairs ? { notices: shown.facts.notices } : null}
        els={() => litOf(m, appRef.current.phone)}
        more={() => alsoOf(m, appRef.current.phone)}
        onOff={() => void postGuideOn(false).catch(() => undefined)}
        onRead={() => read(shown)}
        onClose={(why) => void closed(why)}
      />
    </>
  );
}
