import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { attachFiles } from '../../api.ts';
import { t } from '../../i18n/i18n.ts';
import { Button, cleared, toast } from '../../kit/index.ts';
import { reduced } from '../../motion/reduced.ts';
import type { Evidence, TypeView } from '../../types.ts';
import { AttachFile } from './Body.tsx';
import { personsFiles } from './v2/parts.ts';

// `stored`: what the item holds for the files sent, as the server answered.
type Sent = {
  at: 'sending' | 'done' | 'failed';
  files: File[];
  why?: string;
  stored?: Evidence[];
};

// The phone's two ways to add a file, and right under them what became of it: going up, in (and
// where, with a way there) or not in (with why, and the same files again). Without it the file
// stood under the fold and nothing seemed to happen. `open`: whether a file may be added now; the
// line stays when it may not (offline, or closed meanwhile), so a failure and its retry are not lost.
export function PhoneAttach({
  id,
  type,
  open,
}: {
  id: string;
  type: TypeView | undefined;
  open: boolean;
}) {
  const [sent, setSent] = useState<Sent | null>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // As it starts, the line comes into sight without taking the page from what was being read: only
  // as far as it needs, clear of the bar docked at the foot. Its end moves nothing: the person may
  // be reading elsewhere by then.
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || sent?.at !== 'sending') return;
    const dock = document.querySelector<HTMLElement>('.p-dock');
    el.style.scrollMarginBottom = `${(dock?.offsetHeight ?? 0) + 8}px`;
    el.scrollIntoView?.({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
  }, [sent]);

  const name = (files: File[]) =>
    files.length === 1 ? (files[0]?.name ?? '') : t('phone.attach.files', { count: files.length });
  const send = (files: File[]) => {
    setSent({ at: 'sending', files });
    attachFiles(id, files).then(
      (stored) => {
        cleared(`attach:${id}`);
        setSent({ at: 'done', files, stored });
      },
      (error: unknown) => {
        const why = error instanceof Error ? error.message : '';
        // Left the page meanwhile: the failure is still said, and only there.
        if (!here.current)
          toast({ msg: t('sheet.attachFailed', { why }), id, fail: `attach:${id}` });
        setSent({ at: 'failed', files, why });
      },
    );
  };
  const show = () => {
    const yours = document.querySelector<HTMLDetailsElement>('.iv2-yours');
    if (!yours) return;
    yours.open = true;
    yours.scrollIntoView?.({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
  };

  // «In Tus adjuntos» only when every file sent stands there: a board's form may file one in a part.
  const stored = sent?.stored ?? [];
  const yours = stored.length > 0 && personsFiles(type, stored).delivered.length === 0;
  // Named as the item holds it: the same bytes under another name are the file it already had.
  const names = [...new Map(stored.map((e) => [e.id, e.filename])).values()];
  const done = () => ({
    file: names.length === 1 ? (names[0] ?? '') : t('phone.attach.files', { count: names.length }),
    count: names.length,
  });
  const sending = sent?.at === 'sending';

  return (
    <div className="p-attach" data-c>
      {open ? (
        <>
          <AttachFile id={id} camera onFiles={send} disabled={sending} />
          <AttachFile id={id} onFiles={send} disabled={sending} />
        </>
      ) : null}
      <p ref={line} className="p-attach-said" role="status" data-at={sent?.at}>
        {sent ? (
          <>
            <span>
              {sent.at === 'failed'
                ? t('phone.attach.failed', { file: name(sent.files), why: sent.why ?? '' })
                : sent.at === 'sending'
                  ? t('phone.attach.sending', { file: name(sent.files) })
                  : t(yours ? 'phone.attach.done' : 'phone.attach.in', done())}
            </span>
            {sent.at === 'done' && yours ? (
              <Button size="sm" variant="text" onClick={show}>
                {t('phone.attach.show')}
              </Button>
            ) : sent.at === 'failed' ? (
              <Button size="sm" variant="text" onClick={() => send(sent.files)}>
                {t('phone.attach.again')}
              </Button>
            ) : null}
          </>
        ) : null}
      </p>
    </div>
  );
}
