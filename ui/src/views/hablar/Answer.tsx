import {
  Component,
  createContext,
  lazy,
  type MouseEvent,
  memo,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useAppPick, useKnownItems } from '../../app/context.tsx';
import { apiUrl } from '../../base.ts';
import { t } from '../../i18n/i18n.ts';
import { Dialog } from '../../kit/pop/Dialog.tsx';
import { answerBlocks, keptBlocks } from '../../markdown.ts';
import { closedOf } from '../../written.ts';
import { CodeBlock } from './CodeBlock.tsx';
import { drawDiagram, drawnAlready, look, watchLook } from './diagram.ts';

// Otea's own canvas, loaded only when a message holds a drawing that is near the screen.
const Said = lazy(() => import('../../diagram-live/Said.tsx'));

// What the assistant wrote, drawn: Markdown, code, pictures of the project and diagrams. The words
// being written and the recorded message are drawn by this one piece, so the first takes the place
// of the second without a move.

const pictureUrl = (path: string) =>
  apiUrl(`/api/assistant/picture?path=${encodeURIComponent(path)}`);

// What is open large: a picture of the project or a diagram.
type Large = { src: string; alt: string } | { svg: string };

// Each block is its own element and drawn again only when its own words changed.
const Words = memo(function Words({ html }: { html: string }) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: answerBlocks escapes raw HTML, and drops every address it may not follow or load
  return <div className="md hb-part" dangerouslySetInnerHTML={{ __html: html }} />;
});

// The SVG stands in a shadow root, so its styles never reach the page.
function Svg({ svg }: { svg: string }) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>svg{display:block;margin:0 auto;max-width:100%;height:auto}</style>${svg}`;
  }, [svg]);
  return <span ref={host} className="hb-svg" />;
}

const Drawing = () => <p className="hb-drawing">{t('live.diagram.drawing')}</p>;

// A block nothing can draw: its source, and a line that says so.
const Unread = ({ code }: { code: string }) => (
  <div className="hb-unread">
    <CodeBlock text={code} />
    <p className="hb-drawing">{t('live.diagram.unread')}</p>
  </div>
);

// A drawing that fails (its piece did not load, or it broke) costs its own place, never the thread.
class Kept extends Component<{ code: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <Unread code={this.props.code} /> : this.props.children;
  }
}

// How tall each drawing stood, so one drawn again later keeps its place.
const heights = new Map<string, number>();

// Held back until it is near the screen: a long thread draws only what is about to be read. What it
// draws is told so, to take its room before then where it can work it out from its source.
function Near({
  code,
  children,
}: {
  code: string;
  children: (near: boolean, wait: ReactNode) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((entry) => entry.isIntersecting)) setNear(true);
      },
      // The thread scrolls in a box of its own: only scrollMargin reaches past its edges.
      { rootMargin: '600px', scrollMargin: '600px' } as IntersectionObserverInit,
    );
    watch.observe(element);
    return () => watch.disconnect();
  }, [near]);
  useEffect(() => {
    const element = ref.current;
    if (!near || !element || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      if (element.offsetHeight) heights.set(code, element.offsetHeight);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [near, code]);
  const held = heights.get(code);
  const wait = (
    <div className="hb-drawn-wait" style={held ? { height: held } : undefined}>
      <Drawing />
    </div>
  );
  return (
    <div className="hb-near" ref={ref}>
      <Kept key={code} code={code}>
        <Suspense fallback={wait}>{children(near, wait)}</Suspense>
      </Kept>
    </div>
  );
}

function Diagram({ code, onOpen }: { code: string; onOpen: (large: Large) => void }) {
  const theme = useSyncExternalStore(watchLook, look, () => '');
  const [result, setResult] = useState<{ key: string; svg?: string } | undefined>();
  const key = `${theme}\n${code}`;
  const svg = drawnAlready(code, theme);
  const failed = result?.key === key && result.svg === undefined;
  useEffect(() => {
    let gone = false;
    const key = `${theme}\n${code}`;
    drawDiagram(code, theme).then(
      (svg) => {
        if (!gone) setResult({ key, svg });
      },
      () => {
        if (!gone) setResult({ key });
      },
    );
    return () => {
      gone = true;
    };
  }, [code, theme]);
  if (failed) return <Unread code={code} />;
  if (svg === undefined) return <Drawing />;
  return (
    <button
      type="button"
      className="hb-diagram"
      aria-label={t('live.diagram.open')}
      onClick={() => onOpen({ svg })}
    >
      <Svg svg={svg} />
    </button>
  );
}

// The words under it were stopped by the person: what they left open is drawn closed.
export const CutShort = createContext(false);

export function Answer({ text, writing = false }: { text: string; writing?: boolean }) {
  const cut = useContext(CutShort);
  const drawn = cut ? closedOf(text) : text;
  const openItem = useAppPick((app) => app.openItem);
  const known = useKnownItems();
  // While it is written, the blocks already closed are not read again.
  const [kept] = useState(keptBlocks);
  const blocks = useMemo(
    () =>
      answerBlocks(
        drawn,
        { known, picture: pictureUrl, open: (name) => t('live.picture.open', { name }) },
        kept,
      ),
    [drawn, known, kept],
  );
  const [large, setLarge] = useState<Large | null>(null);
  // The buttons drawn from the words are the controls; their clicks, a key's included, land here.
  const press = (event: MouseEvent<HTMLDivElement>) => {
    const target = (event.target as Element).closest('[data-item], [data-picture]');
    if (!target) return;
    const item = target.getAttribute('data-item');
    if (item !== null) return openItem(item);
    const image = target.querySelector('img');
    if (image) setLarge({ src: image.src, alt: image.alt });
  };
  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: see press */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: see press */}
      <div className="hb-answer" onClick={press}>
        {blocks.map((block, index) =>
          block.kind === 'html' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: words are only ever added at the end
            <Words key={index} html={block.html} />
          ) : block.kind === 'code' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: words are only ever added at the end
            <CodeBlock key={index} text={block.text} />
          ) : // A recorded message that never closed its fence is as whole as it will be.
          !block.whole && writing ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: words are only ever added at the end
            <Drawing key={index} />
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: words are only ever added at the end
            <Near key={index} code={block.text}>
              {(near, waiting) => (
                <Said
                  near={near}
                  waiting={waiting}
                  lang={block.lang}
                  code={block.text}
                  picture={pictureUrl}
                  library={<Diagram code={block.text} onOpen={setLarge} />}
                  unread={<Unread code={block.text} />}
                />
              )}
            </Near>
          ),
        )}
      </div>
      <Dialog
        open={large !== null}
        label={large && 'alt' in large ? large.alt : t('live.diagram')}
        size="lg"
        className="hb-big"
        onClose={() => setLarge(null)}
      >
        {large === null ? null : 'svg' in large ? (
          <div className="hb-big-diagram" data-i>
            <Svg svg={large.svg} />
          </div>
        ) : (
          <img src={large.src} alt={large.alt} data-i />
        )}
        <div className="hb-big-bar">
          <button
            type="button"
            className="btn quiet hb-big-x"
            data-i
            onClick={() => setLarge(null)}
          >
            {t('common.close')}
          </button>
        </div>
      </Dialog>
    </>
  );
}
