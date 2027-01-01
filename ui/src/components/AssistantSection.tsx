import { useEffect, useRef, useState } from 'react';
import {
  type AssistantLink,
  CONTRACT_STEPS,
  type HarnessCheck,
  type HarnessFound,
  type HarnessId,
  type LinkMode,
} from '../../../src/core/assistant-link.ts';
import {
  HarnessFailed,
  postLink,
  postLinkCheck,
  postLinkRetry,
  postLinkSet,
  setAssistantAgents,
} from '../api.ts';
import { useApp } from '../app/context.tsx';
import { useWrite } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button, Seg } from '../kit/index.ts';
import {
  cautionWords,
  changedWords,
  type LinkStateLine,
  linkStateLine,
  triedWords,
} from '../link-words.ts';
import { assistantUnknown } from '../listening.ts';
import { useSaved } from '../saved.ts';
import type { ProjectSettings } from '../types.ts';
import { AgentsMax } from './AgentsMax.tsx';
import { AccountLine, AssistantAccounts } from './AssistantAccounts.tsx';
import { HandSteps } from './ConnectSteps.tsx';
import { HarnessList } from './HarnessList.tsx';
import { useHarnesses } from './use-harnesses.ts';

type Mode = ProjectSettings['assistantAgents'];

// Configuración › Asistente: how it is connected (Otea starts it, or the person does by hand), and
// whether it may start agents. Without the signed-in desk it reads and changes nothing.
export function AssistantSection({
  mayStart,
  canWrite,
  onChanged,
}: {
  mayStart: Mode;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const app = useApp();
  return (
    <div className="link-section">
      <h3 className="pj-subhead">{t('link.sec.connection')}</h3>
      {app.assistantLink ? (
        <Connection link={app.assistantLink} canWrite={canWrite} />
      ) : app.assistant === undefined ? (
        <p className="t-small">{t('common.loading')}</p>
      ) : (
        <ByHand />
      )}
      {canWrite ? (
        <AssistantAccounts link={app.assistantLink} />
      ) : (
        <AccountLine link={app.assistantLink} />
      )}
      <h3 className="pj-subhead link-next">{t('link.sec.agents')}</h3>
      <Launches value={mayStart} canWrite={canWrite} onChanged={onChanged} />
    </div>
  );
}

function ByHand() {
  const app = useApp();
  return <HandSteps bare mode={app.assistant ? 'away' : 'first'} name={app.assistant?.name} />;
}

// Another way, or another agent, picked and not kept: what is connected stays as it is until the
// person saves it, and an agent is saved only once it was opened and answered.
type Draft = {
  to: { mode: LinkMode; harness?: HarnessId; command?: string };
  step: 'choose' | 'trying' | 'ready' | 'failed';
  check?: HarnessCheck;
  why?: string;
};

function Connection({ link: served, canWrite }: { link: AssistantLink; canWrite: boolean }) {
  const app = useApp();
  // What a press was answered, until the page's own reading moves.
  const [answer, setAnswer] = useState<{ from: AssistantLink; link: AssistantLink }>();
  const link = answer?.from === served ? answer.link : served;
  const [picking, setDraft] = useState<Draft>();
  // Only the last one picked says how it went.
  const last = useRef(0);
  const [command, setCommand] = useState('');
  const [tried, setTried] = useState<HarnessId>();
  const [checked, setChecked] = useState<HarnessCheck>();
  const [checks, setChecks] = useState(0);
  const [seeing, setSeeing] = useState(false);
  const write = useWrite();
  // A try takes minutes: it holds nothing else of the section.
  const trying = useWrite();
  const harnesses = useHarnesses(canWrite, checks);
  const now = link.mode === 'direct' ? link.harness : undefined;
  // Saved, here or from another page, it is no longer a draft. Another command may be the same agent's.
  const kept =
    picking?.to.mode === link.mode &&
    (link.mode === 'manual' || (picking.to.harness === now && now !== 'custom'));
  const over = kept || !!link.elsewhere;
  const draft = over ? undefined : picking;
  useEffect(() => {
    if (!over || !picking) return;
    last.current += 1;
    setDraft(undefined);
  }, [over, picking]);
  const way = draft?.to.mode ?? link.mode;
  // On unless the person switched it off (src/app/assistant-renewal.ts).
  const renews = link.renew !== false;
  const may = canWrite && !link.elsewhere;

  const drop = () => {
    last.current += 1;
    setDraft(undefined);
    write.clear();
  };
  const send = (to: Draft['to']) =>
    write.run(async () => {
      const answered = await postLink(to);
      if (answered.link) setAnswer({ from: served, link: answered.link });
      last.current += 1;
      setDraft(undefined);
      setSeeing(false);
    });
  // Opened apart, with no message sent: it costs nothing and touches nothing of the one connected.
  const consider = (harness: HarnessId, own?: string) => {
    const to: Draft['to'] = { mode: 'direct', harness, ...(own ? { command: own } : {}) };
    write.clear();
    last.current += 1;
    const mine = last.current;
    if (harness === 'custom' && !own) {
      setDraft({ to, step: 'choose' });
      return;
    }
    setDraft({ to, step: 'trying' });
    postLinkCheck(harness, 'quick', own).then(
      ({ check }) => {
        if (mine !== last.current) return;
        setDraft({ to, step: 'ready', check });
        setChecks((n) => n + 1);
      },
      (error) => {
        if (mine !== last.current) return;
        const name = nameOf(harness, own);
        const why =
          error instanceof HarnessFailed
            ? triedWords(error.failure, name)
            : error instanceof Error
              ? error.message
              : String(error);
        setDraft({ to, step: 'failed', why });
      },
    );
  };
  const switchTo = (mode: LinkMode) => {
    if (mode === way) return;
    // Whatever was being tried, or could not be saved, says nothing of this.
    last.current += 1;
    write.clear();
    if (mode === link.mode) drop();
    else if (mode === 'manual') setDraft({ to: { mode }, step: 'ready' });
    else if (link.harness && link.harness !== 'custom') consider(link.harness);
    else setDraft({ to: { mode }, step: 'choose' });
  };
  const pick = (harness: HarnessId) => {
    if (harness === now) drop();
    else if (harness !== draft?.to.harness) consider(harness);
  };
  // A command that is being corrected is one nobody tried.
  const typed = (text: string) => {
    setCommand(text);
    if (draft?.to.harness === 'custom' && draft.step !== 'choose') {
      last.current += 1;
      setDraft({ to: { mode: 'direct', harness: 'custom' }, step: 'choose' });
    }
  };

  // Without the signed-in desk the list of this computer is not read: the chosen one alone.
  const list: readonly HarnessFound[] =
    canWrite || !link.harness || link.harness === 'custom'
      ? harnesses.found
      : [
          {
            id: link.harness,
            name: link.harnessName ?? link.harness,
            installed: true,
            ...(link.version ? { version: link.version } : {}),
          },
        ];
  const nameOf = (id: HarnessId, own?: string) =>
    own ?? list.find((h) => h.id === id)?.name ?? t('link.custom.name');
  const chosen = list.find((h) => h.id === link.harness);
  const fresh =
    tried === link.harness && checked?.version === chosen?.version ? checked : undefined;
  const check = fresh ?? chosen?.check;
  const name = link.harnessName ?? chosen?.name ?? t('link.custom.name');
  const probing = trying.busy && tried === link.harness;
  const line =
    !draft && !assistantUnknown(app) && (link.elsewhere || now)
      ? linkStateLine(link, check, {
          name,
          probing,
          now: app.now,
          checkedWith: chosen?.checkedWith,
        })
      : null;
  const probe = () => {
    const harness = link.harness;
    if (!harness) return;
    setTried(harness);
    trying.run(async () => {
      try {
        const answered = await postLinkCheck(harness, 'full');
        setChecked(answered.check);
        setChecks((n) => n + 1);
        setSeeing(true);
      } catch (error) {
        if (error instanceof HarnessFailed) throw new Error(triedWords(error.failure, name));
        throw error;
      }
    });
  };
  const retry = () =>
    write.run(async () => {
      const answered = await postLinkRetry();
      if (answered.link) setAnswer({ from: served, link: answered.link });
    });
  const mayRetry = app.session.canWrite;
  // While it tries, the button stays and says so.
  const mayProbe =
    may && !!line && (probing || !['busy', 'signed-out', 'failed'].includes(line.kind));
  const unsaved = draft ? (
    <Unsaved
      draft={draft}
      name={draft.to.harness ? nameOf(draft.to.harness, draft.to.command) : ''}
      now={now ? name : undefined}
      // Leaving the direct way, or its agent, closes what that agent launched.
      closes={(now && link.workers) || 0}
      busy={write.busy}
      caution={cautionWords(
        list.find((h) => h.id === draft.to.harness),
        draft.to.harness,
      )}
      onSave={() => send(draft.to)}
      onAgain={() => draft.to.harness && consider(draft.to.harness, draft.to.command)}
      onDrop={drop}
    />
  ) : null;

  return (
    <>
      <Seg
        well
        className="link-way"
        label={t('link.way.aria')}
        value={way}
        disabled={!may || write.busy}
        options={[
          { value: 'direct', label: t('link.way.direct') },
          { value: 'manual', label: t('link.way.manual') },
        ]}
        onChange={switchTo}
      />
      <p className="pj-hint">
        {t(way === 'direct' ? 'link.way.direct.says' : 'link.way.manual.says')} {t('link.way.same')}
        {way === 'direct' ? ` ${t('link.reach')}` : null}
      </p>
      {way === 'direct' ? (
        <>
          {harnesses.error ? <p className="action-error t-small">{harnesses.error}</p> : null}
          <HarnessList
            harnesses={list}
            picked={draft ? draft.to.harness : link.harness}
            {...(draft ? { draft: draft.step, now } : {})}
            onPick={pick}
            command={command}
            onCommand={typed}
            onSubmitCommand={() => consider('custom', command.trim())}
            submitLabel={t('link.try')}
            disabled={!may || write.busy}
          />
        </>
      ) : draft ? null : (
        <ByHand />
      )}
      {unsaved}
      {write.error ? (
        <p className="action-error t-small" role="alert">
          {write.error}
        </p>
      ) : null}
      {line ? (
        <div className="link-state" data-kind={line.kind}>
          <i className="link-dot" aria-hidden="true" />
          <p aria-live="polite">
            <Said line={line} />
          </p>
          <span className="link-acts">
            {check && !probing && line.kind !== 'elsewhere' ? (
              <button
                type="button"
                className="link-more"
                aria-expanded={seeing}
                onClick={() => setSeeing((was) => !was)}
              >
                {seeing ? t('link.tested.hide') : t('link.tested.see')}
              </button>
            ) : null}
            {line.kind === 'signed-out' && mayRetry ? (
              <Button size="sm" disabled={write.busy} onClick={retry}>
                {t('link.signedIn')}
              </Button>
            ) : null}
            {(line.kind === 'failed' || line.kind === 'cannot') && may ? (
              <Button
                size="sm"
                variant="primary"
                disabled={write.busy}
                // It says what it does; with agents at work it says first that they close.
                onClick={() => (link.workers ? switchTo('manual') : send({ mode: 'manual' }))}
              >
                {t('link.toHand')}
              </Button>
            ) : null}
            {line.kind === 'failed' && mayRetry ? (
              <Button size="sm" disabled={write.busy} onClick={retry}>
                {t('link.retry')}
              </Button>
            ) : null}
            {mayProbe ? (
              <Button
                size="sm"
                disabled={write.busy || trying.busy}
                aria-describedby="link-cost"
                onClick={probe}
              >
                {probing
                  ? t('link.probe.busy')
                  : line.kind === 'cannot'
                    ? t('link.tryAgain')
                    : t('link.probe')}
              </Button>
            ) : null}
          </span>
          {mayProbe ? <small id="link-cost">{t('link.probe.cost')}</small> : null}
          {trying.error && tried === link.harness ? (
            <small className="action-error" role="alert">
              {trying.error}
            </small>
          ) : null}
        </div>
      ) : null}
      {line && seeing && check && !probing ? <Tested check={check} /> : null}
      {link.mode === 'direct' && link.chosen && !draft ? (
        <button
          type="button"
          role="switch"
          data-renew=""
          aria-checked={renews}
          className="ntog link-renew"
          disabled={!may || write.busy}
          onClick={() =>
            write.run(async () => {
              const answered = await postLinkSet({ renew: !renews });
              if (answered.link) setAnswer({ from: served, link: answered.link });
            })
          }
        >
          <span className="nsw" aria-hidden="true" />
          <span className="ntx">
            {t('link.renew')}
            <small>{t(renews ? 'link.renew.on' : 'link.renew.off')}</small>
          </span>
        </button>
      ) : null}
    </>
  );
}

// How the one picked did, and that nothing changed yet: said where the state of the connected one is.
function Unsaved({
  draft: { to, step, check, why },
  name,
  now,
  closes,
  busy,
  caution,
  onSave,
  onAgain,
  onDrop,
}: {
  draft: Draft;
  name: string;
  // The one connected; none when it is connected by hand.
  now: string | undefined;
  closes: number;
  busy: boolean;
  caution: string | null;
  onSave: () => void;
  onAgain: () => void;
  onDrop: () => void;
}) {
  const lacks = check ? changedWords(check, name) : null;
  const said =
    busy && to.harness
      ? t('link.state.starting', { name })
      : step === 'trying'
        ? t('link.draft.trying', { name })
        : step === 'failed'
          ? why
          : step === 'choose'
            ? t(to.harness ? 'link.draft.command' : 'link.draft.choose')
            : to.mode === 'manual'
              ? t('link.draft.manual')
              : (lacks ?? t('link.draft.ok', { name }));
  const saves = step === 'trying' || step === 'ready';
  return (
    <div className="link-state" data-kind="draft" data-step={step}>
      <i className="link-dot" aria-hidden="true" />
      <p aria-live="polite">
        <span key={busy ? 'saving' : step} className="link-draft">
          {said}
          {step === 'ready' && closes && !busy
            ? ` ${t('link.closes', { count: closes, name: now ?? '' })}`
            : null}
        </span>
      </p>
      <span className="link-acts">
        {step === 'failed' ? (
          <Button size="sm" onClick={onAgain}>
            {t('link.tryAgain')}
          </Button>
        ) : saves ? (
          <Button size="sm" variant="primary" disabled={busy || step !== 'ready'} onClick={onSave}>
            {t('link.save')}
          </Button>
        ) : null}
        <Button size="sm" variant="quiet" disabled={busy} onClick={onDrop}>
          {t('common.cancel')}
        </Button>
      </span>
      {caution && step === 'ready' && !busy ? (
        <small className="link-caution">{caution}</small>
      ) : null}
      {busy ? null : (
        <small>
          {now
            ? t(saves ? 'link.draft.keep' : 'link.draft.still', { name: now })
            : t(saves ? 'link.draft.keepHand' : 'link.draft.stillHand')}
        </small>
      )}
    </div>
  );
}

// What went wrong stands out in its first sentence; what is well is said in one voice.
function Said({ line }: { line: LinkStateLine }) {
  const end = line.text.indexOf('. ');
  if (end < 0 || ['ok', 'busy', 'elsewhere', 'untested'].includes(line.kind)) return line.text;
  return (
    <>
      <strong>{line.text.slice(0, end + 1)}</strong>
      {line.text.slice(end + 1)}
    </>
  );
}

// Each step of the last check, in the person's words.
function Tested({ check }: { check: HarnessCheck }) {
  const results = new Map(check.steps.map((s) => [s.step, s.result]));
  return (
    <ul className="link-tested" aria-label={t('link.tested.aria')}>
      {CONTRACT_STEPS.map((step) => {
        const result = results.get(step);
        return result ? (
          <li key={step} data-result={result}>
            <i aria-hidden="true" />
            {t(`link.step.${step}`)}
            <span className="visually-hidden">: {t(`link.result.${result}`)}</span>
          </li>
        ) : null;
      })}
    </ul>
  );
}

const MODES = ['yes', 'ask', 'no'] as const;

function Launches({
  value,
  canWrite,
  onChanged,
}: {
  value: Mode;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const app = useApp();
  const [shown, save] = useSaved(value);
  const write = useWrite(onChanged);
  const choose = (mode: Mode) => {
    if (mode === shown) return;
    write.run(async () => {
      await setAssistantAgents(mode);
      save(mode);
    });
  };
  return (
    <>
      <div className="link-launch">
        <Seg
          well
          className="link-way"
          label={t('assistantAgents.aria')}
          value={shown}
          disabled={!canWrite || write.busy}
          options={MODES.map((mode) => ({ value: mode, label: t(`assistantAgents.${mode}`) }))}
          onChange={choose}
        />
        {/* The maximum holds back a claim whoever starts agents: one that applies stays in reach. */}
        {app.agentsLimit && (shown !== 'no' || app.agentsLimit.max !== null) ? (
          <AgentsMax max={app.agentsLimit.max} canChange={canWrite} />
        ) : null}
      </div>
      <p className="pj-hint">{t(`assistantAgents.${shown}.says`)}</p>
      {/* A text already pasted keeps what it was told; a held session reads it anew. */}
      {app.assistantLink?.mode === 'direct' ? null : (
        <p className="pj-hint">{t('assistantAgents.forNext')}</p>
      )}
      {write.error ? (
        <p className="action-error t-small" role="alert">
          {write.error}
        </p>
      ) : null}
    </>
  );
}
