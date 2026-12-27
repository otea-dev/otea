// A drawing the assistant wrote in the conversation: the reader's own canvas, still, sized to the
// message. A tap opens it large, to move round, zoom, search and play its story. Nothing of it is
// reviewed, edited or kept, and its pictures load from the project's own route or are words.

import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type DiagramDoc, readDiagramDoc, readDiagramJson } from '../../../src/core/diagram.ts';
import type { SaidLang } from '../../../src/core/said-diagrams.ts';
import { Enlarged } from '../components/evidence/DiagramView.tsx';
import { t } from '../i18n/i18n.ts';
import { projectPath } from '../markdown.ts';
import { mayLoad } from '../views/hablar/diagram.ts';
import type { Pictures } from './model.ts';
import Still from './Still.tsx';

// Under this width a drawing is laid out as on a phone; over it, a story plays where it stands.
const NARROW = 520;

const read = (lang: SaidLang, code: string) =>
  lang === 'diagram' ? readDiagramJson(code, { said: true }) : readDiagramDoc(code, 'said.mmd');

// What it is called to whoever does not see it: its title, why it has its form, else its boxes.
const nameOf = (doc: DiagramDoc): string =>
  doc.title ??
  doc.why ??
  doc.nodes
    .slice(0, 4)
    .map((node) => node.label)
    .join(', ');

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Where nothing is laid out there is no width to judge by.
    const measure = () => setWidth(element.clientWidth || undefined);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return { ref, width };
}

function Drawn({
  doc,
  code,
  picture,
  near,
}: {
  near: boolean;
  doc: DiagramDoc;
  code: string;
  picture: (path: string) => string;
}) {
  const { ref, width } = useWidth();
  const narrow = width !== undefined && width < NARROW;
  const pictures = useMemo<Pictures>(
    () =>
      Object.fromEntries(
        doc.nodes.flatMap(({ image }) => {
          const path = image === undefined ? undefined : projectPath(image);
          return path === undefined ? [] : [[image as string, picture(path)]];
        }),
      ),
    [doc, picture],
  );
  const steps = doc.story?.length ?? 0;
  // The player where it fits; else the story opens large.
  const inline = steps > 0 && !narrow;
  const [large, setLarge] = useState<'drawing' | 'story'>();
  const name = nameOf(doc);
  return (
    <div className="hb-drawn" data-narrow={narrow || undefined} ref={ref}>
      <div className="hb-drawn-card">
        <Still
          file={code}
          doc={doc}
          before={undefined}
          from={pictures}
          narrow={narrow}
          // The card's padding and border are not the drawing's.
          room={width === undefined ? undefined : width - (narrow ? 2 : 14)}
          play={inline}
          wait={!near}
          more={
            <button
              type="button"
              className="hb-drawn-more t-cap"
              onClick={() => setLarge('drawing')}
            >
              {t('live.diagram.more')}
            </button>
          }
          cover={
            <button
              type="button"
              className="hb-drawn-open"
              aria-label={`${t('live.diagram.open')}: ${name}`}
              onClick={() => setLarge('drawing')}
            />
          }
        />
      </div>
      {steps > 0 && !inline ? (
        <button type="button" className="dg-story t-cap" onClick={() => setLarge('story')}>
          {t('live.story.has', { count: steps })}
        </button>
      ) : null}
      {large ? (
        <Enlarged
          open
          onClose={() => setLarge(undefined)}
          drawing={{ file: name, doc, before: undefined, from: pictures }}
          telling={large === 'story'}
          find
        />
      ) : null}
    </div>
  );
}

export default function Said({
  lang,
  code,
  picture,
  library,
  unread,
  near,
  waiting,
}: {
  // Near the screen: what is far from it takes its room and is not drawn.
  near: boolean;
  waiting: ReactNode;
  lang: SaidLang;
  code: string;
  picture: (path: string) => string;
  // What draws a Mermaid block Otea does not read, and what stands for one nothing can draw.
  library: ReactNode;
  unread: ReactNode;
}) {
  const doc = useMemo(() => {
    const got = read(lang, code);
    return got.ok ? got.doc : undefined;
  }, [lang, code]);
  // A Mermaid source that would load anything is left to the library's way, which shows it as code.
  if (lang === 'mermaid' && (!doc || mayLoad(code))) return near ? library : waiting;
  return doc ? <Drawn doc={doc} code={code} picture={picture} near={near} /> : unread;
}
