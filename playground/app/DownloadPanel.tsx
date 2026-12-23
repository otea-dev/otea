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
import { writeDiagram } from '../format/diagram.ts';
import { fullMermaid, writeMermaid } from '../format/mermaid-write.ts';
import { onRoute } from '../play/on-route.ts';
import { Button, Icon, Seg } from '../seams/controls.tsx';
import { copy, save, slug } from './browser.ts';
import { RouteChooser, type Speed } from './RoutePanel.tsx';
import { HOME } from './site.tsx';
import { dress, type Picture } from './view.ts';

// The widest side of a film of a route.
const WIDE = 1600;

export const weight = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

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
      onSaid(
        e instanceof Cancelled
          ? 'Cancelado.'
          : `No se pudo: ${e instanceof Error ? e.message : 'algo falló'}`,
      );
    } finally {
      setProgress(undefined);
    }
  };

  const png = (scale: number) =>
    run(`PNG ${scale}x`, async () => {
      const made = await pngOf(picture, look, scale);
      save(made.blob, `${name}@${scale}x.png`);
      return `PNG de ${made.width} × ${made.height} (${weight(made.blob.size)}).`;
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
      save(new Blob([bytes], { type: 'image/gif' }), `${name}-recorrido.gif`);
      return `GIF de ${films.gif.width} × ${films.gif.height} (${weight(bytes.length)}).`;
    });
  const video = () =>
    run('Video', async (signal, step) => {
      if (!films) return '';
      const made = await videoOf(films.video, step, signal);
      save(made.blob, `${name}-recorrido.${made.ext}`);
      return `Video ${made.ext.toUpperCase()} (${weight(made.blob.size)}).`;
    });
  const file = () =>
    save(new Blob([writeDiagram(doc)], { type: 'application/json' }), `${name}.diagrama.json`);
  const mermaid = () => fullMermaid(text || writeMermaid(doc, dress), doc, dress);

  const film = (ready: Ready, bytes: number | undefined) =>
    `${ready.width} × ${ready.height} · ${ready.seconds.toFixed(0)} s · ${
      bytes === undefined ? 'calculando el peso' : `cerca de ${weight(bytes)}`
    }`;

  return (
    <section className="pg-card dl-float" aria-label="Descargar">
      <header>
        <h2>Descargar</h2>
        <button type="button" className="dl-x" aria-label="Cerrar" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div className="pg-body">
        <h3>Imagen</h3>
        <Seg
          well
          label="Tema"
          value={theme}
          options={[
            { value: 'light', label: 'Claro' },
            { value: 'dark', label: 'Oscuro' },
          ]}
          onChange={setTheme}
        />
        <Seg
          well
          label="Fondo"
          value={background ? 'yes' : 'no'}
          options={[
            { value: 'yes', label: 'Con fondo' },
            { value: 'no', label: 'Sin fondo' },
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
          Llevan el diagrama dentro: se pueden abrir aquí y seguir editando.
        </p>

        <h3>Recorrido en movimiento</h3>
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
              <span data-film="gif">{films ? film(films.gif, films.gifBytes) : 'Preparando'}</span>
            </div>
            {films && !films.kind ? (
              <p className="pg-hint">Este navegador no puede grabar video. El GIF sí funciona.</p>
            ) : (
              <div className="pg-film">
                <Button size="sm" disabled={!films || !!progress} onClick={video}>
                  <Icon name="download" />
                  {films?.kind?.ext === 'webm' ? 'WebM' : 'MP4'}
                </Button>
                <span data-film="video">
                  {films ? film(films.video, films.videoBytes) : 'Preparando'}
                </span>
              </div>
            )}
          </>
        ) : (
          <p className="pg-hint">
            Arma un recorrido de dos pasos o más y aquí sale en GIF y video.
          </p>
        )}

        <h3>El diagrama</h3>
        <div className="pg-row">
          <Button size="sm" onClick={file}>
            Archivo completo (JSON)
          </Button>
          <Button
            size="sm"
            onClick={async () =>
              onSaid((await copy(mermaid())) ? 'Mermaid copiado.' : 'No se pudo copiar.')
            }
          >
            Copiar Mermaid
          </Button>
          <Button
            size="sm"
            onClick={() => save(new Blob([mermaid()], { type: 'text/plain' }), `${name}.mmd`)}
          >
            Mermaid (.mmd)
          </Button>
        </div>

        {/* The one place the page says what Otea is, to somebody who came for the diagram. */}
        <p className="pg-otea">
          En Otea, tus agentes te entregan diagramas como este y los revisas antes de aprobar.{' '}
          <a className="pg-link" href={HOME}>
            Ver qué es Otea
          </a>
        </p>
      </div>
      {progress ? (
        <footer className="pg-progress">
          <span>{progress.what}</span>
          <progress value={progress.part} max={1} aria-label={`Creando ${progress.what}`} />
          <Button size="sm" variant="text" onClick={() => abort.current?.abort()}>
            Cancelar
          </Button>
        </footer>
      ) : null}
    </section>
  );
}
