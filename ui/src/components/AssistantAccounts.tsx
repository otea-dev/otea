import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { againWords, tasksWords, waitWords } from '../../../src/core/account-words.ts';
import type {
  AccountInfo,
  AssistantAccounts as Accounts,
  AssistantLink,
  AtWork,
  Waiting,
} from '../../../src/core/assistant-link.ts';
import {
  fetchAccounts,
  postAccount,
  postAccountAdd,
  postAccountRemove,
  postGuideSeen,
} from '../api.ts';
import { useApp } from '../app/context.tsx';
import { agoText } from '../derive/when.ts';
import { useRemote, useWrite } from '../hooks.ts';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import { windowName } from '../quota.ts';
import { CopyCommand } from './CopyCommand.tsx';

// Configuración › Asistente: the accounts of Claude Code on this computer, and which one this
// project's assistant uses. Only the signed-in desk reads or changes them. What it says is what the
// server answered: who the program says is signed in, the quota as last read and when, and never a
// guess where either is not known. The sign-in is the program's own, in a terminal.

// How often the list is read again while it waits for a sign-in made in a terminal.
const SIGN_IN_MS = 5_000;
const SIGN_IN_FOR_MS = 3 * 60_000;

const signInCommand = (name: string) => `otea accounts sign-in ${name}`;

// On a phone, or with no session at this computer: which account runs, and nothing to change.
export function AccountLine({ link }: { link: AssistantLink | undefined }) {
  const account = link?.mode === 'direct' ? link.account : undefined;
  if (!account) return null;
  const { name, next, running, again, agents = 0, for: waitsFor = 'tasks' } = account;
  // The words the desk uses: «works in it» only of a program that runs there.
  const said =
    link?.state === 'failed'
      ? link.failure?.kind === 'account'
        ? 'link.acct.phoneCannot'
        : 'link.acct.phoneChosen'
      : running
        ? 'link.acct.phone'
        : link?.state === 'starting'
          ? 'link.acct.phoneStarting'
          : 'link.acct.phoneWillUse';
  return (
    <p className="pj-hint">
      {t(said, { name })}
      {next || again
        ? ` ${again ? againWords(language()) : t('link.acct.phoneNext', { next: next as string })} ${waitWords({ ...account, agents, for: waitsFor }, language(), next ?? name)}`
        : null}
    </p>
  );
}

export function AssistantAccounts({ link }: { link: AssistantLink | undefined }) {
  const app = useApp();
  const [tick, setTick] = useState(0);
  const again = useCallback(() => setTick((n) => n + 1), []);
  // What a change of the connection or of the account says is read again.
  const seen = JSON.stringify([link?.account, link?.state, link?.failure?.at, link?.mode]);
  const [known, setKnown] = useState(seen);
  if (known !== seen) {
    setKnown(seen);
    setTick((n) => n + 1);
  }
  // The one being signed in, asked of its program again at each read.
  const asking = useRef<string>(undefined);
  const load = useCallback((signal: AbortSignal) => fetchAccounts(signal, asking.current), []);
  const remote = useRemote(load, app.version + tick, 'live');
  const data =
    remote.status === 'ready' && Array.isArray(remote.value.accounts) ? remote.value : undefined;

  const [adding, setAdding] = useState(false);
  const [signing, setSigning] = useState<Signing>();
  const signed = signing && data?.accounts.find((a) => a.name === signing.name)?.signedIn;
  // Signed in meanwhile: the command has done what it was for.
  if (signing && signed === true && signing.was !== true) setSigning(undefined);
  const waiting = signing?.name;
  asking.current = waiting;
  // Read often only for a while, and never behind a page nobody sees: each read starts a program.
  useEffect(() => {
    if (!waiting) return;
    const until = Date.now() + SIGN_IN_FOR_MS;
    const timer = setInterval(() => {
      if (Date.now() >= until) clearInterval(timer);
      else if (document.visibilityState !== 'hidden') again();
    }, SIGN_IN_MS);
    return () => clearInterval(timer);
  }, [waiting, again]);
  useEffect(() => {
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [again]);

  const addButton = useRef<HTMLButtonElement>(null);
  const closeAdd = () => {
    setAdding(false);
    queueMicrotask(() => addButton.current?.focus());
  };

  if (remote.status === 'failed' && !data)
    return (
      <p className="action-error t-small" role="alert">
        {remote.message}
      </p>
    );
  if (!data) return null;
  const added = data.accounts.length > 1;
  const offers = data.available && !data.macos;
  if (!added && !offers) return null;

  const form = adding ? (
    <AddAccount
      onCancel={closeAdd}
      onAdded={(name) => {
        setAdding(false);
        again();
        setSigning({ name, was: false });
      }}
    />
  ) : null;

  return (
    <div className="acct">
      {added ? (
        <>
          <h3 className="pj-subhead link-next">{t('link.acct.title')}</h3>
          {adding ? null : <p className="pj-hint acct-same">{t('link.acct.same')}</p>}
          <List
            data={data}
            link={link}
            signing={signing}
            setSigning={setSigning}
            again={again}
            toAdd={() => addButton.current?.focus()}
          />
        </>
      ) : signing ? (
        <SignIn
          name={signing.name}
          // Only where its sign-in was read is it said that it will show.
          checked={data.accounts.some((a) => a.name === signing.name && a.signedIn !== undefined)}
          onClose={() => setSigning(undefined)}
        />
      ) : null}
      {form ??
        (offers ? (
          <button
            type="button"
            ref={addButton}
            className="link-more acct-add"
            onClick={() => setAdding(true)}
          >
            {t('link.acct.add')}
          </button>
        ) : data.macos ? (
          <p className="pj-hint">{t('link.acct.mac')}</p>
        ) : null)}
    </div>
  );
}

type Signing = { name: string; was: boolean | undefined } | undefined;

// What is being asked of one account, under its row.
type Ask = { name: string; kind: 'use' | 'remove' } | undefined;

function List({
  data,
  link,
  signing,
  setSigning,
  again,
  toAdd,
}: {
  data: Accounts;
  link: AssistantLink | undefined;
  signing: Signing;
  setSigning: (signing: Signing) => void;
  again: () => void;
  toAdd: () => void;
}) {
  const app = useApp();
  const [ask, setAsk] = useState<Ask>();
  const write = useWrite();
  // The one whose refusal is shown.
  const [refused, setRefused] = useState<string>();
  // Only what Otea opens itself is run in an account.
  const usable = link?.mode === 'direct' && link.harness === 'claude' && !link.elsewhere;
  const rows = useRef<HTMLUListElement>(null);
  // What was pressed goes with the change: the focus is put on a row, never left to the page.
  const land = (name: string | undefined) => {
    const row = rows.current?.querySelector<HTMLElement>(`[data-account="${name}"] .acct-name`);
    if (row) row.focus();
    else toAdd();
  };
  const act = (name: string, write_: () => Promise<unknown>, done?: () => void) => {
    setRefused(name);
    write.run(async () => {
      await write_();
      setAsk(undefined);
      done?.();
      again();
    });
  };
  const choose = (name: string, endAgents?: number | 'all') =>
    act(
      name,
      async () => {
        await postAccount(name, endAgents);
        // Chosen once: the guide has nothing left to say of it.
        if (app.guide?.seen.every((s) => s.id !== 'accounts'))
          void postGuideSeen('accounts', 'known').catch(() => undefined);
      },
      () => land(name),
    );
  const remove = (name: string) => {
    // The row after it, else the one before; with no other added account, the way to add one.
    const others = data.accounts.map((a) => a.name);
    const at = others.indexOf(name);
    const next = others.length > 2 ? (others[at + 1] ?? others[at - 1]) : undefined;
    act(
      name,
      () => postAccountRemove(name),
      () => land(next),
    );
  };

  // What opens or changes under a row, for a screen reader: one region that is there before its
  // words.
  const spoken =
    ask?.kind === 'use'
      ? changeWords(data, ask.name)
      : ask?.kind === 'remove'
        ? removeWords(data, link, ask.name)
        : signing
          ? t('link.acct.signSteps')
          : usable && data.waiting
            ? waitingWords(data, data.waiting)
            : '';

  const list = (
    <ul className="link-list acct-list" data-guide="accounts" ref={rows}>
      {data.accounts.map((account) => {
        const { name } = account;
        const chosen = usable && data.chosen === name;
        const running = data.running === name;
        const asked = ask?.name === name ? ask.kind : undefined;
        return (
          <li
            key={name}
            className="acct-row"
            data-account={name}
            data-chosen={chosen || undefined}
            data-next={asked === 'use' || undefined}
          >
            <i className="link-node" aria-hidden="true" />
            <div className="acct-who">
              <p className="acct-name" tabIndex={-1}>
                <b>{name}</b>
                {name === 'default' ? <span>{t('link.acct.own')}</span> : null}
                {usable ? <Mark data={data} link={link} name={name} /> : null}
              </p>
              <p className="acct-sign">{signWords(account)}</p>
              <Quota account={account} now={app.now} />
              {account.refused ? (
                <p className="acct-why">{t('link.acct.refused', { why: account.refused })}</p>
              ) : null}
              {chosen && data.problem ? <p className="acct-why">{data.problem}</p> : null}
            </div>
            <span className="acct-acts">
              {usable && !chosen && !(data.waiting && running) && account.stage === 'ready' ? (
                <Button
                  size="sm"
                  disabled={write.busy}
                  aria-label={t('link.acct.useAria', { name })}
                  onClick={() => {
                    // Nobody is signed in to it: that comes first, and nothing changes. Never said
                    // of your own: a key in the project's settings is not in what is read.
                    if (name === 'default' || account.signedIn !== false)
                      return setAsk({ name, kind: 'use' });
                    setAsk(undefined);
                    setSigning({ name, was: false });
                  }}
                >
                  {t('link.acct.use')}
                </Button>
              ) : null}
              {account.stage === 'ready' ? (
                <Button
                  size="sm"
                  variant="text"
                  aria-expanded={signing?.name === name}
                  onClick={() =>
                    setSigning(signing?.name === name ? undefined : { name, was: account.signedIn })
                  }
                >
                  {t(account.signedIn ? 'link.acct.signAgain' : 'link.acct.signIn')}
                </Button>
              ) : null}
              {account.stage === 'unfinished' ? (
                <Button
                  size="sm"
                  disabled={write.busy}
                  onClick={() => act(name, () => postAccountAdd(name))}
                >
                  {t('link.acct.finish')}
                </Button>
              ) : null}
              {name !== 'default' ? (
                <Button
                  size="sm"
                  variant="text"
                  disabled={write.busy}
                  aria-label={t('link.acct.removeAria', { name })}
                  aria-expanded={asked === 'remove'}
                  onClick={() => setAsk(asked === 'remove' ? undefined : { name, kind: 'remove' })}
                >
                  {t('link.acct.remove')}
                </Button>
              ) : null}
            </span>
            {signing?.name === name ? (
              <SignIn
                name={name}
                checked={account.signedIn !== undefined}
                onClose={() => setSigning(undefined)}
              />
            ) : null}
            {asked === 'use' ? (
              <Change
                data={data}
                name={name}
                busy={write.busy}
                onChange={(end) => choose(name, end)}
                onCancel={() => setAsk(undefined)}
              />
            ) : null}
            {asked === 'remove' ? (
              inUseBy(data, link, name) ? (
                <Asked say={t('link.acct.removeUsed')} onCancel={() => setAsk(undefined)} />
              ) : (
                <Asked say={t('link.acct.removeSays', { name })} onCancel={() => setAsk(undefined)}>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={write.busy}
                    onClick={() => remove(name)}
                  >
                    {t('link.acct.removeYes', { name })}
                  </Button>
                </Asked>
              )
            ) : null}
            {chosen && data.waiting && !ask ? (
              <Waits
                data={data}
                busy={write.busy}
                onEnd={(end) => choose(name, end)}
                onStay={(stay) => choose(stay)}
              />
            ) : null}
            {write.error && refused === name ? (
              <p className="action-error t-small acct-full" role="alert">
                {write.error}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      <p className="visually-hidden acct-said" role="status">
        {spoken}
      </p>
      {list}
    </>
  );
}

const inUseBy = (data: Accounts, link: AssistantLink | undefined, name: string) =>
  link?.mode === 'direct' &&
  link.harness === 'claude' &&
  !link.elsewhere &&
  (data.chosen === name || data.running === name);

const removeWords = (data: Accounts, link: AssistantLink | undefined, name: string) =>
  inUseBy(data, link, name) ? t('link.acct.removeUsed') : t('link.acct.removeSays', { name });

function changeWords(data: Accounts, name: string): string {
  const work = data.atWork && data.atWork.agents > 0 ? data.atWork : undefined;
  return [t('link.acct.changes', { name }), work ? tasksWords(work, language()) : '']
    .filter(Boolean)
    .join(' ');
}

const waitingWords = (data: Accounts, waiting: Waiting) =>
  `${waiting.again ? againWords(language()) : t('link.acct.waiting', { name: data.chosen })} ${waitWords(waiting, language(), data.chosen)}`;

// Where the chosen account, and the one still running, stand.
function Mark({ data, link, name }: { data: Accounts; link: AssistantLink; name: string }) {
  const chosen = data.chosen === name;
  const running = data.running === name;
  const broken =
    chosen &&
    (data.problem !== undefined || (link.state === 'failed' && link.failure?.kind === 'account'));
  const said = broken
    ? 'link.acct.cannot'
    : running
      ? 'link.acct.running'
      : !chosen
        ? undefined
        : data.waiting && !data.waiting.again
          ? 'link.acct.next'
          : link.state === 'starting'
            ? 'link.acct.starting'
            : 'link.acct.willUse';
  return said ? (
    <em className="acct-mark" data-broken={broken || undefined}>
      {t(said)}
    </em>
  ) : null;
}

function signWords({ stage, signedIn, email, plan }: AccountInfo): string {
  if (stage === 'unfinished') return t('link.acct.unfinished');
  if (stage === 'removing') return t('link.acct.removing');
  if (signedIn === undefined) return t('link.acct.signUnknown');
  if (!signedIn) return t('link.acct.signedOut');
  return [t('link.acct.signedIn'), email, plan].filter(Boolean).join(' · ');
}

// The windows as last read and when; one that has renewed since says so and never its old figure.
function Quota({ account, now }: { account: AccountInfo; now: number }) {
  const usage = account.usage;
  if (!usage || usage.windows.length === 0)
    return <p className="acct-quota">{t('link.acct.quotaUnknown')}</p>;
  const windows = [...usage.windows].sort((a, b) => b.minutes - a.minutes);
  const read = t('link.acct.read', { when: agoText(usage.at, now) });
  return (
    <p className="acct-quota">
      {windows.map((w) => {
        const name = windowName(w.minutes);
        if (w.resetsAt !== null && Date.parse(w.resetsAt) <= now)
          return <span key={w.minutes}>{t('link.acct.renewed', { name })}</span>;
        const used = Math.min(100, Math.max(0, Math.round(w.percent)));
        return (
          <span key={w.minutes} className="acct-window" data-low={used >= 90 || undefined}>
            {t('link.acct.quota', { name, used })}
            <i aria-hidden="true">
              <b style={{ width: `${used}%` }} />
            </i>
          </span>
        );
      })}
      <span className="acct-read">{read}</span>
    </p>
  );
}

// A box the person opened takes the focus, gives it back to what opened it, and closes on Escape.
function useOpened(close: (() => void) | undefined) {
  const box = useRef<HTMLDivElement>(null);
  const opens = close !== undefined;
  useEffect(() => {
    if (!opens) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.focus();
    return () => {
      const at = document.activeElement;
      if (opener?.isConnected && (!at || at === document.body || !at.isConnected)) opener.focus();
    };
  }, [opens]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') close?.();
  };
  return { ref: box, tabIndex: -1, onKeyDown };
}

// A question under a row: what it says, what can be done, and a way back.
function Asked({
  say,
  onCancel,
  children,
}: {
  say: string;
  onCancel?: () => void;
  children?: React.ReactNode;
}) {
  const opened = useOpened(onCancel);
  return (
    <div className="acct-ask" {...opened}>
      <p>{say}</p>
      <span className="acct-ask-acts">
        {children}
        {onCancel ? (
          <Button size="sm" variant="quiet" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        ) : null}
      </span>
    </div>
  );
}

// To end what is in progress: how many the person accepts, as the server counted them.
function EndButton({
  work,
  busy,
  onEnd,
}: {
  work: AtWork;
  busy: boolean;
  onEnd: (end: number | 'all') => void;
}) {
  return (
    <Button size="sm" disabled={busy} onClick={() => onEnd(work.atLeast ? 'all' : work.agents)}>
      {work.atLeast ? t('link.acct.endAll') : t('link.acct.end', { count: work.agents })}
    </Button>
  );
}

function Change({
  data,
  name,
  busy,
  onChange,
  onCancel,
}: {
  data: Accounts;
  name: string;
  busy: boolean;
  onChange: (endAgents?: number | 'all') => void;
  onCancel: () => void;
}) {
  const work = data.atWork && data.atWork.agents > 0 ? data.atWork : undefined;
  return (
    <Asked say={changeWords(data, name)} onCancel={onCancel}>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => onChange()}>
        {work
          ? // Not counted: never said as one alone.
            t('link.acct.whenDone', { count: work.atLeast ? 2 : work.agents })
          : t('link.acct.change')}
      </Button>
      {work ? <EndButton work={work} busy={busy} onEnd={onChange} /> : null}
    </Asked>
  );
}

// Chosen and not yet running: what it waits for, and the two ways out of the wait.
function Waits({
  data,
  busy,
  onEnd,
  onStay,
}: {
  data: Accounts;
  busy: boolean;
  onEnd: (end: number | 'all') => void;
  onStay: (name: string) => void;
}) {
  const waiting = data.waiting as Waiting;
  const { chosen, running } = data;
  // Once ending was accepted there is nothing more to accept.
  const ends = waiting.agents > 0 && !waiting.accepted && waiting.for !== 'sign-in';
  return (
    <Asked say={waitingWords(data, waiting)}>
      {ends ? <EndButton work={waiting} busy={busy} onEnd={onEnd} /> : null}
      {running && running !== chosen ? (
        <Button size="sm" variant="quiet" disabled={busy} onClick={() => onStay(running)}>
          {t('link.acct.stay', { name: running })}
        </Button>
      ) : null}
    </Asked>
  );
}

function SignIn({
  name,
  checked,
  onClose,
}: {
  name: string;
  checked: boolean;
  onClose: () => void;
}) {
  const opened = useOpened(onClose);
  return (
    <div className="acct-ask" {...opened}>
      <p>{t('link.acct.signSteps')}</p>
      <CopyCommand command={signInCommand(name)} />
      <p className="acct-small">{t(checked ? 'link.acct.signShows' : 'link.acct.signUnseen')}</p>
      <span className="acct-ask-acts">
        <Button size="sm" variant="quiet" onClick={onClose}>
          {t('link.acct.close')}
        </Button>
      </span>
    </div>
  );
}

function AddAccount({
  onAdded,
  onCancel,
}: {
  onAdded: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const write = useWrite();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const named = name.trim();
    if (!named) return;
    write.run(async () => {
      await postAccountAdd(named);
      onAdded(named);
    });
  };
  return (
    <form
      className="acct-ask acct-form"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel();
      }}
    >
      <p>
        {t('link.acct.same')} {t('link.acct.notCopied')}
      </p>
      <label className="acct-label">
        {t('link.acct.name')}
        <input
          ref={input}
          className="pj-input"
          value={name}
          maxLength={32}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="acct-name-hint"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <p className="acct-small" id="acct-name-hint">
        {t('link.acct.nameHint')}
      </p>
      <span className="acct-ask-acts">
        <Button type="submit" size="sm" variant="primary" disabled={write.busy || !name.trim()}>
          {write.busy ? t('link.acct.adding') : t('link.acct.addGo')}
        </Button>
        <Button size="sm" variant="quiet" disabled={write.busy} onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </span>
      {write.error ? (
        <p className="action-error t-small" role="alert">
          {write.error}
        </p>
      ) : null}
    </form>
  );
}
