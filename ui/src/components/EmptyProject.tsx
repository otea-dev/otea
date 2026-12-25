import { fetchProjectSettings } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { openNewBoard } from '../board-studio/home/studio-dialogs.ts';
import { useRemote } from '../hooks.ts';
import { t, tx } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { assistantStarts, type Starter, whoStarts } from '../listening.ts';
import { hashOf } from '../selection.ts';
import type { ProjectSettings } from '../types.ts';
import { TechDetails } from './AgentPrompt.tsx';

// The list of a project with no items yet: its lanes run empty, and it says how items arrive.
export function EmptyProject() {
  const app = useApp();
  const settings = useRemote(fetchProjectSettings, 0, 'live');
  const boards = app.collections.map(({ name }) => name);
  // «No boards yet» is the server's fact (`ownBoards`), read with the assistant's state: the page
  // draws once it is known, so it never says one thing and then the other.
  if (settings.status !== 'ready' || app.ownBoards === undefined) return null;
  return (
    <EmptyProjectView
      settings={settings.value}
      boards={boards}
      ownBoards={app.ownBoards}
      onNew={() => app.newItem()}
      onConnect={app.openConnect}
      starter={whoStarts(app)}
      onPickBoards={() => openNewBoard(null)}
      onAssistant={() => app.go({ view: 'hablar' })}
    />
  );
}

// The person writes the first item here, or connects an agent that will. A project with no board
// yet is sent to the assistant, whose text is the one first contact there is (it reads the project,
// interviews the person and drafts the boards); picking the boards oneself is the quiet way. The
// boards go by their names, never by a hidden id. Where the project lives (its folders and its
// store) is Settings' to say: it is not what a first screen is for.
export function EmptyProjectView({
  settings,
  boards,
  ownBoards,
  onNew,
  onConnect,
  onPickBoards,
  onAssistant,
  starter = 'you',
}: {
  // Who starts the workers (listening.ts `whoStarts`): with the assistant, connecting is by hand.
  starter?: Starter;
  settings: ProjectSettings;
  // The boards to link to (by name); whether there are «no boards yet» is `ownBoards`, the server's.
  boards: readonly string[];
  ownBoards: boolean;
  onNew: () => void;
  onConnect: () => void;
  onPickBoards: () => void;
  onAssistant: () => void;
}) {
  const { name } = settings;
  const none = !ownBoards;
  // What an agent reads first: the person's to know, not to follow, so it sits behind the details.
  const agents = (
    <p className="cnote">
      {tx('connect.tech.agents', { command: <code className="inl">otea board</code> })}
    </p>
  );
  return (
    <div className="pj-empty-project">
      <svg className="pj-empty-lanes" width="56" height="100%" aria-hidden="true">
        <line className="ln" x1="16.5" y1="0" x2="16.5" y2="100%" />
        <line className="lny" x1="40.5" y1="0" x2="40.5" y2="100%" />
      </svg>
      <div className="pj-empty-body">
        <h2 className="pj-empty-title">{t('emptyProject.title', { name })}</h2>
        <p className="pj-empty-text">{t(none ? 'emptyProject.noBoards' : 'emptyProject.text')}</p>
        <div className="pj-empty-acts">
          {none ? (
            <>
              <Button variant="primary" onClick={onAssistant}>
                {t('emptyProject.openAssistant')}
              </Button>
              <span className="pj-empty-or">{t('emptyProject.orPick')}</span>
              <Button variant="quiet" onClick={onPickBoards}>
                {t('emptyProject.pickBoards')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="primary" onClick={onNew}>
                {t('app.newItem')}
              </Button>
              <Button variant="quiet" onClick={onConnect}>
                {assistantStarts(starter) ? null : <Icon name="plus" />}
                {t(assistantStarts(starter) ? 'connect.byHand' : 'toca.connect')}
              </Button>
            </>
          )}
        </div>
        {none ? null : (
          <>
            <TechDetails>{agents}</TechDetails>
            {/* The boards, each a way in: a row of links under the card, never a caption and a name
                left hanging on their own. */}
            <nav className="pj-boards" aria-label={t('emptyProject.boards')}>
              <span className="pj-boards-k" aria-hidden="true">
                {t('emptyProject.boards')}
              </span>
              <ul className="pj-boards-list">
                {boards.map((board) => (
                  <li key={board}>
                    <a className="pj-board" href={hashOf({ view: 'board', board })}>
                      {board}
                      <Icon name="right" />
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </>
        )}
      </div>
    </div>
  );
}
