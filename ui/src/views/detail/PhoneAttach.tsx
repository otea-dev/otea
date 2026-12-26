import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { attachFiles } from '../../api.ts';
import { t } from '../../i18n/i18n.ts';
import { Button, cleared, toast } from '../../kit/index.ts';
import { reduced } from '../../motion/reduced.ts';
import { AttachFile } from './Body.tsx';

type Sent = { at: 'sending' | 'done' | 'failed'; files: File[]; why?: string };

// The phone's two ways to add a file, and right under them what became of it: going up, in (and
// where, with a way there) or not in (with why, and the same files again). Without it the file
// stood under the fold and nothing seemed to happen.
export function PhoneAttach({ id }: { id: string }) {
  const [sent, setSent] = useState<Sent | null>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // The line comes into sight without taking the page from what was being read: only as far as it
  // needs, clear of the bar docked at the foot.
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || !sent) return;
    const dock = document.querySelector<HTMLElement>('.p-dock');
    el.style.scrollMarginBottom = `${(dock?.offsetHeight ?? 0) + 8}px`;
    el.scrollIntoView?.({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
  }, [sent]);

  const name = (files: File[]) =>
    files.length === 1 ? (files[0]?.name ?? '') : t('phone.attach.files', { count: files.length });
  const send = (files: File[]) => {
    setSent({ at: 'sending', files });
    attachFiles(id, files).then(
      () => {
        cleared(`attach:${id}`);
        setSent({ at: 'done', files });
      },
      (error: unknown) => {
        const why = error instanceof Error ? error.message : '';
        // Left the page meanwhile: the failure is still said.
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

  return (
    <div className="p-attach" data-c>
      <AttachFile id={id} camera onFiles={send} />
      <AttachFile id={id} onFiles={send} />
      <p ref={line} className="p-attach-said" role="status" data-at={sent?.at}>
        {sent ? (
          <>
            <span>
              {sent.at === 'failed'
                ? t('phone.attach.failed', { file: name(sent.files), why: sent.why ?? '' })
                : t(`phone.attach.${sent.at}`, {
                    file: name(sent.files),
                    count: sent.files.length,
                  })}
            </span>
            {sent.at === 'done' ? (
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
