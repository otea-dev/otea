import { type SyntheticEvent, useEffect, useRef, useState } from 'react';
import type { MarksInput, PictureMarks } from '../../../../src/core/marks.ts';
import { evidenceFileUrl, markStored } from '../../api.ts';
import { t } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
import { Icon } from '../../kit/Icon.tsx';
import { announce, cleared, toast } from '../../kit/index.ts';
import type { Evidence } from '../../types.ts';
import { MarkEditor } from './MarkEditor.tsx';
import { type Marking, markingOf, sentMarks } from './marks.ts';

// The pencil on a picture the person attached to an item, the same as on a picture not yet sent:
// the same editor, and «Done» keeps what is marked. The server says which pictures take it.

// What goes for these marks, in the stored picture's own pixels; null: none left.
const asSent = (marking: Marking | undefined): MarksInput | null =>
  marking && marking.marks.length > 0 ? sentMarks(marking, { w: marking.w, h: marking.h }) : null;

const asKept = (marks: PictureMarks | undefined): MarksInput | null =>
  marks ? { w: marks.w, h: marks.h, marks: marks.marks.map(({ n: _, ...mark }) => mark) } : null;

const alike = (a: MarksInput | null, b: MarksInput | null) =>
  JSON.stringify(a?.marks.map(({ x, y, w, h, text }) => [x, y, w, h, text])) ===
  JSON.stringify(b?.marks.map(({ x, y, w, h, text }) => [x, y, w, h, text]));

// Presses on the pencil and in its editor are not the host's: the item's page and the pictures
// around it act on their own.
const stop = (event: SyntheticEvent) => event.stopPropagation();

export function StoredMark({ evidence }: { evidence: Evidence }) {
  return evidence.markable ? <Pencil key={evidence.id} evidence={evidence} /> : null;
}

function Pencil({ evidence }: { evidence: Evidence }) {
  // What is on the picture as far as this page knows: the server's, then what was just kept.
  const [kept, setKept] = useState(evidence.marks);
  const said = JSON.stringify(evidence.marks);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the server says something else
  useEffect(() => setKept(evidence.marks), [said]);
  const [draft, setDraft] = useState<FileDraft | null>(null);
  const marking = useRef<Marking | undefined>(undefined);
  // Marks that could not be saved: the editor opens with them again.
  const unsaved = useRef<Marking | undefined>(undefined);
  const count = kept?.marks.length ?? 0;
  const name = evidence.filename;
  const label = count ? t('markup.openMarked', { name, count }) : t('markup.open', { name });
  const failed = (error: unknown) =>
    toast({
      msg: t('markup.saveFailed', { why: error instanceof Error ? error.message : '' }),
      id: evidence.itemId,
      fail: `marks:${evidence.id}`,
    });

  const open = async () => {
    const response = await fetch(evidenceFileUrl(evidence.id));
    if (!response.ok) throw new Error(t('markup.cannotDraw', { name }));
    const file = new File([await response.blob()], name);
    const start = unsaved.current ?? (kept ? markingOf(kept) : undefined);
    marking.current = start;
    setDraft({
      key: String(evidence.id),
      file,
      role: 'single',
      ...(start ? { marking: start } : {}),
    });
  };

  const close = () => {
    setDraft(null);
    const made = marking.current;
    const next = asSent(made);
    if (alike(next, asKept(kept))) {
      unsaved.current = undefined;
      return;
    }
    markStored(evidence.itemId, evidence.id, next).then(
      (entry) => {
        unsaved.current = undefined;
        setKept(entry.marks);
        announce(t('markup.saved', { name }));
        cleared(`marks:${evidence.id}`);
      },
      (error: unknown) => {
        unsaved.current = made;
        failed(error);
      },
    );
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps its presses to itself
    // biome-ignore lint/a11y/useKeyWithClickEvents: the button inside takes the keyboard
    <span className="zm-pen" onClick={stop}>
      <button
        type="button"
        className="zm-stored"
        aria-label={label}
        aria-haspopup="dialog"
        title={label}
        data-marked={count ? '' : undefined}
        onClick={() => {
          open().catch(failed);
        }}
      >
        <span className="zm-badge" aria-hidden="true">
          {count || <Icon name="pen" />}
        </span>
      </button>
      <MarkEditor
        drafts={draft ? [draft] : []}
        at={draft?.key ?? null}
        onAt={() => undefined}
        onMarks={(_, next) => {
          marking.current = next;
          setDraft((was) => (was ? { ...was, marking: next } : was));
        }}
        onClose={close}
      />
    </span>
  );
}
