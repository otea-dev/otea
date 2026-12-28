import { useState } from 'react';
import type { Mode } from '../../../src/app/turns-judge.ts';
import { postComputerFree, postComputerMode } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { PageSection } from '../components/PageSection.tsx';
import { agoLabel } from '../format.ts';
import { useWrite } from '../hooks.ts';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Seg } from '../kit/Seg.tsx';
import { syncedTime } from '../offline/OfflineBar.tsx';
import { Curve } from './Curve.tsx';
import {
  askedText,
  type ComputerOn,
  cardHolder,
  percentText,
  RESOURCES,
  type Resource,
  STALE_MS,
  sentenceOf,
  sizeText,
  splitText,
  totalText,
  type WaitingTurn,
  whyText,
} from './model.ts';
import { type ComputerRead, takeComputer, useComputer } from './store.ts';

// «Recursos del equipo» (#/computer): the mode, each resource with what agents and the rest use of it and
// its last 10 minutes, who works and who waits for room, and why. Read on the computer and on a
// paired phone, which may change the mode and free a turn left behind.

const NAMES = {
  cpu: 'computer.processor',
  ram: 'computer.memory',
  gpu: 'computer.card',
} as const;

function ResourceView({ view, resource }: { view: ComputerOn; resource: Resource }) {
  const share = view.now?.[resource] ?? null;
  const kept = resource === 'gpu' ? 0 : view.kept[resource];
  const name = t(NAMES[resource]);
  const size = sizeText(view, resource);
  return (
    <section className="pc-res" data-resource={resource} aria-label={name}>
      <span className="visually-hidden">{sentenceOf(name, share, kept)}</span>
      <div className="pc-res-head">
        <h3>{name}</h3>
        {size ? <span className="pc-size">{size}</span> : null}
      </div>
      <p className="pc-figures">
        <b className="pc-big" data-none={share ? undefined : ''} aria-hidden="true">
          {totalText(share)}
        </b>
        {share ? (
          <span className="pc-split" aria-hidden="true">
            {splitText(share)}
          </span>
        ) : null}
      </p>
      <Curve
        series={view.series}
        resource={resource}
        from={view.from}
        to={view.at}
        most={resource === 'gpu' ? undefined : view.agentsMost[resource]}
      />
    </section>
  );
}

function Row({
  turn,
  when,
  children,
  waiting = false,
}: {
  turn: ComputerOn['working'][number] | WaitingTurn;
  when: string;
  children?: React.ReactNode;
  waiting?: boolean;
}) {
  return (
    <li className="pc-turn" data-waiting={waiting ? '' : undefined}>
      <i className="pc-node" aria-hidden="true" />
      <div>
        <p className="pc-what">{turn.label}</p>
        <p className="pc-meta">
          <b>
            {turn.project ?? t(turn.elsewhere ? 'computer.otherProject' : 'computer.noProject')}
          </b>{' '}
          · {askedText(turn)} · {when}
        </p>
        {children}
      </div>
    </li>
  );
}

function Lists({ view, ago }: { view: ComputerOn; ago: (at: number) => string }) {
  const app = useApp();
  const write = useWrite();
  const [freeing, setFreeing] = useState<number>();
  const card = cardHolder(view);
  const holder = card.held ? (card.project ?? t('computer.anotherTask')) : null;
  return (
    <>
      <PageSection name={t('computer.working')} stack>
        {view.working.length === 0 ? (
          <p className="pc-empty">{t('computer.workingNone')}</p>
        ) : (
          <ul className="pc-turns">
            {view.working.map((turn) => (
              <Row key={turn.id} turn={turn} when={ago(turn.since)}>
                {turn.left ? (
                  <div className="pc-left">
                    <p>{t('computer.left')}</p>
                    {app.session.canWrite ? (
                      <>
                        <Button
                          size="sm"
                          disabled={write.busy}
                          aria-describedby={`pc-free-${turn.id}`}
                          onClick={() => {
                            setFreeing(turn.id);
                            write.run(async () => takeComputer(await postComputerFree(turn.id)));
                          }}
                        >
                          {t('computer.free')}
                        </Button>
                        <span className="pc-free-note" id={`pc-free-${turn.id}`}>
                          {t('computer.freeNote')}
                        </span>
                      </>
                    ) : null}
                    {write.error && freeing === turn.id ? (
                      <p className="pc-error" role="alert">
                        {write.error}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </Row>
            ))}
          </ul>
        )}
      </PageSection>
      <PageSection name={t('computer.waiting')} stack>
        {view.waiting.length === 0 ? (
          <p className="pc-empty">{t('computer.waitingNone')}</p>
        ) : (
          <ul className="pc-turns">
            {view.waiting.map((turn) => (
              <Row key={turn.id} turn={turn} when={ago(turn.since)} waiting>
                <p className="pc-why">{whyText(turn, view.mode, holder)}</p>
              </Row>
            ))}
          </ul>
        )}
      </PageSection>
    </>
  );
}

function On({ view, read }: { view: ComputerOn; read: ComputerRead }) {
  const app = useApp();
  const write = useWrite();
  // The tap shows at once, until the answer says what stands.
  const [asked, setAsked] = useState<Mode>();
  const mode = write.busy && asked ? asked : view.mode;
  // Times are the computer's: how long ago is counted from its clock, plus what has passed here.
  const passed = Math.max(0, read.now - read.at);
  const ago = (at: number) => agoLabel(new Date(at).toISOString(), view.at + passed);
  const stale = passed > STALE_MS;
  return (
    <>
      {stale ? (
        <p className="pc-notice" role="status">
          {t('computer.stale', { time: syncedTime(view.at, view.at + passed, language()) })}
        </p>
      ) : null}
      <div className="pc-mode">
        <Seg<Mode>
          well
          label={t('computer.mode')}
          value={mode}
          disabled={!app.session.canWrite}
          options={[
            { value: 'present', label: t('computer.mode.present') },
            { value: 'all', label: t('computer.mode.all') },
          ]}
          onChange={(next) => {
            if (next === mode) return;
            setAsked(next);
            write.run(async () => takeComputer(await postComputerMode(next)));
          }}
        />
        <p className="pc-mode-note">
          {t(mode === 'present' ? 'computer.mode.presentNote' : 'computer.mode.allNote')}
        </p>
        {write.error ? (
          <p className="pc-error" role="alert">
            {write.error}
          </p>
        ) : null}
      </div>
      <PageSection name={t('computer.usage')} sub={t('computer.usageSub')}>
        <div className="pc-usage" data-stale={stale ? '' : undefined}>
          {view.meterFailed ? <p className="pc-notice">{t('computer.meterFailed')}</p> : null}
          {RESOURCES.map((resource) => (
            <ResourceView key={resource} view={view} resource={resource} />
          ))}
          <p className="pc-axis" aria-hidden="true">
            <span>{t('computer.ago10')}</span>
            <span>{t('computer.now')}</span>
          </p>
          <ul className="pc-legend">
            <li data-key="agents">{t('computer.legend.agents')}</li>
            <li data-key="rest">{t('computer.legend.rest')}</li>
            {/* The dashed line is the limit, not the room kept above it. */}
            <li data-key="limit">{t('computer.legend.limit')}</li>
          </ul>
          {view.kept.cpu > 0 ? (
            <p className="visually-hidden">
              {t('computer.sentenceKept', { kept: percentText(view.kept.cpu) })}
            </p>
          ) : null}
        </div>
      </PageSection>
      <Lists view={view} ago={ago} />
    </>
  );
}

// The page, over what was read.
export function ComputerBody({ read }: { read: ComputerRead }) {
  const app = useApp();
  const { view } = read;
  if (!view) {
    return (
      <p className="pc-empty" role="status">
        {t(read.failed ? 'computer.unreached' : 'computer.loading')}
      </p>
    );
  }
  if (view.state === 'unreadable') {
    return (
      <p className="pc-notice" role="status">
        {t('computer.unreadable')}
      </p>
    );
  }
  if (view.state === 'off') {
    return (
      <div className="pc-off">
        <p className="pc-empty">
          {t('computer.off')} {t(app.phone ? 'computer.offPhone' : 'computer.offDesk')}
        </p>
        {app.phone || !app.session.canConfigure ? null : (
          <Button size="sm" onClick={() => app.go({ view: 'settings' })}>
            {t('computer.goSettings')}
          </Button>
        )}
      </div>
    );
  }
  return <On view={view} read={read} />;
}

export function ComputerPage() {
  const app = useApp();
  const read = useComputer(app.version);
  return (
    <div className="page pj-settings pc-page">
      <header className="head" data-enter="head">
        <div className="kicker">
          <b>{t('computer.kicker')}</b> &nbsp;·&nbsp; {t('computer.scope')}
        </div>
        <h1 className="display">{t('computer.title')}</h1>
        <p className="dek">{t('computer.dek')}</p>
      </header>
      <div className="pj-body" data-enter="fade">
        <ComputerBody read={read} />
      </div>
    </div>
  );
}
