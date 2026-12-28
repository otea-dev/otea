import { lazy, Suspense, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { PageSection } from '../components/PageSection.tsx';
import { focusSettings } from '../components/settings-focus.ts';
import { VersionLine } from '../components/VersionLine.tsx';
import { GuideSwitch } from '../guide/GuideSwitch.tsx';
import { isStandalone } from '../home-screen.ts';
import { t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { Seg } from '../kit/Seg.tsx';
import { NotifyGroup } from '../notify/NotifyGroup.tsx';
import { InstallHint, wantsInstallLine } from '../offline/InstallHint.tsx';
import { Invitation } from '../report/Invitation.tsx';
import { type ReviewDetail, reviewDetail, setReviewDetail } from '../review-detail.ts';
import { isMac } from '../version.ts';
import { QuickPrefs } from './Preferences.tsx';
import { prefsScope } from './prefs-model.ts';

// The diagrams' row draws with the canvas's own shapes: loaded with the page, not with the app.
const StylePreference = lazy(() =>
  import('../diagram-live/StylePreference.tsx').then((m) => ({ default: m.StylePreference })),
);
// Dictation's section comes with dictation's own chunk, not with the app's first load.
const VoiceSettings = lazy(() =>
  import('../voice/VoiceSettings.tsx').then((m) => ({ default: m.VoiceSettings })),
);

// The Preferences page (`#/preferences`): what is yours on this browser, as against the project's
// Settings. The pop at the rail's foot holds the quick three and leads here for the rest. Sections,
// each with its heading: Appearance (the same three as the pop), Notifications (which events,
// the quiet hours, each project), Window (the desktop app's own choices), the app's install (a
// phone in its browser), the session (the way to Settings › Phone, where this browser may connect
// a phone) and About (the server). Nothing here is the project's: it is not behind a session.
// How much of a review shows at first on this computer: everything where it was, or what changed in
// words and the pictures first with the technical lines folded (the phone is always the second).
function ReviewDetailChoice() {
  const [choice, setChoice] = useState<ReviewDetail>(reviewDetail);
  return (
    <>
      <Seg<ReviewDetail>
        well
        label={t('prefs.sec.review')}
        value={choice}
        options={[
          { value: 'full', label: t('prefs.review.full') },
          { value: 'plain', label: t('prefs.review.plain') },
        ]}
        onChange={(next) => {
          setReviewDetail(next);
          setChoice(next);
        }}
      />
      <p className="gnote">{t('prefs.review.note')}</p>
    </>
  );
}

export function PreferencesView({
  server = typeof window === 'undefined' ? '' : window.location.host,
}: {
  // The server this browser talks to (its host and port).
  server?: string;
}) {
  const app = useApp();
  const [standalone] = useState(
    () => typeof window !== 'undefined' && isStandalone(window.matchMedia, navigator),
  );
  return (
    <div className="page pj-settings prefs-page">
      <header className="head" data-enter="head">
        <div className="kicker">
          <b>{t('prefs.kicker')}</b> &nbsp;·&nbsp; {t(prefsScope({ phone: app.phone, standalone }))}
        </div>
        <h1 className="display">{t('prefs.title')}</h1>
        <p className="dek">{t('prefs.dek')}</p>
      </header>
      <div className="pj-body" data-enter="fade">
        <PageSection name={t('prefs.sec.appearance')}>
          <QuickPrefs whole />
        </PageSection>
        {app.phone ? null : (
          <PageSection name={t('prefs.sec.review')} stack>
            <ReviewDetailChoice />
          </PageSection>
        )}
        <PageSection name={t('prefs.sec.diagrams')} stack>
          <Suspense fallback={null}>
            <StylePreference />
          </Suspense>
        </PageSection>
        {/* The on-screen guides are the person's, not the project's: the switch, and the page that holds
            every moment of them. */}
        <PageSection name={t('guide.page.entry')} stack>
          <GuideSwitch />
          <button type="button" className="plink" onClick={() => app.go({ view: 'guide' })}>
            <Icon name="right" />
            {t('guide.page.read')}
          </button>
        </PageSection>
        <NotifyGroup />
        <PageSection name={t('voice.section')} stack>
          <Suspense fallback={null}>
            <VoiceSettings />
          </Suspense>
        </PageSection>
        {wantsInstallLine(app.phone) ? (
          <PageSection name={t('prefs.sec.app')} stack>
            <InstallHint />
          </PageSection>
        ) : null}
        {app.session.canManageDevices ? (
          <PageSection name={t('prefs.sec.session')} stack>
            <button
              type="button"
              className="plink"
              onClick={() => {
                focusSettings('phone');
                app.go({ view: 'settings' });
              }}
            >
              <Icon name="link" />
              {t('prefs.phone')}
            </button>
          </PageSection>
        ) : null}
        {app.phone ? null : (
          // The desk's keys, all in one place (the assistant's is the newest).
          <PageSection name={t('prefs.sec.keys')} stack>
            <dl className="about keys">
              <dt>Ctrl+J</dt>
              <dd>{t('prefs.key.ask')}</dd>
              <dt>{isMac() ? '⌘K' : 'Ctrl+K'}</dt>
              <dd>{t('prefs.key.search')}</dd>
              <dt>/</dt>
              <dd>{t('prefs.key.slash')}</dd>
              <dt>?</dt>
              <dd>{t('guide.page.keyOpen')}</dd>
              <dt>Ctrl+Enter</dt>
              <dd>{t('prefs.key.send')}</dd>
              <dt>Alt+Shift+Z</dt>
              <dd>{t('prefs.key.undo')}</dd>
              <dt>Esc</dt>
              <dd>{t('prefs.key.close')}</dd>
            </dl>
          </PageSection>
        )}
        <Invitation />
        <PageSection name={t('prefs.sec.about')} stack>
          <dl className="about">
            <dt>{t('prefs.server')}</dt>
            <dd>{server}</dd>
          </dl>
          <VersionLine />
        </PageSection>
      </div>
    </div>
  );
}
