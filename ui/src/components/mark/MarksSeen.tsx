import { t } from '../../i18n/i18n.ts';
import type { Evidence } from '../../types.ts';

// Who has what the person marked on a picture after it was stored, said by the server from the
// same record that decides who is told.
export function MarksSeen({ evidence }: { evidence: Evidence }) {
  const seen = evidence.marksSeen;
  if (!seen) return null;
  return (
    <p className="zm-seen t-cap">
      {'agent' in seen
        ? t(`markup.seen.${seen.state}`, { agent: seen.agent })
        : t(`markup.seen.${seen.state}`)}
    </p>
  );
}
