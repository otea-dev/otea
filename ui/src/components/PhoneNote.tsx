import type { GuideView } from '../../../src/core/guide.ts';
import { useApp } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { agentsHere } from '../listening.ts';
import { phoneStage, putPhoneNoteAway, usePhoneNoteAway } from '../phone-offer.ts';

// Whether the guide says the phone's first sentence (the first task's moment): it will, or it did.
// Unread yet counts as «will»: the card never shows for an instant and goes.
export function guideTellsPhone(guide: GuideView | undefined): boolean {
  if (guide === undefined) return true;
  const task = guide.seen.find(({ id }) => id === 'task');
  if (task) return task.how === 'told';
  return guide.on;
}

// The phone, told once the person has something a phone would answer: an agent took a task of
// theirs and no phone is paired. One quiet line where they are looking (Your turn, the assistant's
// view), with one tap to the pairing, where the code is. It goes by itself once a phone is paired,
// is put away with «Ahora no» (and comes back once, when the first review waits), and is never over
// what they write, on the phone itself or to a browser that cannot pair one (ui/src/phone-offer.ts).
// What it promises is what the server says (`notices`): on the home network a phone reads, answers
// and approves, and is never told that something waits.
export function PhoneNote() {
  const app = useApp();
  const put = usePhoneNoteAway();
  const asked = phoneStage(
    {
      offer: app.phoneOffer,
      canPair: app.session.canManageDevices,
      onPhone: app.phone,
      reviewWaits: (app.pending?.entries ?? []).some(({ kind }) => kind === 'review'),
      agentHere: agentsHere(app.agents),
    },
    put,
  );
  // One idea, one place: the first moment of the phone is also the on-screen guide's (the first task,
  // which carries the same sentence and the same tap to pair), so while the guide has it to tell, or has
  // told it, this card keeps quiet and nobody reads it twice. With the guide off, or when the person
  // had already lived that moment before the guide looked, the card says it, and the phone is as
  // easy to find. The review's second chance is its own idea and stays.
  const stage = asked === 'first' && guideTellsPhone(app.guide) ? null : asked;
  const { phoneOffer } = app;
  if (stage === null || phoneOffer === undefined || phoneOffer.paired) return null;
  // Pairing is what the note is for: it is put away too (the rail's way in stays until one is paired).
  const pair = () => {
    putPhoneNoteAway(stage);
    app.go({ view: 'lan' });
  };
  return (
    <aside className="phonenote" aria-label={t('phoneNote.label')} data-stage={stage}>
      <Icon name="phone" className="pn-ic" />
      <div className="pn-words">
        <b>{t(`phoneNote.${stage}.title`)}</b>
        <span>{t(`phoneNote.${stage}.body`)}</span>
        <small>{t(phoneOffer.notices ? 'phoneNote.notices.on' : 'phoneNote.notices.off')}</small>
      </div>
      <div className="pn-acts">
        <Button variant="primary" size="sm" onClick={pair}>
          {t('phoneNote.pair')}
        </Button>
        <Button variant="quiet" size="sm" onClick={() => putPhoneNoteAway(stage)}>
          {t('phoneNote.later')}
        </Button>
      </div>
    </aside>
  );
}
