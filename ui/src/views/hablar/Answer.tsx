import {
  createContext,
  type MouseEvent,
  memo,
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

function Diagram({
  code,
  whole,
  onOpen,
}: {
  code: string;
  whole: boolean;
  onOpen: (large: Large) => void;
}) {
  const theme = useSyncExternalStore(watchLook, look, () => '');
  const [result, setResult] = useState<{ key: string; svg?: string } | undefined>();
  const key = `${theme}\n${code}`;
  const svg = drawnAlready(code, theme);
  const failed = result?.key === key && result.svg === undefined;
  useEffect(() => {
    if (!whole) return;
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
  }, [code, whole, theme]);
  if (failed) return <CodeBlock text={code} />;
  if (!whole || svg === undefined) return <p className="hb-drawing">{t('live.diagram.drawing')}</p>;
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
          ) : (
            <Diagram
              // biome-ignore lint/suspicious/noArrayIndexKey: words are only ever added at the end
              key={index}
              code={block.text}
              // A recorded message that never closed its fence is as whole as it will be.
              whole={block.whole || !writing}
              onOpen={setLarge}
            />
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
