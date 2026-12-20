import { useEffect, useRef, useState } from 'react';
import type { GuideId } from '../../../src/core/guide.ts';
import { postGuideClaim, postGuideOn } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { assistantPanel } from '../assistant/panel.ts';
import { assistantHere } from '../listening.ts';
import { writeQuestion } from './ask.ts';
import { guideBus, guideReturn } from './bus.ts';
import { blockedBy, watchHands } from './calm.ts';
import { choose, waiting } from './choose.ts';
import { type Closing, GuideLayer } from './GuideLayer.tsx';
import { factsOf, type GuideFacts, type Moment, momentOf } from './moments.ts';
import { wordsOf } from './words.ts';

// The on-screen guide's engine (G1): one moment at a time, from the one list (moments.ts), told when
// its thing is in play and in sight, in a calm instant, once for the person whatever page tells it.
//
// It looks at the page only while a moment is due and unseen (a timer that stops when there is none),
// waits until the page has been calm a moment (calm.ts), asks the server to tell it (the claim: only
// the first of two pages open at once gets it, and the server holds the gap between two moments) and
// opens the stage (GuideLayer). After the stage closes nothing of the guide runs.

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

// What a moment lights, found on the page by the names it gives: every one must be there.
export function litOf(m: Moment, phone: boolean): HTMLElement[] | null {
  const out: HTMLElement[] = [];
  for (const name of phone ? m.lights.phone : m.lights.desk) {
    const el = [...document.querySelectorAll<HTMLElement>(`[data-guide="${name}"]`)].find(visible);
    if (!el) return null;
    out.push(el);
  }
  return out;
}

type Shown = { key: number; id: GuideId; fromPage: boolean; facts: GuideFacts; canAsk: boolean };

export function GuideHost() {
  const app = useApp();
  const appRef = useRef(app);
  appRef.current = app;
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;
  const busy = useRef(false);
  const visitTold = useRef(false);
  const calmSince = useRef<number | null>(null);
  const retryAt = useRef(0);
  const keyed = useRef(0);
  const openRef = useRef<(id: GuideId, how: { after?: GuideId; asked?: boolean }) => Promise<void>>(
    async () => undefined,
  );

  // The one place that tells a moment: the claim first, so two pages never both show it.
  openRef.current = async (id, how) => {
    if (busy.current || shownRef.current) return;
    busy.current = true;
    try {
      const a = appRef.current;
      const m = momentOf(id);
      if (!litOf(m, a.phone)) return;
      const claim = await postGuideClaim(id, how).catch(() => undefined);
      if (!claim?.claimed) {
        retryAt.current = Date.now() + RETRY_MS;
        return;
      }
      visitTold.current = true;
      // What was true when it was claimed may not be a moment later: it was told, and goes unseen.
      if (!litOf(m, a.phone)) return;
      const facts = factsOf(appRef.current);
      keyed.current += 1;
      setShown({
        key: keyed.current,
        id,
        fromPage: how.asked === true,
        facts,
        canAsk: m.asks && assistantHere(appRef.current.assistant) !== undefined,
      });
    } finally {
      busy.current = false;
    }
  };

  const guide = app.guide;
  const facts = guide ? factsOf(app) : undefined;
  const wants = guide !== undefined && facts !== undefined && waiting({ guide, facts });
  const quietPage = app.route.view === 'guide' || app.route.view === 'preferences';
  const idle = shown === null;

  // What the person does with their hands is watched for as long as the app is open.
  useEffect(() => watchHands(), []);

  // A moment is due: the page is looked at until it is calm and the thing is in sight.
  useEffect(() => {
    if (!wants || !idle || quietPage) return;
    const look = () => {
      const a = appRef.current;
      if (!a.guide || busy.current || shownRef.current) return;
      if (!a.session.canWrite || a.sync.offline || Date.now() < retryAt.current) return;
      const f = factsOf(a);
      const id = choose({
        guide: a.guide,
        facts: f,
        now: Date.now(),
        toldThisVisit: visitTold.current,
        onScreen: (each) => litOf(momentOf(each), a.phone) !== null,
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
  }, [wants, idle, quietPage]);

  // «Mostrarme dónde»: the page names a moment; the engine goes to its place, waits for the thing and
  // lights it, whatever the guide's state (off included).
  useEffect(
    () =>
      guideBus.subscribe(() => {
        const ask = guideBus.take();
        if (!ask) return;
        const a = appRef.current;
        const m = momentOf(ask.id);
        const place = m.where(factsOf(a));
        if (!place) return;
        if ('route' in place) a.go(place.route);
        const started = Date.now();
        const wait = setInterval(() => {
          if (litOf(m, a.phone) !== null) {
            clearInterval(wait);
            setTimeout(() => void openRef.current(ask.id, { asked: true }), 350);
          } else if (Date.now() - started > 4000) clearInterval(wait);
        }, 150);
      }),
    [],
  );

  // The key that opens the guide: ?, anywhere the person is not writing.
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== '?' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const t = ev.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (shownRef.current) return;
      ev.preventDefault();
      appRef.current.go({ view: 'guide' });
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const closed = (why: Closing) => {
    const was = shownRef.current;
    // Nothing is shown from this instant, whatever the page has drawn yet: what comes next (the
    // moment «Seguir» goes on to) starts from a clear stage.
    shownRef.current = null;
    setShown(null);
    if (!was) return;
    const a = appRef.current;
    const m = momentOf(was.id);
    if (why === 'next' && m.next) {
      // «Seguir»: the next at once, the one time two are told close together.
      setTimeout(() => void openRef.current(m.next as GuideId, { after: was.id }), 60);
    } else if (why === 'ask') {
      const question = wordsOf(was.id, { phone: a.phone }).ask;
      if (question !== undefined) writeQuestion(a.project?.id ?? '', question);
      if (a.route.view !== 'hablar') {
        if (a.phone) a.go({ view: 'hablar' });
        else assistantPanel.open();
      }
    } else if (why === 'pair') a.go({ view: 'lan' });
    else if (why === 'see' || why === 'back') a.go({ view: 'guide' });
    if (why === 'back' && guideReturn.peek() === undefined)
      guideReturn.keep({ id: was.id, scroll: 0 });
  };

  if (!shown) return null;
  const m = momentOf(shown.id);
  const pairs =
    shown.id === 'task' && !app.phone && shown.facts.canPair && shown.facts.phonePaired === false;
  return (
    <GuideLayer
      key={shown.key}
      moment={m}
      words={wordsOf(shown.id, { phone: app.phone, phonePaired: shown.facts.phonePaired })}
      phone={app.phone}
      fromPage={shown.fromPage}
      canAsk={shown.canAsk}
      pair={pairs ? { notices: shown.facts.notices } : null}
      els={() => litOf(m, appRef.current.phone)}
      onOff={() => void postGuideOn(false).catch(() => undefined)}
      onClose={closed}
    />
  );
}
