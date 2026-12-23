// The prototype's page to try it (build.mjs): the task's page (task.tsx) and the assistant's box,
// with the real composer, quick note and mark editor, over a stand-in for the server. Dictation is
// simulated.

import data from 'virtual:anotar';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '../../src/styles/tokens.css';
import '../../src/styles/tokens-legacy.css';
import '../../src/styles/base.css';
import '../../src/kit/kit.css';
import '../../src/icons/icons.css';
import '../../src/styles/frame.css';
import '../../src/styles/lanes.css';
import '../../src/styles/pops.css';
import '../../src/styles/update.css';
import '../../src/styles/shell.css';
import '../../src/styles/rail.css';
import '../../src/styles/prefs.css';
import '../../src/styles/toca.css';
import '../../src/styles/agents.css';
import '../../src/styles/board.css';
import '../../src/styles/pasos.css';
import '../../src/styles/matrix.css';
import '../../src/styles/table.css';
import '../../src/styles/tray.css';
import '../../src/styles/sheet.css';
import '../../src/styles/detail.css';
import '../../src/styles/board-item.css';
import '../../src/styles/responsive.css';
import '../../src/styles/board-review.css';
import '../../src/styles/route.css';
import '../../src/styles/evidence.css';
import '../../src/styles/viewer.css';
import '../../src/styles/review.css';
import '../../src/styles/review-code.css';
import '../../src/styles/review-media.css';
import '../../src/styles/relations.css';
import '../../src/styles/modules.css';
import '../../src/styles/rounds.css';
import '../../src/styles/notes.css';
import '../../src/styles/compare.css';
import '../../src/styles/triage.css';
import '../../src/styles/activity.css';
import '../../src/styles/intake.css';
import '../../src/styles/projects.css';
import '../../src/styles/performance.css';
import '../../src/styles/hablar.css';
import '../../src/styles/topics.css';
import '../../src/styles/scrollbar.css';
import '../../src/styles/bandeja.css';
import '../../src/styles/pairing.css';
import '../../src/styles/brief.css';
import '../../src/styles/empty.css';
import '../../src/styles/studio.css';
import '../../src/styles/studio-preview.css';
import '../../src/styles/studio-home.css';
import '../../src/styles/orb.css';
import '../../src/styles/phone.css';
import '../../src/styles/offline.css';
import '../../src/styles/studio-editor.css';
import '../../src/styles/studio-pair.css';
import '../../src/styles/touch.css';
import '../../src/styles/room.css';
import '../../src/styles/guide.css';
import '../../src/styles/item-v2.css';
import '../../src/styles/item-v2-bar.css';
import '../../src/styles/moments.css';
import '../../src/styles/project-switch.css';
import '../../src/styles/voice.css';
import '../../src/styles/mark.css';
import './harness.css';
import { type MarksInput, markLines, type PictureMarks } from '../../../src/core/marks.ts';
import { AppTestProvider } from '../../src/app/context.tsx';
import { MarkNotes } from '../../src/components/mark/MarkNotes.tsx';
import { NoteCapture } from '../../src/components/NoteCapture.tsx';
import { language, setLanguage, useLanguage } from '../../src/i18n/i18n.ts';
import { trackModality } from '../../src/kit/input-modality.ts';
import { keepFocus } from '../../src/kit/pop/keep-focus.ts';
import { ToastHost } from '../../src/kit/pop/toast.tsx';
import { Seg } from '../../src/kit/Seg.tsx';
import { testApp } from '../../src/shell/test-app.ts';
import { Composer } from '../../src/views/hablar/Composer.tsx';
import { bytesOf, MODELS } from '../../src/voice/catalog.ts';
import { installDictation } from '../../src/voice/controller.ts';
import { RATE } from '../../src/voice/live.ts';
import { mounted, seated, watchSeats } from '../../src/voice/seats.ts';
import { seedSamples, Task, taskFetch } from './task.tsx';

type Lang = 'es' | 'en';
const query = new URLSearchParams(location.search);
const inPhone = query.has('phone');
const firstMode = query.get('mode') === 'talk' ? 'talk' : 'task';
const firstTheme =
  query.get('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

const PAGE = {
  es: {
    where: 'Dónde',
    inTask: 'En la tarea',
    inTalk: 'En el asistente',
    taskTitle: 'Marcar una imagen que adjuntaste a una tarea',
    taskLead:
      'Adjunta una imagen con «Adjuntar» (o usa las de ejemplo). En su miniatura aparece el lápiz: tócalo, marca, escribe y pulsa «Listo». Las marcas quedan debajo de la imagen. El dictado está simulado y nada sale de este archivo.',
    taskPhone:
      'En el teléfono la página de la tarea no tiene «Adjuntar», como en la app: las imágenes ya están puestas.',
    taskExample: 'Adjuntar las imágenes de ejemplo',
    title: 'Marcar una imagen antes de enviarla',
    lead: 'Adjunta una imagen (o pega una captura) y toca su miniatura para marcar zonas con una nota. Marcar es opcional: adjuntar y enviar funcionan como hoy. El dictado está simulado y nada sale de este archivo.',
    example: 'Adjuntar capturas de ejemplo',
    talk: 'Conversación',
    note: 'Nota rápida',
    got: 'Lo que recibe el asistente',
    none: 'Envía el mensaje o la nota y aquí aparece exactamente lo que llega: tus palabras como las escribiste y, bajo cada imagen, sus marcas.',
    yours: 'Cómo queda tu mensaje',
    open: 'Ver la imagen más grande',
    real: 'Un envío real, leído por el asistente',
    realLead: 'La salida de «otea conversation» en un escritorio de prueba, con sus imágenes.',
    language: 'Idioma',
    theme: 'Tema',
    light: 'Claro',
    dark: 'Oscuro',
    view: 'Vista',
    desk: 'Escritorio',
    phone: 'Teléfono',
    spoken: 'El margen se ve apretado.',
  },
  en: {
    where: 'Where',
    inTask: 'In the task',
    inTalk: 'In the assistant',
    taskTitle: 'Mark a picture you attached to a task',
    taskLead:
      'Attach a picture with “Attach” (or use the examples). Its thumbnail carries the pencil: tap it, mark, write and press “Done”. The marks stay under the picture. Dictation is simulated and nothing leaves this file.',
    taskPhone:
      'On the phone the task’s page has no “Attach”, as in the app: the pictures are already there.',
    taskExample: 'Attach the example pictures',
    title: 'Mark a picture before sending it',
    lead: 'Attach a picture (or paste a screenshot) and tap its thumbnail to mark zones, each with a note. Marking is optional: attaching and sending work as today. Dictation is simulated and nothing leaves this file.',
    example: 'Attach the example screenshots',
    talk: 'Conversation',
    note: 'Quick note',
    got: 'What the assistant receives',
    none: 'Send the message or the note and exactly what arrives shows here: your words as you typed them and, under each picture, its marks.',
    yours: 'Your message as it stays',
    open: 'See the picture larger',
    real: 'A real send, as the assistant read it',
    realLead: 'What “otea conversation” printed on a throwaway desk, with its pictures.',
    language: 'Language',
    theme: 'Theme',
    light: 'Light',
    dark: 'Dark',
    view: 'View',
    desk: 'Desktop',
    phone: 'Phone',
    spoken: 'The spacing looks tight.',
  },
} as const;

// ---- the server's stand-in: it keeps what was sent ----
type Got = {
  text: string;
  files: { name: string; kb: number; url: string; marks?: PictureMarks }[];
};
let got: Got | null = null;
const watchers = new Set<() => void>();
const watch = (listener: () => void) => {
  watchers.add(listener);
  return () => void watchers.delete(listener);
};
let sends = 0;
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  // The page's own pictures, already in it.
  if (/^(blob|data):/.test(url)) return realFetch(input, init);
  const task = await taskFetch(url, init, realFetch);
  if (task) return task;
  const body = init?.body;
  let answer: unknown = {};
  if (init?.method === 'POST' && /api\/(conversation\/messages|bandeja)$/.test(url)) {
    const form = body instanceof FormData ? body : null;
    const sent = JSON.parse(String(form ? form.get('message') : body)) as {
      text: string;
      marks?: (MarksInput | null)[];
    };
    const files = (form?.getAll('file') ?? []) as File[];
    // Numbered as the server numbers them: across the files, in their order.
    let n = 0;
    got = {
      text: sent.text,
      files: files.map((file, at) => {
        const own = sent.marks?.[at];
        return {
          name: file.name,
          kb: Math.max(1, Math.round(file.size / 1024)),
          url: URL.createObjectURL(file),
          ...(own ? { marks: { ...own, marks: own.marks.map((m) => ({ ...m, n: ++n })) } } : {}),
        };
      }),
    };
    sends += 1;
    for (const listener of watchers) listener();
    answer = { id: sends, ref: `B-${sends}`, text: sent.text, notes: [] };
  }
  return new Response(JSON.stringify(answer), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};

// ---- dictation's stand-in: a microphone that says one sentence ----
const kept = new Map<string, string>();
installDictation({
  seats: { seated, mounted, watch: watchSeats },
  engine: {
    load: async () => undefined,
    transcribe: async () => PAGE[language()].spoken,
    release: () => undefined,
  },
  mic: async (onChunk) => {
    const talk = setTimeout(() => onChunk(new Float32Array(RATE).fill(0.2)), 700);
    const hush = setTimeout(() => onChunk(new Float32Array(RATE)), 1500);
    return {
      close: () => {
        clearTimeout(talk);
        clearTimeout(hush);
      },
      ready: Promise.resolve(),
    };
  },
  held: async (id) => ({ bytes: bytesOf(MODELS[id]), total: bytesOf(MODELS[id]), complete: true }),
  download: async () => undefined,
  remove: async () => undefined,
  online: () => true,
  storage: {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
  },
  hold: async () => undefined,
  alive: async () => new Set(),
});

async function attachExamples(input: HTMLInputElement | null) {
  if (!input) return;
  const transfer = new DataTransfer();
  for (const sample of data.samples) {
    const [, base64] = sample.url.split(',');
    const bytes = Uint8Array.from(atob(base64 ?? ''), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], sample.name, { type: 'image/png' }));
  }
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function Received({ words }: { words: (typeof PAGE)[Lang] }) {
  const now = useSyncExternalStore(watch, () => got);
  if (!now) return <p>{words.none}</p>;
  const text = [
    ...now.text.split('\n').map((line) => `  ${line}`),
    ...now.files.flatMap((file) => [
      `  attached: ${file.name} (image, ${file.kb} KB): <otea>/data/<project>/files/${file.name}`,
      ...(file.marks ? markLines(file.marks, '    ') : []),
    ]),
  ].join('\n');
  return (
    <>
      <Sent text={text} images={now.files.map((file) => file.url)} words={words} />
      <h2>{words.yours}</h2>
      <div className="hb px-card">
        <p className="px-words">{now.text}</p>
        <div className="hb-files">
          {now.files.map((file) => (
            <div key={file.url} className="hb-marked">
              <button type="button" className="hb-pic" aria-label={file.name}>
                <img src={file.url} alt="" />
              </button>
              {file.marks ? <MarkNotes marks={file.marks} name={file.name} /> : null}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Sent({
  text,
  images,
  words,
}: {
  text: string;
  images: readonly string[];
  words: (typeof PAGE)[Lang];
}) {
  const [large, setLarge] = useState<string>();
  return (
    <>
      <pre>{text}</pre>
      <div className="px-images">
        {images.map((url) => (
          <button
            key={url}
            type="button"
            aria-label={words.open}
            aria-pressed={large === url}
            onClick={() => setLarge(large === url ? undefined : url)}
          >
            <img src={url} alt="" />
          </button>
        ))}
      </div>
    </>
  );
}

function Page() {
  const language = useLanguage();
  const [theme, chooseTheme] = useState(firstTheme);
  const [view, setView] = useState('desk');
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = language;
  }, [theme, language]);
  useEffect(() => {
    const sized = () => setWidth(window.innerWidth);
    window.addEventListener('resize', sized);
    return () => window.removeEventListener('resize', sized);
  }, []);
  const [mode, setMode] = useState(firstMode);
  const words = PAGE[language];
  const desk = data.desk[language];
  const app = testApp({
    phone: width <= 720,
    project: { id: 'anotar-proto', name: 'Harbor', icon: null },
    route: { view: 'hablar' },
  });
  const where = (
    <div className="px-controls">
      <Seg
        label={words.where}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'task', label: words.inTask },
          { value: 'talk', label: words.inTalk },
        ]}
      />
    </div>
  );
  const controls = (
    <div className="px-controls">
      <Seg
        label={words.language}
        value={language}
        onChange={setLanguage}
        options={[
          { value: 'es', label: 'Español' },
          { value: 'en', label: 'English' },
        ]}
      />
      <Seg
        label={words.theme}
        value={theme}
        onChange={chooseTheme}
        options={[
          { value: 'light', label: words.light },
          { value: 'dark', label: words.dark },
        ]}
      />
      <Seg
        label={words.view}
        value={view}
        onChange={setView}
        options={[
          { value: 'desk', label: words.desk },
          { value: 'phone', label: words.phone },
        ]}
      />
    </div>
  );
  return (
    <AppTestProvider value={app}>
      <main className="px" data-mode={mode} data-framed={inPhone || undefined}>
        {inPhone ? null : (
          <>
            {where}
            <h1>{mode === 'task' ? words.taskTitle : words.title}</h1>
            <p>{mode === 'task' ? words.taskLead : words.lead}</p>
            {width > 720 ? controls : null}
          </>
        )}
        {view === 'phone' && !inPhone ? (
          <>
            {mode === 'task' ? <p>{words.taskPhone}</p> : null}
            <iframe
              key={`${language}-${theme}-${mode}`}
              className="px-phone"
              title={words.phone}
              src={`${location.pathname}?phone&lang=${language}&theme=${theme}&mode=${mode}`}
            />
          </>
        ) : mode === 'task' ? (
          <>
            {width > 720 ? (
              <p>
                <button
                  type="button"
                  className="btn primary sm"
                  onClick={() =>
                    attachExamples(document.querySelector('.ev-attach + input[type=file]'))
                  }
                >
                  {words.taskExample}
                </button>
              </p>
            ) : inPhone ? null : (
              <p>{words.taskPhone}</p>
            )}
            <Task phone={width <= 720} />
          </>
        ) : (
          <div>
            <h2>{words.talk}</h2>
            <p>
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  attachExamples(document.querySelector('.hb-composer input[type=file]'))
                }
              >
                {words.example}
              </button>
            </p>
            <div className="hb">
              <section className="hb-main">
                <Composer onSent={() => undefined} />
              </section>
            </div>
            <h2>{words.note}</h2>
            <div className="px-card">
              <NoteCapture onSent={() => undefined} />
            </div>
            <h2>{words.got}</h2>
            <Received words={words} />
            {desk ? (
              <>
                <h2>{words.real}</h2>
                <p>{words.realLead}</p>
                <Sent text={desk.text} images={desk.images} words={words} />
              </>
            ) : null}
          </div>
        )}
      </main>
      <ToastHost />
    </AppTestProvider>
  );
}

setLanguage(query.get('lang') === 'en' ? 'en' : 'es');
// A phone's page has no «Adjuntar»: its pictures are there from the start.
if (window.innerWidth <= 720) seedSamples();
trackModality();
keepFocus();
const root = document.getElementById('root');
if (root) createRoot(root).render(<Page />);
