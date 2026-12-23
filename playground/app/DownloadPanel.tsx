// «Descargar»: the picture, the route moving, and the diagram itself, each said with its size before
// it is made.

import { useEffect, useRef, useState } from 'react';
import {
  Cancelled,
  GIF_FPS,
  gifEstimate,
  gifOf,
  movieOf,
  pngOf,
  type Ready,
  svgOf,
  VIDEO_FPS,
  type VideoKind,
  videoEstimate,
  videoKind,
  videoOf,
} from '../export/files.ts';
import type { Theme } from '../export/palette.ts';
import { DEFAULT_STYLE, type Diagram, writeShared } from '../format/diagram.ts';
import { fullMermaid, writeMermaid } from '../format/mermaid-write.ts';
import { onRoute } from '../play/on-route.ts';
import { Button, Icon, Seg } from '../seams/controls.tsx';
import { say } from '../seams/lang.ts';
import { copy, save, slug } from './browser.ts';
import { RouteChooser, type Speed } from './RoutePanel.tsx';
import { HOME } from './site.tsx';
import { dress, type Picture } from './view.ts';

// The widest side of a film of a route.
const WIDE = 1600;

export const weight = (bytes: number): string => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = (bytes / 1024 / 1024).toFixed(1);
  return `${say(mb.replace('.', ','), mb)} MB`;
};

// Otea reads no diagram file over this, nor zones deeper than six.
const OTEA_BYTES = 256 * 1024;

function depth(doc: Diagram, zone: string | undefined): number {
  const up = doc.zones.find((z) => z.id === zone);
  return up ? 1 + depth(doc, up.parent) : 0;
}

// The file as it is handed over: without its indents when only that way is it small enough.
function shared(doc: Diagram): { text: string; big: boolean; deep: boolean } {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  let text = writeShared(doc);
  if (bytes(text) > OTEA_BYTES) text = writeShared(doc, 0);
  return {
    text,
    big: bytes(text) > OTEA_BYTES,
    deep: doc.zones.some((z) => depth(doc, z.id) > 6),
  };
}

// What the file holds that Otea has no field for, said beside its button: nothing is lost without
// being told.
export function onlyHere(doc: Diagram): string {
  const { big, deep } = shared(doc);
  if (big || deep)
    return say(
      `Otea no va a leer este archivo: ${big ? 'pesa más de 256 KB' : 'tiene más de 6 zonas una dentro de otra'}. Aquí se abre igual.`,
      `Otea will not read this file: ${big ? 'it is over 256 KB' : 'it nests more than 6 zones'}. It still opens here.`,
    );
  const restyled =
    (['colour', 'kinds', 'icons'] as const).some((k) => doc.style[k] !== DEFAULT_STYLE[k]) ||
    doc.edges.some((e) => e.width || e.headless || e.color === 'none') ||
    doc.nodes.some((n) => n.color === 'none' || n.icon === 'none');
  const walks = doc.routes.length;
  const parts = [
    say('los lugares', 'positions'),
    Object.keys(doc.paths).length ? say('las flechas a mano', 'hand-shaped arrows') : '',
    walks > 1 ? say('los recorridos', 'walkthroughs') : '',
    walks === 1 ? say('el recorrido', 'the walkthrough') : '',
    restyled ? say('parte del estilo', 'some of the style') : '',
  ].filter(Boolean);
  const last = parts.pop() as string;
  const list = parts.length ? `${parts.join(', ')} ${say('y', 'and')} ${last}` : last;
  return say(
    `Otea lee cajas, flechas y zonas; ${list} solo se ven al abrirlo aquí.`,
    `Otea reads boxes, arrows and zones; ${list} only show when you open it here.`,
  );
}

type Films = {
  gif: Ready;
  video: Ready;
  kind: VideoKind | undefined;
  gifBytes?: number;
  videoBytes?: number;
};

type Props = {
  picture: Picture;
  // The code panel's text, so that what is copied keeps the person's comments and order.
  text: string;
  theme: Theme;
  routeId: string | undefined;
  onRoute: (id: string) => void;
  speed: Speed;
  onSaid: (said: string) => void;
  onClose: () => void;
};

export function DownloadPanel(props: Props) {
  const { picture, text, routeId, speed, onSaid, onClose } = props;
  const [theme, setTheme] = useState<Theme>(props.theme);
  const [background, setBackground] = useState(true);
  const look = { theme, background };
  const { doc } = picture;
  const route = doc.routes.find((r) => r.id === routeId) ?? doc.routes[0];
  const playable = !!route && route.steps.length > 1;
  const [films, setFilms] = useState<Films | undefined>();
  const [progress, setProgress] = useState<{ what: string; part: number } | undefined>();
  const abort = useRef<AbortController | undefined>(undefined);
  const name = slug(doc.title);

  // What each film would be, worked out when the panel is open and at rest.
  useEffect(() => {
    setFilms(undefined);
    if (!route || route.steps.length < 2) return;
    const gone = new AbortController();
    const timer = setTimeout(async () => {
      const on = onRoute(picture, route);
      const options = { theme, background: true, speed: Number(speed), wide: WIDE };
      const gif = await movieOf(picture, on, options, GIF_FPS);
      const video = await movieOf(picture, on, options, VIDEO_FPS);
      const kind = await videoKind(video);
      if (gone.signal.aborted) return;
      setFilms({ gif, video, kind });
      const gifBytes = await gifEstimate(gif);
      if (gone.signal.aborted) return;
      setFilms({ gif, video, kind, gifBytes });
      const videoBytes = kind ? await videoEstimate(video).catch(() => undefined) : undefined;
      if (gone.signal.aborted || videoBytes === undefined) return;
      setFilms({ gif, video, kind, gifBytes, videoBytes });
    }, 350);
    return () => {
      gone.abort();
      clearTimeout(timer);
    };
  }, [picture, route, theme, speed]);

  useEffect(() => () => abort.current?.abort(), []);

  const run = async (
    what: string,
    make: (signal: AbortSignal, progress: (d: number, t: number) => void) => Promise<string>,
  ) => {
    const mine = new AbortController();
    abort.current = mine;
    setProgress({ what, part: 0 });
    try {
      onSaid(await make(mine.signal, (done, total) => setProgress({ what, part: done / total })));
    } catch (e) {
      const why = e instanceof Error ? e.message : say('algo falló', 'something failed');
      onSaid(
        e instanceof Cancelled
          ? say('Cancelado.', 'Cancelled.')
          : say(`No se pudo: ${why}`, `It could not be done: ${why}`),
      );
    } finally {
      setProgress(undefined);
    }
  };

  const png = (scale: number) =>
    run(`PNG ${scale}x`, async () => {
      const made = await pngOf(picture, look, scale);
      save(made.blob, `${name}@${scale}x.png`);
      return `PNG ${say('de', 'of')} ${made.width} × ${made.height} (${weight(made.blob.size)}).`;
    });
  const svg = () =>
    run('SVG', async () => {
      const made = await svgOf(picture, look);
      save(made.blob, `${name}.svg`);
      return `SVG (${weight(made.blob.size)}).`;
    });
  const gif = () =>
    run('GIF', async (signal, step) => {
      if (!films) return '';
      const bytes = await gifOf(films.gif, step, signal);
      save(new Blob([bytes], { type: 'image/gif' }), `${name}-${say('recorrido', 'walk')}.gif`);
      return `GIF ${say('de', 'of')} ${films.gif.width} × ${films.gif.height} (${weight(bytes.length)}).`;
    });
  const video = () =>
    run('Video', async (signal, step) => {
      if (!films) return '';
      const made = await videoOf(films.video, step, signal);
      save(made.blob, `${name}-${say('recorrido', 'walk')}.${made.ext}`);
      return `Video ${made.ext.toUpperCase()} (${weight(made.blob.size)}).`;
    });
  const file = () =>
    save(new Blob([shared(doc).text], { type: 'application/json' }), `${name}.diagram.json`);
  const mermaid = () => fullMermaid(text || writeMermaid(doc, dress), doc, dress);

  const film = (ready: Ready, bytes: number | undefined) =>
    `${ready.width} × ${ready.height} · ${ready.seconds.toFixed(0)} s · ${
      bytes === undefined
        ? say('calculando el peso', 'working out the size')
        : `${say('cerca de', 'about')} ${weight(bytes)}`
    }`;
  const preparing = say('Preparando', 'Getting ready');

  return (
    <section className="pg-card dl-float" aria-label={say('Descargar', 'Download')}>
      <header>
        <h2>{say('Descargar', 'Download')}</h2>
        <button
          type="button"
          className="dl-x"
          aria-label={say('Cerrar', 'Close')}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="pg-body">
        <h3>{say('Imagen', 'Picture')}</h3>
        <Seg
          well
          label={say('Tema', 'Theme')}
          value={theme}
          options={[
            { value: 'light', label: say('Claro', 'Light') },
            { value: 'dark', label: say('Oscuro', 'Dark') },
          ]}
          onChange={setTheme}
        />
        <Seg
          well
          label={say('Fondo', 'Background')}
          value={background ? 'yes' : 'no'}
          options={[
            { value: 'yes', label: say('Con fondo', 'With ground') },
            { value: 'no', label: say('Sin fondo', 'Transparent') },
          ]}
          onChange={(v) => setBackground(v === 'yes')}
        />
        <div className="pg-row">
          {[1, 2, 3].map((scale) => (
            <Button key={scale} size="sm" disabled={!!progress} onClick={() => png(scale)}>
              PNG {scale}x
            </Button>
          ))}
          <Button size="sm" disabled={!!progress} onClick={svg}>
            SVG
          </Button>
        </div>
        <p className="pg-hint">
          {say(
            'Llevan el diagrama dentro: se pueden abrir aquí y seguir editando.',
            'They carry the diagram inside: open them here and keep editing.',
          )}
        </p>

        <h3>{say('Recorrido en movimiento', 'The walkthrough, moving')}</h3>
        {playable ? (
          <>
            {doc.routes.length > 1 ? (
              <RouteChooser routes={doc.routes} value={route?.id} onPick={props.onRoute} />
            ) : null}
            <div className="pg-film">
              <Button size="sm" disabled={!films || !!progress} onClick={gif}>
                <Icon name="download" />
                GIF
              </Button>
              <span data-film="gif">{films ? film(films.gif, films.gifBytes) : preparing}</span>
            </div>
            {films && !films.kind ? (
              <p className="pg-hint">
                {say(
                  'Este navegador no puede grabar video. El GIF sí funciona.',
                  'This browser cannot record video. The GIF works.',
                )}
              </p>
            ) : (
              <div className="pg-film">
                <Button size="sm" disabled={!films || !!progress} onClick={video}>
                  <Icon name="download" />
                  {films?.kind?.ext === 'webm' ? 'WebM' : 'MP4'}
                </Button>
                <span data-film="video">
                  {films ? film(films.video, films.videoBytes) : preparing}
                </span>
              </div>
            )}
          </>
        ) : (
          <p className="pg-hint">
            {say(
              'Arma un recorrido de dos pasos o más y aquí sale en GIF y video.',
              'Set up a walkthrough of two steps or more and get it here as GIF and video.',
            )}
          </p>
        )}

        <h3>{say('El diagrama', 'The diagram')}</h3>
        <div className="pg-row">
          <Button size="sm" onClick={file}>
            {say('Archivo completo (JSON)', 'Full file (JSON)')}
          </Button>
          <Button
            size="sm"
            onClick={async () =>
              onSaid(
                (await copy(mermaid()))
                  ? say('Mermaid copiado.', 'Mermaid copied.')
                  : say('No se pudo copiar.', 'It could not be copied.'),
              )
            }
          >
            {say('Copiar Mermaid', 'Copy Mermaid')}
          </Button>
          <Button
            size="sm"
            onClick={() => save(new Blob([mermaid()], { type: 'text/plain' }), `${name}.mmd`)}
          >
            Mermaid (.mmd)
          </Button>
        </div>
        <p className="pg-hint">{onlyHere(doc)}</p>

        {/* The one place the page says what Otea is, to somebody who came for the diagram. */}
        <p className="pg-otea">
          {say(
            'En Otea, tus agentes te entregan diagramas como este y los revisas antes de aprobar.',
            'In Otea, your agents hand you diagrams like this one and you review them before approving.',
          )}{' '}
          <a className="pg-link" href={HOME}>
            {say('Ver qué es Otea', 'See what Otea is')}
          </a>
        </p>
      </div>
      {progress ? (
        <footer className="pg-progress">
          <span>{progress.what}</span>
          <progress
            value={progress.part}
            max={1}
            aria-label={say(`Creando ${progress.what}`, `Making ${progress.what}`)}
          />
          <Button size="sm" variant="text" onClick={() => abort.current?.abort()}>
            {say('Cancelar', 'Cancel')}
          </Button>
        </footer>
      ) : null}
    </section>
  );
}
