import { type CSSProperties, useRef, useState } from 'react';
import type { AssistantLink, Permission } from '../../../../src/core/assistant-link.ts';
import { postLink, postLinkRetry, postLinkSet } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { type PlainKey, t } from '../../i18n/i18n.ts';
import type { Place } from '../../kit/pop/anchors.ts';
import { MenuItem, MenuNote, MenuRule } from '../../kit/pop/Menu.tsx';
import { Pop } from '../../kit/pop/Pop.tsx';
import { toast } from '../../kit/pop/toast.tsx';
import { failureParts } from '../../link-words.ts';

// What the message box offers where Otea holds the assistant: its model and effort, what it may do
// without asking, and, when it cannot answer, why and the ways out. Each menu lists only what its
// harness says it has.

const ICONS = {
  ask: 'M3 3.5h10v7H7.5L4.5 13v-2.5H3z',
  edits: 'M10.8 3l2.2 2.2-7.3 7.3-2.8.6.6-2.8zM9.3 4.5l2.2 2.2',
  auto: 'M8 2l5 1.8v3.9c0 3-2 5-5 6.3-3-1.3-5-3.3-5-6.3V3.8zM5.9 7.9l1.5 1.5 2.8-3',
  full: 'M8 2l5 1.8v3.9c0 3-2 5-5 6.3-3-1.3-5-3.3-5-6.3V3.8zM8 5.4v3M8 10.6v.1',
  chip: 'M4.5 4.5h7v7h-7zM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14',
} as const;

export function BoxIcon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="ic bx-ic" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function Chevron() {
  return (
    <svg className="bx-chev" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3.25 4.75 6 7.5l2.75-2.75" />
    </svg>
  );
}

const EFFORTS: Readonly<Record<string, PlainKey>> = {
  minimal: 'live.effort.minimal',
  low: 'live.effort.low',
  medium: 'live.effort.medium',
  high: 'live.effort.high',
  xhigh: 'live.effort.xhigh',
  max: 'live.effort.max',
};

// A harness's own effort, in words; one Otea has no word for stands as it says it.
export function effortName(effort: string): string {
  const key = EFFORTS[effort];
  return key ? t(key) : effort;
}

// Full access is set only on the computer's signed-in desk.
export const offered = (link: AssistantLink, canConfigure: boolean): Permission[] =>
  (link.permissions ?? []).filter((each) => each !== 'full' || canConfigure);

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Change = Partial<Pick<AssistantLink, 'model' | 'effort' | 'permission'>>;
// What is shown meanwhile, where an effort may be none.
type Choice = { [K in 'model' | 'effort' | 'permission']?: AssistantLink[K] | undefined };

// What is shown less what one refused change had put there, unless a later one put another.
function without(shown: Choice, sent: Choice, change: Change): Choice {
  const keys = new Set(Object.keys(change));
  // With a refused model, the effort it did not take comes back.
  if (keys.has('model')) keys.add('effort');
  return Object.fromEntries(
    Object.entries(shown).filter(
      ([key, value]) => !keys.has(key) || value !== sent[key as keyof Choice],
    ),
  );
}

// The connection with what was just chosen: shown before the server answers, whatever the page reads
// meanwhile, and then until the page's own reading moves.
export function useChoice(link: AssistantLink | undefined) {
  const now = useRef(link);
  now.current = link;
  const [chosen, setChosen] = useState<{ of: AssistantLink | 'sent' | undefined; choice: Choice }>({
    of: link,
    choice: {},
  });
  const sends = useRef(0);
  const choice = chosen.of === 'sent' || chosen.of === link ? chosen.choice : {};
  const set = (change: Change) => {
    const shown: Choice = { ...choice, ...change };
    // A model is never shown with an effort it does not take.
    const model = link?.models?.find((each) => each.id === change.model);
    const effort = shown.effort ?? link?.effort;
    if (model && effort && !model.efforts.includes(effort)) shown.effort = undefined;
    sends.current += 1;
    setChosen({ of: 'sent', choice: shown });
    // Shown until the last of those on their way is answered. One refused takes back only its own.
    const answered = (refused: boolean) => {
      sends.current -= 1;
      const last = sends.current === 0;
      setChosen((was) => ({
        of: last ? now.current : was.of,
        choice: refused ? without(was.choice, shown, change) : was.choice,
      }));
    };
    postLinkSet(change).then(
      () => answered(false),
      (error: unknown) => {
        answered(true);
        toast({ msg: t('live.set.failed', { message: said(error) }), fail: 'link-set' });
      },
    );
  };
  return { link: link && ({ ...link, ...choice } as AssistantLink), set };
}

export type BoxMenu = { kind: 'model' | 'permission'; anchor: HTMLElement };

const modelOf = (link: AssistantLink) => link.models?.find((each) => each.id === link.model);

// «Sonnet 5.6 Medio»: the model and its effort, as far as the harness says them.
export function modelWords(link: AssistantLink): { model: string; effort: string } {
  return {
    model: modelOf(link)?.name ?? t('live.model'),
    effort: link.effort ? effortName(link.effort) : '',
  };
}

export const permissionWords = (permission: Permission | undefined): string =>
  t(permission ? `live.perm.${permission}` : 'live.perm');

// The two buttons of the desk's box.
export function BoxButtons({
  link,
  menu,
  disabled,
  onMenu,
}: {
  link: AssistantLink;
  menu: BoxMenu | null;
  disabled: boolean;
  onMenu: (menu: BoxMenu | null) => void;
}) {
  const app = useApp();
  const press = (kind: BoxMenu['kind'], anchor: HTMLElement) =>
    onMenu(menu?.kind === kind ? null : { kind, anchor });
  const { model, effort } = modelWords(link);
  return (
    <>
      {link.models?.length ? (
        <button
          type="button"
          className="bx-b"
          aria-haspopup="dialog"
          aria-expanded={menu?.kind === 'model'}
          aria-label={t('live.model.button', { value: `${model} ${effort}`.trim() })}
          disabled={disabled}
          onClick={(event) => press('model', event.currentTarget)}
        >
          <b>{model}</b>
          {effort ? <span>{effort}</span> : null}
          <Chevron />
        </button>
      ) : null}
      {offered(link, app.session.canConfigure).length ? (
        <button
          type="button"
          className="bx-b"
          aria-haspopup="menu"
          aria-expanded={menu?.kind === 'permission'}
          aria-label={t('live.perm.button', { name: permissionWords(link.permission) })}
          disabled={disabled}
          onClick={(event) => press('permission', event.currentTarget)}
        >
          {link.permission ? <BoxIcon name={link.permission} /> : null}
          <span>{permissionWords(link.permission)}</span>
          <Chevron />
        </button>
      ) : null}
      {link.permissions?.length === 0 ? (
        <span className="bx-later">{t('live.perm.own')}</span>
      ) : null}
      {link.later ? <span className="bx-later">{t('live.perm.later')}</span> : null}
    </>
  );
}

export function BoxMenus({
  link,
  menu,
  place,
  onSet,
  onClose,
}: {
  link: AssistantLink;
  menu: BoxMenu | null;
  // Over the button pressed.
  place: Place;
  onSet: (change: Change) => void;
  onClose: () => void;
}) {
  const app = useApp();
  const efforts = modelOf(link)?.efforts ?? [];
  const at = efforts.indexOf(link.effort ?? '');
  return (
    <>
      <Pop
        open={menu?.kind === 'model'}
        anchor={menu?.anchor ?? null}
        edge="stem"
        place={place}
        role="dialog"
        label={t('live.model.menu')}
        className="bx-pop"
        onClose={onClose}
      >
        <div className="plabel" data-i="">
          <span>{t('live.model')}</span>
        </div>
        <div role="radiogroup" aria-label={t('live.model')}>
          {link.models?.map((model) => (
            // biome-ignore lint/a11y/useSemanticElements: a row of a menu that is the choice
            <button
              key={model.id}
              type="button"
              role="radio"
              aria-checked={model.id === link.model}
              className="mi bx-o"
              data-i=""
              onClick={() => onSet({ model: model.id })}
            >
              <span>
                <BoxIcon name="chip" />
                <b>{model.name}</b>
                {model.about ? <small>{model.about}</small> : null}
              </span>
            </button>
          ))}
        </div>
        {efforts.length > 0 ? (
          <>
            <div className="plabel" data-i="">
              <span>{t('live.effort')}</span>
            </div>
            <div
              className="bx-eff"
              role="radiogroup"
              aria-label={t('live.effort')}
              data-i=""
              style={{ '--at': at, '--n': efforts.length } as CSSProperties}
            >
              {at < 0 ? null : <i aria-hidden="true" />}
              {efforts.map((effort) => (
                // biome-ignore lint/a11y/useSemanticElements: a stop on the effort's lane
                <button
                  key={effort}
                  type="button"
                  role="radio"
                  aria-checked={effort === link.effort}
                  onClick={() => onSet({ effort })}
                >
                  {effortName(effort)}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </Pop>
      <Pop
        open={menu?.kind === 'permission'}
        anchor={menu?.anchor ?? null}
        edge="stem"
        place={place}
        role="menu"
        label={t('live.perm')}
        className="bx-pop"
        onClose={onClose}
      >
        {offered(link, app.session.canConfigure).map((each) => (
          <MenuItem
            key={each}
            className="bx-o"
            role="menuitemradio"
            aria-checked={each === link.permission}
            on={each === link.permission}
            onPick={() => onSet({ permission: each })}
          >
            <BoxIcon name={each} />
            <b>{permissionWords(each)}</b>
            {each === 'auto' ? <em>{t('live.perm.recommended')}</em> : null}
            <small>{t(`live.perm.${each}.about`)}</small>
          </MenuItem>
        ))}
        <MenuRule />
        <MenuNote>{t('live.perm.foot')}</MenuNote>
      </Pop>
    </>
  );
}

// Why it cannot answer, joined to the top of the box, with the ways out.
export function LinkFailureStrip({ link, waiting }: { link: AssistantLink; waiting: boolean }) {
  const app = useApp();
  const {
    what,
    kept,
    todo,
    said: quoted,
  } = failureParts(link.failure ?? { kind: 'ended' }, {
    name: link.harnessName ?? t('hablar.assistant'),
    waiting,
  });
  // Whether it asked about the agents that close with the program; it asks once.
  const [asking, setAsking] = useState(false);
  const run = (act: () => Promise<unknown>) => {
    act().catch((error: unknown) => {
      toast({ msg: t('live.fail.failed', { message: said(error) }), fail: 'link-retry' });
    });
  };
  const byHand = () => {
    if (link.workers && !asking) setAsking(true);
    else run(() => postLink({ mode: 'manual' }));
  };
  return (
    <div className="bx-fail" role="status">
      <i aria-hidden="true" />
      {asking ? (
        <p>
          <b>{t('live.fail.workers', { count: link.workers ?? 0 })}</b>
        </p>
      ) : (
        <p>
          <b>{what}</b> {kept} {todo}
          {quoted ? <q>{quoted}</q> : null}
        </p>
      )}
      <span className="bx-acts">
        {asking || !app.session.canWrite ? null : (
          <button
            key="retry"
            type="button"
            className="btn primary sm"
            onClick={() => run(postLinkRetry)}
          >
            {t('live.fail.retry')}
          </button>
        )}
        {app.session.canConfigure && !app.phone ? (
          <button key="hand" type="button" className="btn quiet sm" onClick={byHand}>
            {t('live.fail.byHand')}
          </button>
        ) : null}
        {asking ? (
          <button
            key="cancel"
            type="button"
            className="btn quiet sm"
            onClick={() => setAsking(false)}
          >
            {t('live.fail.cancel')}
          </button>
        ) : null}
      </span>
    </div>
  );
}
