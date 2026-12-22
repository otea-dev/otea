import { useEffect, useRef, useState } from 'react';
import { GUIDE_RESERVE_MS } from '../../../src/core/guide.ts';
import { postGuideAnswer, postGuideQuestionClaim, postGuideQuestionRelease } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { blockedBy } from './calm.ts';
import { type Closing, GuideStage } from './GuideLayer.tsx';
import { GuideMark } from './GuideMark.tsx';

// The one question to who used Otea before it had guides (the server says who: `guide.ask`): leave
// them on, or turn them off. It is a box of the guide's own, lighting Preferences, where the switch
// is. It waits for a calm instant by the guide's rules (so never over the update's window, a dialog,
// an Undo or something being typed), one page holds it at a time, and no moment is told until it is
// answered. Closing it any way leaves the guides on and is an answer too: it is not asked again.

const LOOK_MS = 400;
const CALM_MS = 800;
// How long until the next try when another page has it.
const AGAIN_MS = GUIDE_RESERVE_MS / 2;

export function GuideAsk({
  els,
  quiet,
  onAnswered,
}: {
  // What it lights, found on the page: Preferences' button (or the phone's Panel, which holds it).
  els: () => HTMLElement[] | null;
  // The guide's page or Preferences: the switch is in sight, nothing is asked over it.
  quiet: boolean;
  onAnswered: () => void;
}) {
  const app = useApp();
  const appRef = useRef(app);
  appRef.current = app;
  const elsRef = useRef(els);
  elsRef.current = els;
  const pending = app.guide?.ask === true;
  const [page] = useState(() => `p${Math.random().toString(36).slice(2, 12)}`);
  const [up, setUp] = useState(false);
  const [answered, setAnswered] = useState(false);

  useEffect(() => {
    if (!pending || answered || up || quiet) return;
    let alive = true;
    let busy = false;
    let calmSince: number | null = null;
    let retryAt = 0;
    const look = async () => {
      const a = appRef.current;
      if (busy || Date.now() < retryAt || !a.session.canWrite || a.sync.offline) return;
      if (
        document.visibilityState === 'hidden' ||
        elsRef.current() === null ||
        blockedBy(document, Date.now(), null) !== null
      ) {
        calmSince = null;
        return;
      }
      calmSince ??= Date.now();
      if (Date.now() - calmSince < CALM_MS) return;
      calmSince = null;
      busy = true;
      const claim = await postGuideQuestionClaim(page).catch(() => undefined);
      busy = false;
      if (!claim?.claimed) retryAt = Date.now() + AGAIN_MS;
      else if (alive) setUp(true);
      else void postGuideQuestionRelease(page).catch(() => undefined);
    };
    const timer = setInterval(() => void look(), LOOK_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [pending, answered, up, quiet, page]);

  // While it stands the page keeps saying it has it; a page out of sight lets another take it, and
  // then this one puts its box away.
  useEffect(() => {
    if (!up) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      postGuideQuestionClaim(page).then(
        (claim) => {
          if (!claim.claimed) setUp(false);
        },
        () => undefined,
      );
    }, GUIDE_RESERVE_MS / 3);
    return () => clearInterval(timer);
  }, [up, page]);

  // Answered on another page, or with the switch: nothing left to ask.
  useEffect(() => {
    if (!pending) {
      setUp(false);
      setAnswered(false);
    }
  }, [pending]);

  if (!up) return null;

  const closed = (why: Closing) => {
    setUp(false);
    if (why === 'gone') {
      void postGuideQuestionRelease(page).catch(() => undefined);
      return;
    }
    setAnswered(true);
    onAnswered();
    const on = why === 'on' ? true : why === 'turnoff' ? false : undefined;
    void postGuideAnswer(on).catch(() => setAnswered(false));
    if (why === 'see') appRef.current.go({ view: 'guide' });
  };

  const phone = app.phone;
  return (
    <GuideStage phone={phone} els={() => elsRef.current()} onClose={closed}>
      {({ close, titleId, bodyId, pointsId }) => (
        <>
          <div className="gd-head" data-part="0">
            <GuideMark />
            <h2 className="gd-title" id={titleId}>
              {t('guide.question.title')}
            </h2>
            <button
              type="button"
              className="gd-x"
              aria-label={t('guide.question.close')}
              onClick={() => close('escape')}
            >
              <Icon name="close" />
            </button>
          </div>
          <p className="gd-body" id={bodyId} data-part="1">
            {t('guide.question.body')}
          </p>
          <p className="gd-sr" id={pointsId}>
            {t('guide.points')}: {t(phone ? 'guide.question.pointsPhone' : 'guide.question.points')}
            .
          </p>
          <div className="gd-acts gd-two" data-part="2">
            <Button variant="quiet" onClick={() => close('on')}>
              {t('guide.question.on')}
            </Button>
            <Button variant="quiet" onClick={() => close('turnoff')}>
              {t('guide.question.off')}
            </Button>
          </div>
          <p className="gd-where" data-part="3">
            {t(phone ? 'guide.question.wherePhone' : 'guide.question.where')}{' '}
            <button type="button" className="gd-link" onClick={() => close('see')}>
              {t('guide.question.see')}
            </button>
          </p>
          <p className="gd-where" data-part="3">
            {t('guide.question.closing')}
          </p>
        </>
      )}
    </GuideStage>
  );
}
