// The editor of a stored picture's marks, on its own at the page's root: a thumbnail that goes, a
// cut connection or an item that closes take none of what is being written with them.

import { useRef, useState, useSyncExternalStore } from 'react';
import { t } from '../../i18n/i18n.ts';
import { Dialog } from '../../kit/pop/Dialog.tsx';
import { MarkEditor } from './MarkEditor.tsx';
import {
  closeSession,
  discardKept,
  markSession,
  marksVersion,
  openSession,
  type Session,
  watchMarks,
} from './stored-marks.ts';

export function StoredMarkHost() {
  useSyncExternalStore(watchMarks, marksVersion, marksVersion);
  const session = openSession();
  const editing = session?.state === 'editing' ? session : null;
  return (
    <>
      <MarkEditor
        drafts={editing ? [editing.draft] : []}
        at={editing?.draft.key ?? null}
        onAt={() => undefined}
        onMarks={(_, marking) => markSession(marking)}
        onClose={closeSession}
        note={editing?.elsewhere ? t('markup.elsewhere') : undefined}
      />
      <ClosedWords session={session?.state === 'closed' ? session : null} />
    </>
  );
}

// The item closed before the marks were saved: what was written, to be copied.
function ClosedWords({ session }: { session: Extract<Session, { state: 'closed' }> | null }) {
  // The last one stays drawn while the dialog leaves.
  const last = useRef(session);
  if (session) last.current = session;
  // What came of the last «Copy», of these words.
  const [copied, setCopied] = useState<{ words: string; done: boolean }>();
  const shown = last.current;
  if (!shown) return null;
  const words = shown.words.map((text, i) => `${i + 1}. ${text}`).join('\n');
  const done = copied?.words === words ? copied.done : undefined;
  const copy = () => {
    const came = (done: boolean) => setCopied({ words, done });
    // A page served without HTTPS has no clipboard: said, never silent.
    const writing = navigator.clipboard?.writeText(words);
    if (!writing) came(false);
    else
      writing.then(
        () => came(true),
        () => came(false),
      );
  };
  return (
    <Dialog open={session !== null} label={t('markup.closed.title')} onClose={closeSession}>
      <div className="zm-kept">
        <h2>{t('markup.closed.title')}</h2>
        <p role="alert">{t('markup.closed.why', { name: shown.target.filename })}</p>
        <textarea
          readOnly
          rows={Math.min(8, shown.words.length + 1)}
          value={words}
          aria-label={t('markup.closed.words')}
        />
        {done === false ? <p role="status">{t('markup.closed.copyFailed')}</p> : null}
        <div className="zm-kept-acts">
          <button type="button" className="btn quiet sm" onClick={() => discardKept(shown.target)}>
            {t('markup.closed.discard')}
          </button>
          <span className="rv-grow" />
          <button type="button" className="btn quiet sm" onClick={closeSession}>
            {t('common.close')}
          </button>
          <button type="button" className="btn primary sm" onClick={copy}>
            {t(done ? 'markup.closed.copied' : 'markup.closed.copy')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
