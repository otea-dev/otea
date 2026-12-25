import { useState } from 'react';
import { removeFile } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { cleared, toast } from '../kit/pop/toast.tsx';
import type { Evidence } from '../types.ts';

// Takes a file of the person's off its item, asked first. Drawn only where the server says they may
// (`removable`), on the item's page and in the reader.
export function RemoveFile({
  id,
  file,
  onGone,
}: {
  id: string;
  file: Evidence;
  onGone?: (() => void) | undefined;
}) {
  const [asking, setAsking] = useState(false);
  const [going, setGoing] = useState(false);
  if (!file.removable) return null;
  const name = file.filename;
  const fail = `remove:${id}:${file.id}`;
  const remove = () => {
    setGoing(true);
    removeFile(id, file.id)
      .then(
        () => {
          setAsking(false);
          cleared(fail);
          toast({ id, msg: t('iv2.yours.removed', { file: name }) });
          onGone?.();
        },
        (error: unknown) =>
          toast({
            id,
            msg: t('iv2.yours.removeFailed', { why: error instanceof Error ? error.message : '' }),
            fail,
          }),
      )
      .finally(() => setGoing(false));
  };
  const ask = t('iv2.yours.ask', { file: name, id });
  return (
    <>
      <Button
        size="sm"
        variant="text"
        className="file-remove"
        aria-label={t('iv2.yours.removeName', { file: name })}
        onClick={() => setAsking(true)}
      >
        {t('iv2.yours.remove')}
      </Button>
      <Dialog className="take-back" open={asking} label={ask} onClose={() => setAsking(false)}>
        <h4 data-i="">{ask}</h4>
        <p className="lede" data-i="">
          {t('iv2.yours.why')}
        </p>
        <div className="dbtns" data-i="">
          <Button size="sm" variant="text" onClick={() => setAsking(false)}>
            {t('iv2.yours.keep')}
          </Button>
          <Button size="sm" disabled={going} onClick={remove}>
            {t('iv2.yours.remove')}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
