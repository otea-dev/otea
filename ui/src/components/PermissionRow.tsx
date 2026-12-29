import type { ReactNode } from 'react';
import { useApp } from '../app/context.tsx';
import { calledBy } from '../assistant/called.ts';
import { visible } from '../board-studio/seen.ts';
import { waitedText } from '../derive/when.ts';
import { t, tx } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import type { PendingEntry } from '../pending.ts';
import { usePermissionAnswer } from '../views/hablar/Live.tsx';

// A command longer than this is not read in a list.
const LETTERS = 320;
const LINES = 8;

// What the program Otea holds for the assistant may not do without a yes, as a row of Te toca (a
// question for you): the command as data, whole, and the two answers. One too long for a list is
// cut and has no answers here: a yes is only to what is whole before the eyes. A tap anywhere else
// on the row opens the conversation, where it is answered.
export function PermissionRow({
  entry,
  now,
  tag,
}: {
  entry: PendingEntry;
  now: number;
  // The project of the row, where one list holds several.
  tag?: ReactNode;
}) {
  const app = useApp();
  const { answer, send } = usePermissionAnswer(entry.ref);
  // Whoever may write answers it, on the server that holds the assistant and no other.
  const command = visible(entry.text ?? entry.title);
  const whole = command.length <= LETTERS && command.split('\n').length <= LINES;
  const may = whole && app.session.canWrite && !app.sync?.offline && !app.assistantLink?.elsewhere;
  return (
    <>
      <div className="main-c">
        <div className="t" data-leaf="" data-title="">
          <span className="tt">{t('live.asks.mine')}</span>
        </div>
        <div className="m" data-leaf="">
          {tag}
          <code className="pm-cmd" data-cut={whole ? undefined : ''}>
            {command}
          </code>
        </div>
        {may && answer === undefined ? (
          <div className="pw-acts" data-leaf="">
            {([true, false] as const).map((yes) => (
              <Button
                key={String(yes)}
                size="sm"
                variant={yes ? 'primary' : 'quiet'}
                onClick={(event) => {
                  event.stopPropagation();
                  send(yes);
                }}
              >
                {t(yes ? 'live.asks.yes' : 'live.asks.no')}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="a" data-leaf="">
        {t('toca.act.preguntas')}
        <small>
          {entry.by
            ? tx('toca.sub.asks', { agent: <b>{calledBy(entry.by, app)}</b> })
            : t('toca.sub.yourTurn')}
        </small>
      </div>
      <div className="age" data-leaf="">
        {waitedText(entry.since, now)}
      </div>
    </>
  );
}
