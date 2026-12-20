import { useState } from 'react';
import type { LandAnswer } from '../api.ts';
import { refusalOf } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import { reasonDetails, reasonWords } from '../landing-reason.ts';
import type { Item } from '../types.ts';

// Whether an approved item is one Otea could not add to the project and a tap may try again: Otea
// gave up for a reason the person or an agent settles, or the remote has made it wait. Not while Otea
// is at it (pending, running).
export function mayTryAgain(item: Pick<Item, 'landingBy'>): boolean {
  const by = item.landingBy;
  if (by === undefined) return false;
  return by.by !== 'otea' || by.state === 'waiting-remote';
}

// What the tap got, in the words of the screen: what Otea did, never a command to run elsewhere.
export function triedWords(answer: LandAnswer): string {
  if (answer.kind === 'landed') return t('land.tried.landed', { base: answer.base });
  if (answer.kind === 'nothing') return t('land.tried.nothing');
  return t('land.tried.not', { why: reasonWords(answer.reason) });
}

// «Volver a intentar» beside an approved item Otea could not land: it does what `otea land` does (the
// same checks, the same gate, the same hooks), here, and says what happened after it. The desk and a
// paired phone that may approve both have it; an item the tap landed leaves the page through the feed.
export function TryAgain({ item }: { item: Pick<Item, 'id' | 'landingBy'> }) {
  // What git, a hook or the remote said, exactly, behind a fold: the page says it in plain words above.
  const details =
    item.landingBy?.reason === undefined ? undefined : reasonDetails(item.landingBy.reason);
  const app = useApp();
  const [state, setState] = useState<{ id: string; text: string } | 'busy' | null>(null);
  if (!app.session.canWrite || app.sync?.offline === true) return null;
  const said = state !== null && state !== 'busy' && state.id === item.id ? state.text : '';
  const go = () => {
    setState('busy');
    app
      .land(item.id)
      .then((answer) => setState({ id: item.id, text: triedWords(answer) }))
      .catch((error: unknown) =>
        setState({ id: item.id, text: refusalOf(error, t('land.tried.failed')) }),
      );
  };
  return (
    <div className="tryagain" data-try-again="">
      <Button variant="primary" disabled={state === 'busy'} onClick={go}>
        {state === 'busy' ? t('land.trying') : t('land.try')}
      </Button>
      {details === undefined ? null : (
        <details className="tech" data-tech="">
          <summary>{t('land.details')}</summary>
          <p>{details}</p>
        </details>
      )}
      {said !== '' ? (
        <p className="said" role="status">
          {said}
        </p>
      ) : null}
    </div>
  );
}
