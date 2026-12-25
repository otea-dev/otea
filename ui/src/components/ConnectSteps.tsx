import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantLink, HarnessId } from '../../../src/core/assistant-link.ts';
import { fetchProjectSettings, fetchRolePrompt, postLink, postLinkRetry } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { waitingWords } from '../assistant-waiting.ts';
import type { AssistantWaiting } from '../conversation.ts';
import { momentParts } from '../format.ts';
import { useRemote, useWrite } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import { cautionWords, failureWords } from '../link-words.ts';
import { assistantUnknown } from '../listening.ts';
import { useCopy } from './AgentPrompt.tsx';
import { CopyCommand, CopyGlyph } from './CopyCommand.tsx';
import { useConnected } from './connect-motion.ts';
import { HarnessList } from './HarnessList.tsx';
import { useHarnesses } from './use-harnesses.ts';

// How a person brings the assistant in, one place, one set of words. Used wherever the project has no
// assistant (the empty project, Asistente, the panel, «Conectar un agente») and where it went away
// (the line over the conversation).
//
// The first time, Otea offers to start the agent itself: nothing runs before the tap. By hand it is
// three steps; nothing there is a command (those are behind one quiet link), and the text it copies
// is the server's (`/api/agent-prompt?role=assistant`), unchanged. Its third step reads the
// assistant's state the desk already has (`app.assistant`), never a timer: once the text was copied
// it says it waits, and says it is connected the moment the state says so.

// The text to copy, read before the tap so the copy is the tap's own (a browser lends the clipboard
// to a click, not to what a request answers later).
export function useAssistantText(name: string | undefined): string {
  const app = useApp();
  const load = useCallback(
    (signal: AbortSignal) => fetchRolePrompt('assistant', name ? { name } : {}, signal),
    [name],
  );
  const prompt = useRemote(load, app.version, 'live');
  return prompt.status === 'ready' ? prompt.value.prompt : '';
}

// The project's folder as Otea knows it (its root): where the agent's session is opened. It is read
// once, and again when the PC answers again: a server's folder never changes while it runs, and the
// settings it comes in hold the server while they are read.
export function useProjectRoot(): string {
  const app = useApp();
  const load = useCallback((signal: AbortSignal) => fetchProjectSettings(signal), []);
  const settings = useRemote(load, app.connection === 'live' ? 1 : 0, 'live');
  return settings.status === 'ready' ? settings.value.root : '';
}

// «Copiado», said to a reader: a button that only changes its own words is not heard by a reader on it.
export function CopiedSay({ said }: { said: string }) {
  return (
    <span className="visually-hidden hb-copied" role="status">
      {said}
    </span>
  );
}

// The sentence over the steps while the assistant is away: since when, and that what is written is kept.
export function awaySentence(since: string | null | undefined, now: number): string {
  if (!since) return t('connect.s.away');
  const { day, time } = momentParts(since, now);
  return day ? t('connect.s.awayOn', { day, time }) : t('connect.s.awayAt', { time });
}

type StepsProps = {
  // `first`: the project has had no assistant; `away`: it had one and it went away.
  mode: 'first' | 'away';
  // The assistant's name when it had one: the text keeps it, so the same session comes back as itself.
  name?: string | undefined;
  since?: string | null | undefined;
  waiting?: AssistantWaiting | undefined;
  // The text was copied: the third step now says it waits, and says it is connected when the state does.
  armed?: boolean;
  // Told when the text is copied, so the page keeps this piece up until the state says connected.
  onCopied?: () => void;
  // The text, when the page already has it (the dialog reads it with the rest of its words).
  prompt?: string | undefined;
};

export function ConnectSteps({
  handExtra,
  ...steps
}: StepsProps & {
  // What goes with the steps by hand only: the dialog's details of the text it copies.
  handExtra?: ReactNode;
}) {
  const app = useApp();
  const link = app.assistantLink;
  // The person's choice on this page, before the server's word of it comes back.
  const [way, setWay] = useState<'direct' | 'manual'>();
  const write = useWrite();
  // Held by Otea it starts by itself: there is nothing to paste to bring it back.
  if (steps.mode === 'away' && link?.mode === 'direct') return null;
  const offered = steps.mode === 'first' ? link : undefined;
  const chosen = way ?? (offered?.chosen && offered.mode === 'manual' ? 'manual' : 'direct');
  const may = app.session.canConfigure;
  if (offered?.elsewhere)
    return (
      <div className="link-first">
        <p>{t('link.state.elsewhere')}</p>
      </div>
    );
  if (offered && chosen === 'direct') {
    if (may)
      return (
        <FirstDirect
          link={offered}
          onByHand={() => {
            setWay('manual');
            write.run(() => postLink({ mode: 'manual' }));
          }}
        />
      );
    // A paired phone or tablet: the agent is chosen on the computer.
    if (app.phone) return <FromComputer link={offered} />;
  }
  return (
    <>
      <HandSteps {...steps} />
      {write.error ? (
        <p className="action-error t-small" role="alert">
          {write.error}
        </p>
      ) : null}
      {offered && may ? (
        <button type="button" className="link-more" onClick={() => setWay('direct')}>
          {t('link.byOtea')}
        </button>
      ) : null}
      {handExtra}
    </>
  );
}

// Why the agent Otea started could not be spoken to, in the words of the strip over the box.
function Failed({ link }: { link: AssistantLink }) {
  if (link.state !== 'failed' || !link.failure) return null;
  return (
    <p className="link-failed" role="alert">
      {failureWords(link.failure, link.harnessName ?? t('link.custom.name'))}
    </p>
  );
}

function FromComputer({ link }: { link: AssistantLink }) {
  return (
    <div className="link-first" data-guide="start-how">
      {link.state === 'starting' ? (
        <p role="status">{t('link.connecting')}</p>
      ) : link.state === 'failed' ? (
        <Failed link={link} />
      ) : (
        <p>{t('link.first.phone')}</p>
      )}
    </div>
  );
}

// Choose among the agents of this computer and connect it with a tap.
function FirstDirect({ link, onByHand }: { link: AssistantLink; onByHand: () => void }) {
  const [picked, setPicked] = useState<HarnessId>();
  const [command, setCommand] = useState('');
  const write = useWrite();
  const harnesses = useHarnesses(true);
  const installed = harnesses.found.filter((h) => h.installed && h.id !== 'custom');
  const chosen =
    picked ??
    (link.harness === 'custom' ? 'custom' : undefined) ??
    (installed.find((h) => h.id === link.harness) ?? installed[0])?.id;
  const agent = installed.find((h) => h.id === chosen);
  const name = agent?.name;
  const caution = cautionWords(agent, chosen);
  // From the press on: the page reads the connection a moment after the answer, and then this goes.
  const [pressed, setPressed] = useState(false);
  const connecting =
    write.busy || link.state === 'starting' || (pressed && link.state !== 'failed');
  const ready = chosen !== undefined && (chosen !== 'custom' || command.trim() !== '');
  const connect = () => {
    if (!chosen || !ready) return;
    write.run(async () => {
      await postLink({
        mode: 'direct',
        harness: chosen,
        ...(chosen === 'custom' ? { command: command.trim() } : {}),
      });
      setPressed(true);
    });
  };
  return (
    <div className="link-first" data-guide="start-how">
      <p>{t('link.first.lead')}</p>
      {harnesses.read && installed.length === 0 ? <p>{t('link.first.none')}</p> : null}
      {harnesses.error ? <p className="action-error t-small">{harnesses.error}</p> : null}
      <HarnessList
        harnesses={harnesses.found}
        picked={chosen}
        onPick={setPicked}
        command={command}
        onCommand={setCommand}
        onSubmitCommand={connect}
      />
      {caution ? <p className="link-caution">{caution}</p> : null}
      <Failed link={link} />
      {write.error ? (
        <p className="action-error t-small" role="alert">
          {write.error}
        </p>
      ) : null}
      <div className="link-go">
        <Button variant="primary" disabled={!ready || connecting} onClick={connect}>
          {connecting
            ? t('link.connecting')
            : name
              ? t('link.connectName', { name })
              : t('link.connectYours')}
        </Button>
        {link.state === 'failed' ? (
          <Button disabled={write.busy} onClick={() => write.run(postLinkRetry)}>
            {t('link.retry')}
          </Button>
        ) : null}
        <button type="button" className="link-more" onClick={onByHand}>
          {t('link.byHand')}
        </button>
      </div>
      <p>
        {t('link.first.own')} {t('link.reach')}
      </p>
    </div>
  );
}

// The three steps by hand: open a session in the project's folder, paste the text, come back.
export function HandSteps({
  mode,
  name,
  since,
  waiting,
  armed = false,
  onCopied,
  prompt,
  bare = false,
}: StepsProps & {
  // Without the sentence over them, where the page already says what they are (Configuración).
  bare?: boolean;
}) {
  const app = useApp();
  const fetched = useAssistantText(name);
  const text = prompt ?? fetched;
  const root = useProjectRoot();
  const [textCopied, copyText] = useCopy(text);
  const [pathCopied, copyPath] = useCopy(root);
  const unknown = assistantUnknown(app);
  const live = !unknown && !!app.assistant && app.assistant.state !== 'offline';
  const first = mode === 'first';
  // The copy's own words go back after 1.4 s; the wait does not: it lasts until a connection (or the
  // page that holds it is closed), whether or not the page keeps the state for it.
  const [copiedOnce, setCopiedOnce] = useState(false);
  useEffect(() => {
    if (!textCopied) return;
    setCopiedOnce(true);
    onCopied?.();
  }, [textCopied, onCopied]);
  const steps = useRef<HTMLOListElement>(null);
  useConnected(steps, live);
  const copied = armed || copiedOnce;
  // A step reads done only when something proves it: a copy does not say a session was opened or the
  // text pasted; the assistant being there does (and that the text was pasted, when it was copied here).
  const pasted = live && copied;
  const lead = first
    ? t('hablar.none.text')
    : [
        awaySentence(since, app.now),
        waiting && waiting.count > 0 ? t('connect.s.waiting', { what: waitingWords(waiting) }) : '',
      ]
        .filter((part) => part !== '')
        .join(' ');
  return (
    <div className="cs" data-mode={mode}>
      {/* Once it is back, the page no longer says it is away; nor with the PC out of reach. */}
      {bare || ((live || unknown) && !first) ? null : <p className="cs-lead">{lead}</p>}
      {app.phone ? <p className="cs-lead cs-phone">{t('connect.s.phone')}</p> : null}
      <ol ref={steps} className="cs-steps" data-guide={first ? 'start-how' : undefined}>
        <li data-done={live || undefined}>
          <i className="cs-line" aria-hidden="true" data-drawn={live || undefined} />
          <span className="cs-do">{t('connect.s.1')}</span>
          {root ? (
            <span className="cs-path">
              <code>{root}</code>
              {app.phone ? null : (
                <button type="button" className="cs-pathcopy" onClick={copyPath}>
                  <CopyGlyph />
                  {pathCopied ? t('connect.s.1.copied') : t('connect.s.1.copy')}
                </button>
              )}
            </span>
          ) : null}
        </li>
        <li data-done={pasted || undefined}>
          <i className="cs-line" aria-hidden="true" data-drawn={pasted || undefined} />
          <span className="cs-do">{t('connect.s.2')}</span>
          <Button variant="primary" className="cs-copy" disabled={text === ''} onClick={copyText}>
            <CopyGlyph />
            {textCopied ? t('connect.s.2.copied') : t('connect.s.2.copy')}
          </Button>
          {first ? null : <span className="cs-note">{t('connect.s.2.old')}</span>}
        </li>
        <li data-done={live || undefined}>
          <span className="cs-do">{t('connect.s.3')}</span>
          {copied ? (
            <span className="cs-wait" data-state={live ? 'on' : 'wait'} role="status">
              <i aria-hidden="true" />
              {live && app.assistant
                ? t(`hablar.status.${app.assistant.state}`, { name: app.assistant.name })
                : t('connect.s.3.waiting')}
            </span>
          ) : null}
        </li>
      </ol>
      <CopiedSay
        said={textCopied ? t('connect.s.2.copied') : pathCopied ? t('connect.s.1.copied') : ''}
      />
      <details className="hb-cmds cs-term">
        <summary>{t('hablar.away.term')}</summary>
        {first ? (
          <>
            <p>{t('hablar.none.orRun')}</p>
            <CopyCommand command="otea prompt --role assistant" />
          </>
        ) : (
          <>
            <p>{t('hablar.away.cmdWait')}</p>
            <CopyCommand command={`otea wait --assistant --as ${name ?? '<name>'}`} />
            <p>{t('hablar.away.cmdPrompt')}</p>
            <CopyCommand command={`otea prompt --role assistant --as ${name ?? '<name>'}`} />
          </>
        )}
      </details>
    </div>
  );
}
