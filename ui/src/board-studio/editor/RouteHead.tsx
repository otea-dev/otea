import { t } from '../../i18n/i18n.ts';

// The heading over the line of steps and what pressing a step does: the line had no title of its own
// and nothing said that a step can be pressed.
export function RouteHead({ pair }: { pair: boolean }) {
  return (
    <div className="se-rhead">
      <h2 className="margin-label">{t('bs.editor.route.head')}</h2>
      <p className="se-rhint">{t(pair ? 'bs.editor.route.hint_pair' : 'bs.editor.route.hint')}</p>
    </div>
  );
}
