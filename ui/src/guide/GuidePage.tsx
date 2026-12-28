import { useEffect, useRef, useState } from 'react';
import { GUIDE_MOMENTS, type GuideGroup, type GuideId } from '../../../src/core/guide.ts';
import { postGuideOpened, postGuideRearm } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { boardsOf, useBoards } from '../board-studio/home/boards-store.ts';
import { useComputerSeen } from '../computer/store.ts';
import { forgetLanguageTold, languageSettled, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { useInvited } from '../report/ReportEntry.tsx';
import { guideBus, guideReturn } from './bus.ts';
import { GuideMark } from './GuideMark.tsx';
import { GuideSwitch } from './GuideSwitch.tsx';
import { factsOf, groupFor, listed, versionOf } from './moments.ts';
import { useOpenableAgent } from './use-direct.ts';
import { useWindowFacts } from './window.ts';
import { whenOf, wordsOf } from './words.ts';

// The guide's own page (`#/guide`, from Preferences): every moment that is built, in the order a person
// meets them, read in the same words the box says (one source), and for each a way to be shown where
// it is, or when it will appear if its thing does not exist yet. Design A, «El carril»: one lane runs
// through the page and each moment is a node on it. A moment that was seen (told, or one the person had
// already lived) carries the check in its node; its date is only on hover and for a screen reader. No
// count and no percentage, anywhere.

const GROUPS: readonly GuideGroup[] = ['start', 'first', 'later', 'news'];

const dateOf = (at: string): string => {
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let e = el?.parentElement; e && e !== document.body; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 2) return e;
  }
  return null;
}

export function GuidePage() {
  const app = useApp();
  const phone = app.phone;
  const guide = app.guide;
  const boards = boardsOf(useBoards(app.version));
  const facts = factsOf(
    app,
    boards,
    useWindowFacts(),
    useOpenableAgent(app, true),
    useComputerSeen(),
    useInvited(),
  );
  const root = useRef<HTMLDivElement>(null);
  const [rearmed, setRearmed] = useState(false);
  const seen = new Map((guide?.seen ?? []).map((s) => [s.id, s]));
  // The language is each device's: what this one knows, it says itself.
  if (languageSettled()) seen.set('language', { id: 'language', at: '', how: 'known' });
  const shown = listed(phone, facts.invited);
  const hasDeskOnly = GUIDE_MOMENTS.some((m) => 'desk' in m);
  const canSay = guide !== undefined && app.session.canWrite;

  // Who opened this page knows of the guides: they are not asked whether to keep them.
  useEffect(() => {
    if (canSay) void postGuideOpened().catch(() => undefined);
  }, [canSay]);

  // Back from seeing a moment: the page is where it was, and its node answers once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page opens
  useEffect(() => {
    const back = guideReturn.take();
    if (!back) return;
    const scroller = scrollerOf(root.current);
    if (scroller && back.scroll > 0) scroller.scrollTop = back.scroll;
    const node = root.current?.querySelector<HTMLElement>(`[data-m="${back.id}"]`);
    node?.scrollIntoView({ block: 'center', behavior: 'instant' });
    node?.classList.add('gs-found');
    const timer = setTimeout(() => node?.classList.remove('gs-found'), 1700);
    return () => clearTimeout(timer);
  }, []);

  const show = (id: GuideId) => {
    guideReturn.keep({ id, scroll: scrollerOf(root.current)?.scrollTop ?? 0 });
    guideBus.show(id);
  };

  const moment = (id: GuideId, i: number) => {
    const m = shown.find((x) => x.id === id);
    if (!m) return null;
    // The page says what is true of the place: nothing about the phone it cannot pair, and agents for
    // who has them. It speaks as it would to this person now.
    const w = wordsOf(id, {
      phone,
      phoneSaid: phone
        ? 'none'
        : facts.phonePaired === true
          ? 'paired'
          : facts.canPair && facts.phonePaired === false
            ? 'offer'
            : 'none',
      agents: facts.agentsHere ? 'here' : facts.ownBoards ? 'board' : 'none',
      name: app.project?.name,
      tag: facts.languageTag,
    });
    const place = m.where(facts) !== null;
    const done = seen.get(id);
    // What the person did before the guide looked has no day to give: it is said as known, never as a
    // date the guide invented. A moment that was told carries the day it was.
    const known = done?.how === 'known';
    const date = done && !known ? dateOf(done.at) : '';
    const sign = known
      ? t('guide.page.known')
      : done && date
        ? t('guide.page.seenOn', { date })
        : '';
    const version = versionOf(id);
    return (
      <article
        key={id}
        className="gs-m"
        data-m={id}
        data-st={place ? 'ok' : 'wait'}
        data-seen={done ? done.how : undefined}
        style={{ '--i': Math.min(i, 14) } as React.CSSProperties}
      >
        {done ? (
          <span
            className="gs-node"
            title={sign || undefined}
            role="img"
            aria-label={sign || t('guide.page.shown')}
          >
            <Icon name="check" />
          </span>
        ) : null}
        {version && groupFor(id) === 'news' ? (
          <p className="gs-ver">{t('guide.page.newIn', { version })}</p>
        ) : null}
        <h3>{w.title}</h3>
        <p className="gs-body">{w.body}</p>
        <p className="gs-tip">{w.tip}</p>
        <div className="gs-foot">
          {place ? (
            <Button
              variant="quiet"
              className="gs-show"
              onClick={() => show(id)}
              aria-label={`${t('guide.page.show')}: ${w.title}`}
            >
              {t('guide.page.show')}
              <Icon name="right" />
            </Button>
          ) : (
            <p className="gs-when">{whenOf(id)}</p>
          )}
        </div>
      </article>
    );
  };

  let n = 0;
  const groups = GROUPS.flatMap((g) => {
    const ids = shown.filter((m) => groupFor(m.id) === g).map((m) => m.id);
    if (ids.length === 0) return [];
    const head = (
      <div
        key={`g-${g}`}
        className="gs-gh"
        data-g={g}
        style={{ '--i': Math.min(n++, 14) } as React.CSSProperties}
      >
        <h2>{t(`guide.group.${g}`)}</h2>
        <p className="gs-gd">{t(`guide.group.${g}.note`)}</p>
      </div>
    );
    return [head, ...ids.map((id) => moment(id, n++))];
  });
  const any = seen.size > 0;

  return (
    <div className="page pj-settings prefs-page gs gs-a gs-enter" data-gs="guide" ref={root}>
      <header className="head" data-enter="head">
        <div className="kicker">
          <a className="gs-back" href="#/preferences">
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M7.5 2.5 4 6l3.5 3.5" />
            </svg>
            {t('prefs.title')}
          </a>
        </div>
        <h1 className="display">{t('guide.page.title')}</h1>
        <p className="dek">{t('guide.page.dek')}</p>
      </header>
      <div className="pj-body">
        <div className="gs-top">
          <GuideMark size={40} />
          <GuideSwitch />
          {any || rearmed ? (
            <button
              type="button"
              className="gs-rearm"
              disabled={rearmed || !app.session.canWrite}
              onClick={() => {
                setRearmed(true);
                forgetLanguageTold();
                void postGuideRearm().catch(() => setRearmed(false));
              }}
            >
              {rearmed ? t('guide.page.rearmed') : t('guide.page.rearm')}
            </button>
          ) : null}
        </div>
        <section className="gs-lane" aria-label={t('guide.page.lane')}>
          {groups}
        </section>
        {phone && hasDeskOnly ? <p className="gs-end">{t('guide.page.phoneNote')}</p> : null}
      </div>
    </div>
  );
}
