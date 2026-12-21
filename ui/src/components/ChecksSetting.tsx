import { useState } from 'react';
import type { Accepted, Proposal } from '../../../src/app/checks.ts';
import type { ChecksSettings, FirstRun } from '../../../src/app/checks-settings.ts';
import {
  isResponsiveCheck,
  responsiveCheck,
  responsiveMode,
  WIDTH_LENS_PAGE,
} from '../../../src/core/width-lens.ts';
import { acceptChecks, declineChecks, fetchChecks, saveChecks } from '../api.ts';
import { type Connection, useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';

// Configuración › Checks: what Otea runs when an agent hands work in, in the words the person accepted.
// A proposal (an agent's, or Otea's own from the repository's files) is shown whole, each command
// exactly as it would run, with what it printed when it ran once, and is accepted exactly as seen or
// declined; the person may also write the checks themselves. Nothing here is an agent's to change
// (src/app/checks.ts): the routes behind it are the signed-in desk's alone.

// `when` and `timeout` are the person's words as much as the command: a manual check that is edited
// never turns into one Otea runs.
type Row = {
  name: string;
  run: string;
  when?: 'always' | 'manual' | undefined;
  timeout?: number | undefined;
};

const showWhen = (iso: string) => iso.slice(0, 10);

// A row as the check it is: its `when` as the config keeps it (none is «always»).
const entryOf = (row: Row) => ({
  run: row.run,
  ...(row.when === undefined ? {} : { when: row.when }),
});

// The words of a row that is no plain command: a check Otea does not run (it needs a page being
// served, a screen or a service), and the Responsive check of Width Lens above all.
function Aside({ row }: { row: Row }) {
  if (isResponsiveCheck(entryOf(row)))
    return (
      <p className="pj-hint ck-lens">
        {t('checks.manualTag')}. {t('checks.lensHint')}{' '}
        <a href={WIDTH_LENS_PAGE} target="_blank" rel="noreferrer">
          {t('checks.lensLink')}
        </a>
      </p>
    );
  return row.when === 'manual' ? <p className="pj-hint">{t('checks.manualTag')}</p> : null;
}

function Commands({ rows, setup }: { rows: readonly Row[]; setup?: string | undefined }) {
  return (
    <ul className="ck-list">
      {rows.map((row) => (
        <li key={row.name}>
          <span className="ck-name">
            {isResponsiveCheck(entryOf(row)) ? t('checks.lensName') : row.name}
          </span>
          <code className="pj-code ck-run">{row.run}</code>
          <Aside row={row} />
        </li>
      ))}
      {setup === undefined ? null : (
        <li>
          <span className="ck-name">{t('checks.setup')}</span>
          <code className="pj-code ck-run">{setup}</code>
        </li>
      )}
    </ul>
  );
}

// What Otea met the first time it ran what was accepted: told to the person, who accepted words they
// could not have run, and not only to the agent whose handoff it stopped.
function FirstRunLine({ run }: { run: FirstRun | undefined }) {
  if (!run) return null;
  const vars = { item: run.item, date: showWhen(run.at), name: run.failed?.name ?? '' };
  return run.failed ? (
    <div className="ck-first" data-first-run="failed">
      <p className="pj-hint">{t('checks.firstFailed', vars)}</p>
      <pre className="ck-printed">{run.failed.printed}</pre>
    </div>
  ) : (
    <p className="pj-hint" data-first-run="passed">
      {t('checks.firstPassed', vars)}
    </p>
  );
}

function Editor({
  repo,
  from,
  onDone,
  onSaved,
}: {
  repo: string;
  from: Accepted | undefined;
  onDone: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(
    from?.config.checks.map(({ name, run, when, timeout }) => ({ name, run, when, timeout })) ?? [
      { name: 'tests', run: '' },
    ],
  );
  const [setup, setSetup] = useState(from?.config.setup ?? '');
  const [busy, setBusy] = useState(false);
  const change = (at: number, patch: Partial<Row>) =>
    setRows(rows.map((row, i) => (i === at ? { ...row, ...patch } : row)));
  const save = () => {
    setBusy(true);
    const checks = rows
      .filter(({ run }) => run.trim() !== '')
      .map(({ name, run, when, timeout }) => ({
        name: name.trim() || 'check',
        run,
        ...(when === undefined || when === 'always' ? {} : { when }),
        ...(timeout === undefined ? {} : { timeout }),
      }));
    saveChecks(repo, {
      checks,
      ...(setup.trim() === '' ? {} : { setup }),
      ...(from?.config.env === undefined ? {} : { env: from.config.env }),
    }).then(
      () => {
        setBusy(false);
        onSaved();
        onDone();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'checks' });
      },
    );
  };
  return (
    <div className="ck-editor">
      {rows.map((row, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity until they are saved
        <div className="ck-row" key={at}>
          <input
            className="ck-in ck-in-name"
            aria-label={t('checks.nameLabel')}
            value={row.name}
            maxLength={40}
            onChange={(event) => change(at, { name: event.target.value })}
          />
          {/* A command of several lines stays as several lines: an input would join them. */}
          <textarea
            className="ck-in ck-in-run"
            aria-label={t('checks.runLabel')}
            value={row.run}
            rows={Math.min(8, row.run.split('\n').length)}
            maxLength={2000}
            spellCheck={false}
            onChange={(event) => change(at, { run: event.target.value })}
          />
          <Button
            size="sm"
            variant="quiet"
            onClick={() => setRows(rows.filter((_, i) => i !== at))}
          >
            {t('checks.remove')}
          </Button>
        </div>
      ))}
      <div className="ck-row">
        <Button size="sm" variant="quiet" onClick={() => setRows([...rows, { name: '', run: '' }])}>
          {t('checks.add')}
        </Button>
      </div>
      <label className="ck-label">
        <span className="pj-hint">{t('checks.setupHint')}</span>
        <textarea
          className="ck-in ck-in-run"
          aria-label={t('checks.setup')}
          value={setup}
          rows={Math.min(8, setup.split('\n').length)}
          maxLength={2000}
          spellCheck={false}
          onChange={(event) => setSetup(event.target.value)}
        />
      </label>
      <div className="ck-actions">
        <Button size="sm" variant="primary" disabled={busy} onClick={save}>
          {t('checks.save')}
        </Button>
        <Button size="sm" variant="quiet" disabled={busy} onClick={onDone}>
          {t('checks.cancel')}
        </Button>
      </div>
    </div>
  );
}

// «Only report» for the Responsive check in force: its command with `--fail-on none`, saved as the
// person's own words (a new version), everything else in the checks as it was.
function LensMode({ from, onSaved }: { from: Accepted; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const lens = from.config.checks.find((check) => isResponsiveCheck(check));
  if (!lens) return null;
  const informs = responsiveMode(lens) === 'inform';
  const flip = () => {
    setBusy(true);
    const checks = from.config.checks.map((check) =>
      check === lens ? { ...check, run: responsiveCheck(informs ? 'fail' : 'inform').run } : check,
    );
    saveChecks(from.repo, { ...from.config, checks }).then(
      () => {
        setBusy(false);
        onSaved();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'checks' });
      },
    );
  };
  return (
    <label className="ck-label ck-lens-mode">
      <input type="checkbox" checked={informs} disabled={busy} onChange={flip} />{' '}
      <span>{t('checks.lensInform')}</span>
    </label>
  );
}

function ProposalCard({ proposal, onAnswered }: { proposal: Proposal; onAnswered: () => void }) {
  const [busy, setBusy] = useState(false);
  const answer = (run: () => Promise<unknown>) => {
    setBusy(true);
    run().then(
      () => {
        setBusy(false);
        onAnswered();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'checks' });
      },
    );
  };
  const who = proposal.by.replace(/^[a-z]+:/, '');
  return (
    <article className="pj-path ck-proposal" data-proposal={proposal.id}>
      <h4 className="ck-head">
        {t(proposal.by.startsWith('otea:') ? 'checks.fromOtea' : 'checks.fromAgent', {
          who,
          repo: proposal.repo === '*' ? t('checks.everyRepo') : proposal.repo,
        })}
      </h4>
      {proposal.why ? <p className="pj-hint">{proposal.why}</p> : null}
      <Commands rows={proposal.config.checks} setup={proposal.config.setup} />
      {proposal.output ? (
        <details className="ck-output">
          <summary>{t('checks.printed')}</summary>
          <pre>{proposal.output}</pre>
        </details>
      ) : (
        // A proposal is words an agent wrote: nothing of it has run, and nothing does until you accept.
        <p className="pj-hint">{t('checks.notRun')}</p>
      )}
      <div className="ck-actions">
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          onClick={() => answer(() => acceptChecks(proposal.id, proposal.hash))}
        >
          {t('checks.accept')}
        </Button>
        <Button
          size="sm"
          variant="quiet"
          disabled={busy}
          onClick={() => answer(() => declineChecks(proposal.id))}
        >
          {t('checks.decline')}
        </Button>
      </div>
    </article>
  );
}

export function ChecksSetting({
  canWrite,
  version,
  connection,
}: {
  canWrite: boolean;
  version: number;
  connection: Connection;
}) {
  const [changes, setChanges] = useState(0);
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const loaded = useRemote(fetchChecks, version * 1000 + changes, connection);
  const reload = () => setChanges((count) => count + 1);
  if (loaded.status !== 'ready')
    return (
      <p
        className={
          loaded.status === 'failed' ? 'pane-message action-error' : 'pane-message t-small'
        }
      >
        {loaded.status === 'failed' ? loaded.message : t('common.loading')}
      </p>
    );
  const { runs, repos, inForce, proposals } = loaded.value;
  // Every repo may have checks of its own; with one repo, `*` and it are the same thing.
  const own = new Set(inForce.map(({ repo }) => repo.toLowerCase()));
  const without = (repos.length === 1 ? [repos[0] as string] : ['*', ...repos]).filter(
    (name) => !own.has(name.toLowerCase()),
  );
  return (
    <div className="ck-setting">
      <p className="pj-hint">{t(runs ? 'checks.textOtea' : 'checks.textAgent')}</p>
      {inForce.map((each) => (
        <article className="pj-path" key={each.repo}>
          <h4 className="ck-head">
            {t('checks.inForce', {
              repo: each.repo === '*' ? t('checks.everyRepo') : each.repo,
              version: each.version,
              by: each.by === 'human' ? t('checks.you') : each.by,
              date: showWhen(each.at),
            })}
          </h4>
          {editing === each.repo ? (
            <Editor
              repo={each.repo}
              from={each}
              onDone={() => setEditing(undefined)}
              onSaved={reload}
            />
          ) : (
            <>
              {each.config.checks.length === 0 ? (
                <p className="pj-hint">{t('checks.none')}</p>
              ) : (
                <Commands rows={each.config.checks} setup={each.config.setup} />
              )}
              <FirstRunLine run={loaded.value.firstRuns?.[each.hash]} />
              {canWrite ? <LensMode from={each} onSaved={reload} /> : null}
              {canWrite ? (
                <div className="ck-actions">
                  <Button size="sm" variant="quiet" onClick={() => setEditing(each.repo)}>
                    {t('checks.edit')}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </article>
      ))}
      {proposals.map((proposal) =>
        canWrite ? (
          <ProposalCard key={proposal.id} proposal={proposal} onAnswered={reload} />
        ) : (
          <article className="pj-path" key={proposal.id}>
            <h4 className="ck-head">{t('checks.atDesk')}</h4>
          </article>
        ),
      )}
      {canWrite
        ? without.map((name) =>
            editing === name ? (
              <article className="pj-path" key={`new:${name}`}>
                <h4 className="ck-head">
                  {t('checks.writeFor', { repo: name === '*' ? t('checks.everyRepo') : name })}
                </h4>
                <Editor
                  repo={name}
                  from={undefined}
                  onDone={() => setEditing(undefined)}
                  onSaved={reload}
                />
              </article>
            ) : (
              <div className="ck-actions" key={`write:${name}`}>
                <Button size="sm" variant="quiet" onClick={() => setEditing(name)}>
                  {t('checks.writeFor', { repo: name === '*' ? t('checks.everyRepo') : name })}
                </Button>
              </div>
            ),
          )
        : null}
      {inForce.length === 0 && proposals.length === 0 ? (
        <p className="pj-hint">{t('checks.nothing')}</p>
      ) : null}
    </div>
  );
}

export type { ChecksSettings };
