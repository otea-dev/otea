// The recording, GIF and PDF views of a review, and the phone's review, over a fake review context:
// review-media.mjs serves the files and what the server would say of them. `?view=video|gif|pdf|phone`,
// `&theme=light|dark`, `&lang=es|en`, `&offline=1`.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '../../ui/src/styles/tokens.css';
import '../../ui/src/styles/tokens-legacy.css';
import '../../ui/src/styles/base.css';
import '../../ui/src/kit/kit.css';
import '../../ui/src/icons/icons.css';
import '../../ui/src/styles/viewer.css';
import '../../ui/src/styles/review.css';
import '../../ui/src/styles/review-media.css';
import { type ReviewApi, ReviewContext } from '../../ui/src/components/review/context.tsx';
import { handInOf } from '../../ui/src/components/review/model.ts';
import { newNoteId, type ReviewNote } from '../../ui/src/components/review/notes.ts';
import { PhoneReview } from '../../ui/src/components/review/phone/PhoneReview.tsx';
import { PdfView } from '../../ui/src/components/review/views/PdfView.tsx';
import { VideoView } from '../../ui/src/components/review/views/VideoView.tsx';
import { setLanguage } from '../../ui/src/i18n/i18n.ts';
import type { Evidence } from '../../ui/src/types.ts';

const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get('theme') ?? 'light';
// The words are set at once: the app's crossfade (a View Transition) would lie over the page, and
// over the pointer, while the pictures are taken.
Object.defineProperty(document, 'startViewTransition', { value: undefined });
setLanguage(query.get('lang') === 'en' ? 'en' : 'es');
const view = query.get('view') ?? 'video';

const file = (
  id: number,
  kind: Evidence['kind'],
  filename: string,
  contentType: string,
): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind,
  filename,
  contentType,
  size: 1000,
  sha256: `sha${id}`,
  caption: null,
  createdAt: '2026-12-22T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});

// The ids the script serves: round 1 under 10, round 2 from 10 on.
const files = [
  file(1, 'image', 'escritorio.png', 'image/png'),
  file(2, 'video', 'transicion.mp4', 'video/mp4'),
  file(3, 'image', 'cargando.gif', 'image/gif'),
  file(4, 'file', 'manual.pdf', 'application/pdf'),
  file(11, 'image', 'escritorio.png', 'image/png'),
  file(12, 'video', 'transicion.mp4', 'video/mp4'),
  file(13, 'image', 'cargando.gif', 'image/gif'),
  file(14, 'file', 'manual.pdf', 'application/pdf'),
  file(15, 'log', 'pruebas.log', 'text/plain'),
];
const roundOf = new Map(files.map((f) => [f.id, f.id < 10 ? 1 : 2]));
const hand = handInOf(files, roundOf);
const renderFile = (f: Evidence) => <pre>{`${f.filename}\n✓ 42 pruebas`}</pre>;

function Desk({ kind }: { kind: 'video' | 'gif' | 'pdf' }) {
  const [notes, setNotes] = useState<ReviewNote[]>([]);
  const item = hand.items.find((i) =>
    kind === 'pdf' ? i.kind === 'pdf' : i.after.filename.endsWith(kind === 'gif' ? '.gif' : '.mp4'),
  );
  const api: ReviewApi = {
    phone: false,
    pin: (on, evidence, anchor) =>
      setNotes((was) => [
        ...was,
        { id: newNoteId(), item: on.key, evidence: evidence.id, anchor, text: 'nota' },
      ]),
    notesOf: (on) => notes.filter((n) => n.item === on.key),
    draft: null,
    size: () => undefined,
    renderFile,
    focus: null,
  };
  if (!item) return null;
  return (
    <ReviewContext.Provider value={api}>
      <div className="rv">
        <div style={{ flex: 1, minHeight: 0 }}>
          {item.kind === 'pdf' ? <PdfView item={item} /> : <VideoView item={item} />}
        </div>
      </div>
    </ReviewContext.Provider>
  );
}

const root = document.getElementById('root') as HTMLElement;
createRoot(root).render(
  view === 'phone' ? (
    <PhoneReview
      open
      onClose={() => undefined}
      files={files}
      roundOf={roundOf}
      at={4}
      canNote
      offline={query.has('offline')}
      renderFile={renderFile}
      decide={{
        seen: 0,
        notices: ['El asistente revisó la entrega: mira el pie de la captura antes de aprobar.'],
        approve: { label: 'Aprobar', onClick: () => undefined },
        back: { label: 'Devolver', direct: true, onClick: async () => null },
      }}
    />
  ) : (
    <Desk kind={view as 'video' | 'gif' | 'pdf'} />
  ),
);
