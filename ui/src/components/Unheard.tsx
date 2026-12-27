import { useApp, useAppAround } from '../app/context.tsx';
import { t, tx } from '../i18n/i18n.ts';
import {
  type AssistantHere,
  answerWords,
  assistantWord,
  type Hearing,
  markNames,
  noAgents,
  unheardWords,
  whoStarts,
} from '../listening.ts';
import type { Agent } from '../presence.ts';
import type { Item } from '../types.ts';
import { WorkerCopy } from './WorkerCopy.tsx';

// «Nadie está escuchando» beside a move that hands the item to an agent, where the person answers,
// and on an item that waits for an agent: no agent waits in otea wait, so what is done here waits
// until one comes back. While agents are at work (`hearing`), it says calmly that they will see it
// when they wait again (P7-R2-9). `className` places it: the sheet's acts, or the phone's dock.
export function Unheard({
  className = 'said unheard',
  hearing = { kind: 'unheard' },
}: {
  className?: string;
  hearing?: Hearing;
}) {
  const starter = whoStarts(useApp());
  if (hearing.kind === 'nobody') {
    // With the assistant here it says who starts them; set to start none, or not listening, the
    // person does, with the text beside it, as with no assistant at all. At the maximum nobody
    // does: it says only that the item waits for a free place.
    const offer =
      starter !== 'full' && (!hearing.assistant || starter === 'off' || starter === 'idle');
    return (
      <p className={className} role="status" data-unheard="calm">
        {starter === 'full' && !hearing.assistant
          ? t('listen.starts.full')
          : hearing.assistant
            ? `${t('listen.noWorkersNotice', { assistant: assistantWord(hearing.assistant) })}${starter === 'you' ? '' : ` ${t(`listen.starts.${starter}`)}`}`
            : hearing.board === undefined
              ? t('listen.noAgentsNotice')
              : t('listen.noAgentsOpenNotice', { board: hearing.board })}
        {offer && hearing.board !== undefined ? (
          <>
            {' '}
            <WorkerCopy board={hearing.board} className="unheard-copy" />
          </>
        ) : null}
      </p>
    );
  }
  if (hearing.kind === 'connected')
    return (
      <p className={className} role="status" data-unheard="calm">
        {t('listen.connected', { count: hearing.agents.length, agent: hearing.agents[0] ?? '' })}
      </p>
    );
  if (hearing.kind === 'left' || hearing.kind === 'anyone' || hearing.kind === 'holds')
    return (
      <p className={className} role="status" data-unheard="calm">
        {answerWords(hearing)}
      </p>
    );
  if (hearing.kind === 'working')
    return (
      <p className={className} role="status" data-unheard="calm">
        {t('listen.working', { count: hearing.agents.length, agent: hearing.agents[0] ?? '' })}
      </p>
    );
  return (
    <p className={className} role="status" data-unheard="">
      {tx('listen.notice', {
        lead: <b>{t('listen.lead')}</b>,
        next: t(`listen.unheardNext.${starter === 'off' || starter === 'idle' ? 'you' : starter}`),
      })}
    </p>
  );
}

// The mark on a row nobody hears: «nadie está escuchando» as a warning, or, while an agent is at
// work on another item (`busy`), that it waits in the queue, in grey (P7-R2-12). It never gives
// way with an ellipsis, as the board name does (P8-R2-7).
export function UnheardMark({
  busy,
  nobody = false,
  connected = [],
  assistant,
  board,
}: {
  busy: readonly string[];
  nobody?: boolean;
  // The agents connected but not waiting (status connected): said calmly too.
  connected?: readonly string[];
  // The assistant is there: «no worker», never «no agent» (D-596db5).
  assistant?: AssistantHere | undefined;
  // The board an agent is to be opened on, said when none is connected and no assistant is there.
  board?: string | undefined;
}) {
  const { text, calm } = unheardWords(busy, nobody, connected, assistant, board);
  return (
    <span className="mpt" data-unheard={calm ? 'calm' : ''}>
      <span className="sep">·</span>
      <span className={calm ? 'calm' : 'warn'}>{text}</span>
    </span>
  );
}

// The mark of an item's row, in Te toca and on a board: who it may name is one judgement
// (`markNames`), and with a question's answer it may leave nothing to say. `working`: the agents
// at work the row would speak of.
export function RowUnheard({
  item,
  agents,
  working,
  assistant,
}: {
  item: Item;
  agents: readonly Agent[] | null | undefined;
  working: readonly string[];
  assistant?: AssistantHere | undefined;
}) {
  const app = useAppAround();
  const full = app !== null && whoStarts(app) === 'full';
  const named = markNames(agents, working, item);
  if (!named) return null;
  return (
    <UnheardMark
      busy={named.busy}
      nobody={noAgents(agents)}
      connected={named.connected}
      assistant={assistant}
      // At the maximum no board is named to open an agent on.
      board={full ? undefined : item.collection}
    />
  );
}

// In its place on a row an agent set aside for later: who did, in grey, for no agent is coming to
// it until it is taken up again (P7-R3-1).
export function SetAsideMark({ by }: { by: string }) {
  return (
    <span className="mpt" data-aside="">
      <span className="sep">·</span>
      <span className="calm">{t('listen.setAside', { agent: by })}</span>
    </span>
  );
}
