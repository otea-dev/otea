import { useState } from 'react';
import { WAITING_ON_WHO_MAX } from '../../../../src/core/waiting.ts';
import { useApp } from '../../app/context.tsx';
import { agoText } from '../../derive/when.ts';
import { t, tx } from '../../i18n/i18n.ts';
import { Button } from '../../kit/index.ts';
import type { ItemView } from '../../types.ts';

// An item that waits for you can wait on someone else instead (D-2e8543): you asked a teammate, so it
// leaves Your turn and its count until you take it back. Here you say who (in your words) and, once
// marked, take it back with one tap.
export function WaitingOnBar({ item }: { item: Pick<ItemView, 'id' | 'waitingOn'> }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState('');
  const [refused, setRefused] = useState('');
  const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t('sheet.refused'));
  // Otea is checking a merge of main into it: the person marked nothing and has nothing to take back.
  if (item.waitingOn?.checking) {
    return (
      <div className="waitbar" data-checking="">
        <p className="said">
          {t('waiting.checking', { since: agoText(item.waitingOn.at, app.now) })}
        </p>
      </div>
    );
  }
  if (item.waitingOn) {
    const { who: name, at } = item.waitingOn;
    return (
      <div className="waitbar" data-waiting-on="">
        <p className="said">
          {tx('waiting.on', { who: <b>{name}</b>, since: agoText(at, app.now) })}
        </p>
        <Button
          variant="primary"
          data-take-back=""
          onClick={() =>
            void app
              .takeBack(item.id, t('waiting.backToast', { id: item.id }))
              .catch((e: unknown) => setRefused(said(e)))
          }
        >
          {t('waiting.back')}
        </Button>
        {refused ? (
          <p className="said warn" role="alert">
            {refused}
          </p>
        ) : null}
      </div>
    );
  }
  if (!open) {
    return (
      <div className="waitbar">
        <Button variant="text" data-wait-on="" onClick={() => setOpen(true)}>
          {t('waiting.mark')}
        </Button>
      </div>
    );
  }
  const name = who.trim();
  return (
    <form
      className="waitbar lwell"
      data-wait-form=""
      onSubmit={(e) => {
        e.preventDefault();
        if (name === '') return;
        app
          .waitOn(item.id, name, t('waiting.markedToast', { id: item.id, who: name }))
          .then(() => setOpen(false))
          .catch((err: unknown) => setRefused(said(err)));
      }}
    >
      <div className="lrow">
        <input
          type="text"
          // biome-ignore lint/a11y/noAutofocus: the person just asked for this field
          autoFocus
          maxLength={WAITING_ON_WHO_MAX}
          placeholder={t('waiting.whoPlaceholder')}
          aria-label={t('waiting.who')}
          value={who}
          onChange={(e) => setWho(e.target.value)}
        />
        <Button variant="primary" type="submit" disabled={name === ''}>
          {t('waiting.confirm')}
        </Button>
        <Button
          variant="text"
          onClick={() => {
            setOpen(false);
            setRefused('');
          }}
        >
          {t('waiting.cancel')}
        </Button>
      </div>
      <p className="movesays">{t('waiting.hint')}</p>
      {refused ? (
        <p className="said warn" role="alert">
          {refused}
        </p>
      ) : null}
    </form>
  );
}
