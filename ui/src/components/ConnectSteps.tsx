import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchProjectSettings, fetchRolePrompt } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { waitingWords } from '../assistant-waiting.ts';
import type { AssistantWaiting } from '../conversation.ts';
import { momentParts } from '../format.ts';
import { useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import { useCopy } from './AgentPrompt.tsx';
import { CopyCommand, CopyGlyph } from './CopyCommand.tsx';
import { useConnected } from './connect-motion.ts';

// How a person brings the assistant in: three steps, one place, one set of words. Used wherever the
// project has no assistant (the empty project, Asistente, the panel, «Conectar un agente») and where
// it went away (the line over the conversation). Nothing here is a command: those are behind one quiet
// link. The text it copies is the server's (`/api/agent-prompt?role=assistant`), unchanged.
//
// The third step reads the assistant's state the desk already has (`app.assistant`), never a timer:
// once the text was copied it says it waits, and says it is connected the moment the state says so.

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

// The project's folder as Otea knows it (its root): where the agent's session is opened.
export function useProjectRoot(): string {
  const app = useApp();
  const load = useCallback((signal: AbortSignal) => fetchProjectSettings(signal), []);
  const settings = useRemote(load, app.version, 'live');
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

export function ConnectSteps({
  mode,
  name,
  since,
  waiting,
  armed = false,
  onCopied,
  prompt,
}: {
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
}) {
  const app = useApp();
  const fetched = useAssistantText(name);
  const text = prompt ?? fetched;
  const root = useProjectRoot();
  const [textCopied, copyText] = useCopy(text);
  const [pathCopied, copyPath] = useCopy(root);
  const live = !!app.assistant && app.assistant.state !== 'offline';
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
  // What the page can say was done: the path or the text copied here, and the assistant there.
  const [pathOnce, setPathOnce] = useState(false);
  useEffect(() => {
    if (pathCopied) setPathOnce(true);
  }, [pathCopied]);
  const copied = armed || copiedOnce;
  const begun = copied || pathOnce || live;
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
      {/* Once it is back, the page no longer says it is away. */}
      {live && !first ? null : <p className="cs-lead">{lead}</p>}
      {app.phone ? <p className="cs-lead cs-phone">{t('connect.s.phone')}</p> : null}
      <ol ref={steps} className="cs-steps" data-guide={first ? 'start-steps' : undefined}>
        <li data-done={begun || undefined}>
          <i className="cs-line" aria-hidden="true" data-drawn={begun || undefined} />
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
        <li data-done={copied || live || undefined}>
          <i className="cs-line" aria-hidden="true" data-drawn={copied || live || undefined} />
          <span className="cs-do">{t('connect.s.2')}</span>
          <Button
            variant="primary"
            className="cs-copy"
            disabled={text === ''}
            onClick={copyText}
            data-guide={first ? 'start-copy' : undefined}
          >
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
