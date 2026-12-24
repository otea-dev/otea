import { type ReactNode, useEffect, useState } from 'react';
import { fetchProjectLanguage, postProjectLanguage } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { type Ground, groundPref, setGround } from '../ground.ts';
import { isStandalone } from '../home-screen.ts';
import {
  browserLanguage,
  chooseLanguageSetting,
  type Language,
  type LanguageChoice,
  languageChoice,
  t,
  tx,
  useLanguage,
} from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Buddy, Chevron } from '../kit/Marks.tsx';
import { anchorAbove } from '../kit/pop/anchors.ts';
import { Pop } from '../kit/pop/Pop.tsx';
import { Seg } from '../kit/Seg.tsx';
import { Swap } from '../kit/Swap.tsx';
import { type MotionPref, motionPref, setMotionPref } from '../motion/reduced.ts';
import type { ThemeChoice } from '../theme.ts';
import { loadChoice, switchChoice } from '../theme-dom.ts';
import { motionNote, prefsScope } from './prefs-model.ts';
import { shellUi, useShellUi } from './shell-ui.ts';
import { useMedia } from './use-media.ts';

// Preferences (SPEC §7.3, mock:778-794, 3395-3421): what belongs to this browser, in two places. The
// quick ones are a Pop on the bottom edge, 420 wide, rising from the button at the rail's foot (its
// line leads from the button's centre), left aligned with the rail; on a phone the same pop pinned
// 12 px from the sides and the bottom: theme (the feathered circle), motion (with its note that
// swaps in place) and language (only the interface is translated), then the way to the rest. The
// rest is the Preferences page (PreferencesView): the same three and the ground, then notifications (Avisos),
// the window of the desktop app, the app's install, the session and the server. The handoff is
// not a choice: it always folds (Plegar).

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pgroup" data-i="">
      <span className="gl">{label}</span>
      <div className="gb">{children}</div>
    </div>
  );
}

const REDUCE = '(prefers-reduced-motion: reduce)';

function MotionNoteText({ pref, systemReduced }: { pref: MotionPref; systemReduced: boolean }) {
  const note = motionNote(pref, systemReduced);
  if (note === 'system-full' || note === 'system-reduced') {
    return tx('prefs.motionNoteSystem', {
      state: <b>{t(note === 'system-full' ? 'prefs.nowFull' : 'prefs.nowReduced')}</b>,
    });
  }
  return note === 'full'
    ? tx('prefs.fullNote', { label: <b>{t('prefs.fullLabel')}</b> })
    : tx('prefs.reducedNote', { label: <b>{t('prefs.reducedLabel')}</b> });
}

const LANG_NAME = { en: 'prefs.langEn', es: 'prefs.langEs' } as const;

// The language the project's assistant speaks is the project's, never the screen's: the person who
// switched the screen to English found the assistant still answering in Spanish with nothing to say
// why (D-cd793f). Said here, where the screen's language is chosen, with a tap to bring the project
// to the screen's language, which only the browser that configures the project offers.
function ProjectLanguage() {
  const app = useApp();
  const screen = useLanguage();
  const [lang, setLang] = useState<Language | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchProjectLanguage(controller.signal).then(
      (read) => setLang(read),
      () => undefined,
    );
    return () => controller.abort();
  }, []);
  if (lang === null) return null;
  const change = () =>
    postProjectLanguage(screen).then(
      (now) => {
        setFailed(null);
        setLang(now);
      },
      (error: unknown) => setFailed(error instanceof Error ? error.message : String(error)),
    );
  return (
    <>
      <p className="gnote">{t('prefs.projectLang', { lang: t(LANG_NAME[lang]) })}</p>
      {lang !== screen && app.session.canConfigure ? (
        <Button size="sm" variant="quiet" onClick={change}>
          {t('prefs.projectLangChange', { lang: t(LANG_NAME[screen]) })}
        </Button>
      ) : null}
      {failed === null ? null : (
        <p className="gnote" role="alert">
          {t('prefs.projectLangFailed', { message: failed })}
        </p>
      )}
    </>
  );
}

// Dotted or plain: the ground behind the words, for who reads better with nothing there.
function GroundChoice() {
  const [ground, set] = useState<Ground>(groundPref);
  return (
    <Group label={t('prefs.ground')}>
      <Seg<Ground>
        well
        label={t('prefs.ground')}
        value={ground}
        options={[
          { value: 'dotted', label: t('prefs.groundDotted') },
          { value: 'plain', label: t('prefs.groundPlain') },
        ]}
        onChange={(next) => {
          setGround(next);
          set(next);
        }}
      />
      <p className="gnote">{t('prefs.groundNote')}</p>
    </Group>
  );
}

// The three quick choices, as the pop and the page both show them: each a segment and what it
// does. Each reads and writes its own store, so either place is always right.
// `whole`: the page's, which has the ground too.
export function QuickPrefs({ whole = false }: { whole?: boolean }) {
  const systemReduced = useMedia(REDUCE);
  const [theme, setTheme] = useState<ThemeChoice>(loadChoice);
  const [motion, setMotion] = useState<MotionPref>(motionPref);
  const [lang, setLang] = useState<LanguageChoice>(languageChoice);
  return (
    <>
      <Group label={t('prefs.theme')}>
        <Seg<ThemeChoice>
          well
          label={t('prefs.theme')}
          value={theme}
          options={[
            { value: 'system', label: t('prefs.system'), icon: <Icon name="sys" /> },
            { value: 'light', label: t('prefs.light'), icon: <Icon name="sun" /> },
            { value: 'dark', label: t('prefs.dark'), icon: <Icon name="moon" /> },
          ]}
          onChange={(next, button) => {
            if (next !== theme && switchChoice(theme, next, button)) setTheme(next);
          }}
        />
      </Group>
      {whole ? <GroundChoice /> : null}
      <Group label={t('prefs.motion')}>
        <Seg<MotionPref>
          well
          label={t('prefs.motion')}
          value={motion}
          options={[
            { value: 'system', label: t('prefs.system') },
            { value: 'full', label: t('prefs.motionFull') },
            { value: 'reduced', label: t('prefs.motionReduced') },
          ]}
          onChange={(next) => {
            setMotionPref(next);
            setMotion(next);
          }}
        />
        <Swap
          k={motionNote(motion, systemReduced)}
          as="p"
          className="gnote"
          dy={3}
          outT={220}
          inT={300}
        >
          <MotionNoteText pref={motion} systemReduced={systemReduced} />
        </Swap>
      </Group>
      <Group label={t('prefs.language')}>
        <Seg<LanguageChoice>
          well
          label={t('prefs.language')}
          value={lang}
          options={[
            { value: 'auto', label: t('prefs.auto', { code: browserLanguage().toUpperCase() }) },
            { value: 'en', label: <span lang="en">{t('prefs.english')}</span> },
            { value: 'es', label: <span lang="es">{t('prefs.spanish')}</span> },
          ]}
          onChange={(next) => {
            if (next === lang) return;
            setLang(next);
            chooseLanguageSetting(next);
          }}
        />
        <p className="gnote">
          {tx('prefs.translated', { only: <b>{t('prefs.onlyInterface')}</b> })}
        </p>
        <ProjectLanguage />
      </Group>
    </>
  );
}

type PrefsBodyProps = {
  // Leads to the Preferences page (the rest of the choices); the panel closes on the way.
  onMore: () => void;
};

export function PrefsBody({ onMore }: PrefsBodyProps) {
  const app = useApp();
  const [standalone] = useState(
    () => typeof window !== 'undefined' && isStandalone(window.matchMedia, navigator),
  );
  return (
    <>
      <div className="phead" data-i="">
        <Buddy size={20} />
        <span>
          <b>{t('prefs.title')}</b>
          <small>{t(prefsScope({ phone: app.phone, standalone }))}</small>
        </span>
      </div>
      <QuickPrefs />
      <div className="pmore" data-i="">
        <button type="button" className="plink" onClick={onMore}>
          {t('prefs.all')}
          <Icon name="chevron" />
        </button>
      </div>
    </>
  );
}

// The button at the rail's foot (mock:1436, 192-197): you, "Preferencias", an up-chevron that turns
// while it is open; you in your blue then. The pop it opens lives in #layer, so the phone's nav
// sheet can open it too (shellUi.prefs).
export function PrefsButton() {
  const app = useApp();
  const ui = useShellUi();
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const phone = app.phone;
  const close = () => shellUi.set({ prefs: false });
  const place = (el: HTMLElement) => {
    if (phone || !btn) {
      Object.assign(el.style, {
        left: '12px',
        right: '12px',
        top: 'auto',
        bottom: '12px',
        width: 'auto',
      });
      return;
    }
    // Held by its foot above the button, so a group that fills in after it opens (Avisos) grows
    // upward; past the room above the button, it scrolls.
    const rail = btn.closest('.rail')?.getBoundingClientRect();
    anchorAbove(btn, rail?.left)(el);
    const r = btn.getBoundingClientRect();
    el.style.top = 'auto';
    el.style.bottom = `${window.innerHeight - r.top + 8}px`;
    el.style.setProperty('--prefs-max', `${Math.max(240, r.top - 8 - 16)}px`);
  };
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className="prefs-btn"
        data-guide="prefs"
        aria-expanded={ui.prefs}
        aria-haspopup="dialog"
        aria-current={app.route.view === 'preferences' ? 'page' : undefined}
        data-tip={t('nav.prefs')}
        onClick={() => shellUi.set({ prefs: !ui.prefs })}
      >
        <Buddy />
        <span className="lb">{t('nav.prefs')}</span>
        <Chevron up />
      </button>
      <Pop
        open={ui.prefs}
        anchor={phone ? null : btn}
        edge="bottom"
        place={place}
        role="dialog"
        label={t('prefs.title')}
        className="prefs"
        onClose={close}
      >
        <PrefsBody
          onMore={() => {
            close();
            app.go({ view: 'preferences' });
          }}
        />
      </Pop>
    </>
  );
}
