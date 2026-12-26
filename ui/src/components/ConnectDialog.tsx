import type { AgentPromptView } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { useWorkspace } from '../app/workspace.ts';
import { t, tx } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { assistantStarts, type Starter, whoStarts } from '../listening.ts';
import { PromptBlock, TechDetails, useAgentPrompt, withCode } from './AgentPrompt.tsx';
import { ConnectSteps } from './ConnectSteps.tsx';
import { appearsKey, ledeKey, whereKey } from './connect-words.ts';

// Conectar un agente (SPEC §10.4): one text to paste into the agent's chat, written by the server for
// the project's moment. A project with no board of its own and no assistant gets the assistant's
// text, whose first part reads the project, interviews the person and drafts its boards; one with boards gets the join
// prompt, written from the project now (a name nobody listening has, the boards and their agent
// steps, what waits) so one more agent works alongside the others. Opened by openConnect(), from the
// agents menu, the agents column, an empty board and the empty project.
export function ConnectDialog() {
  const app = useApp();
  const ws = useWorkspace();
  return (
    <Dialog
      open={ws.connect}
      label={t('connect.title')}
      onClose={app.closeConnect}
      size="md"
      className="connect"
    >
      <ConnectBody version={app.version} starter={whoStarts(app)} />
      <div className="dbtns" data-i="">
        <Button variant="quiet" onClick={app.closeConnect}>
          {t('connect.done')}
        </Button>
      </div>
    </Dialog>
  );
}

function ConnectBody({ version, starter }: { version: number; starter: Starter }) {
  const remote = useAgentPrompt(undefined, version);
  return <ConnectView view={remote.status === 'ready' ? remote.value : null} starter={starter} />;
}

// The dialog's words for the project's moment, and its prompt once the server wrote it. The person
// reads what the agent will do and where (plain words, written for code or for a folder of files);
// the instruction and how it connects are behind «Detalles técnicos».
export function ConnectView({
  view,
  starter = 'you',
}: {
  view: AgentPromptView | null;
  // Who starts the workers (listening.ts `whoStarts`): with the assistant there to do it, the dialog
  // says so and the manual way is folded.
  starter?: Starter;
}) {
  // The first contact is the assistant: the same three steps as everywhere it is brought in.
  if (view?.kind === 'assistant')
    return (
      <>
        <h4 data-i="">{t('connect.title')}</h4>
        <div data-i="">
          <ConnectSteps
            mode="first"
            prompt={view.prompt}
            handExtra={
              <>
                {/* The instruction is the agent's, in its terms: whoever wants to read what they paste can. */}
                <TechDetails>
                  <p className="cprompt-label">{t('connect.tech.instruction')}</p>
                  <blockquote className="cprompt">
                    {view.prompt.split('\n').map((line) => (
                      <p key={line}>{withCode(line)}</p>
                    ))}
                  </blockquote>
                </TechDetails>
                <p className="cnote">{t(appearsKey(view))}</p>
              </>
            }
          />
        </div>
      </>
    );
  if (assistantStarts(starter))
    return (
      <>
        <h4 data-i="">{t('connect.title')}</h4>
        <p data-i="">{t(`connect.starts.${starter}`)}</p>
        <details className="tech" data-i="">
          <summary>
            <Icon name="chevron" />
            {t('connect.byHand')}
          </summary>
          <div className="tech-body">
            <ByHand view={view} />
          </div>
        </details>
      </>
    );
  return (
    <>
      <h4 data-i="">{t('connect.title')}</h4>
      <ByHand view={view} />
    </>
  );
}

// The join text for one more agent, pasted by the person.
function ByHand({ view }: { view: AgentPromptView | null }) {
  const where = whereKey(view);
  const boards = view?.boards ?? [];
  return (
    <>
      <p data-i="">{t(ledeKey(view))}</p>
      {boards.length > 0 ? (
        <div className="cboards" data-i="">
          <p className="cnote">{t('connect.boards')}</p>
          <ul>
            {boards.map(({ name, steps }) => (
              <li key={name}>
                <b>{name}</b>
                <span>{steps.join(' · ')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {where ? (
        <p className="cnote" data-i="">
          {t(where)}
        </p>
      ) : null}
      <div data-i="" className="cpaste">
        {view ? (
          <PromptBlock
            prompt={view.prompt}
            primary
            fold
            tech={
              <>
                {/* Every agent connects the same way, whatever its harness: Otea writes no harness config. */}
                <p className="cnote">
                  {tx('connect.tech.mcp', { connect: <code className="inl">otea connect</code> })}
                </p>
                <p className="cnote">{t('connect.tech.check')}</p>
              </>
            }
          />
        ) : null}
      </div>
      <p className="cnote" data-i="">
        {t(appearsKey(view))}
      </p>
    </>
  );
}
