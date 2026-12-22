// The PDF engine (Mozilla's pdf.js), loaded only when a PDF is opened. Its worker is a file of this
// build, never fetched from elsewhere. A page is drawn as a picture: no scripts, no forms, no links
// run from the file.
// A browser before Chrome 140 gets pdf.js's legacy build, which carries its own polyfills (DR2-3).
import { pdfBuild } from './pdf-view.ts';

type PdfLib = typeof import('pdfjs-dist');

let loading: Promise<PdfLib> | undefined;

function pdfLib(): Promise<PdfLib> {
  loading ??= (
    pdfBuild() === 'modern'
      ? Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
      : Promise.all([
          import('pdfjs-dist/legacy/build/pdf.mjs') as Promise<PdfLib>,
          import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
        ])
  ).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
  return loading;
}

export type PdfPage = { width: number; height: number };

export type OpenPdf = {
  pages: PdfPage[];
  // Draws page `at` (from 0) into `canvas` at `scale`, sharp on this screen. Resolves when drawn;
  // a later draw of the same canvas cancels this one.
  draw(at: number, canvas: HTMLCanvasElement, scale: number): Promise<void>;
  // The words of page `at`, as the file orders them (a review's text redline).
  text(at: number): Promise<TextItem[]>;
  // Lets go of what the engine keeps of page `at` once nothing more is asked of it for now.
  forget(at: number): Promise<void>;
  close(): void;
};

export type TextItem = { str: string; hasEOL: boolean; height: number; transform: number[] };

export async function openPdf(bytes: ArrayBuffer): Promise<OpenPdf> {
  const { AnnotationMode, getDocument } = await pdfLib();
  const task = getDocument({ data: new Uint8Array(bytes), enableXfa: false });
  const doc = await task.promise;
  const pages: PdfPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const viewport = (await doc.getPage(n)).getViewport({ scale: 1 });
    pages.push({ width: viewport.width, height: viewport.height });
  }
  const drawing = new WeakMap<HTMLCanvasElement, { cancel(): void }>();
  return {
    pages,
    async draw(at, canvas, scale) {
      drawing.get(canvas)?.cancel();
      const page = await doc.getPage(at + 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const viewport = page.getViewport({ scale: scale * dpr });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const render = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
      drawing.set(canvas, render);
      try {
        await render.promise;
      } catch (error) {
        if ((error as { name?: string }).name !== 'RenderingCancelledException') throw error;
      }
    },
    async text(at) {
      const content = await (await doc.getPage(at + 1)).getTextContent();
      return content.items.flatMap((item) => ('str' in item ? [item as TextItem] : []));
    },
    async forget(at) {
      (await doc.getPage(at + 1)).cleanup();
    },
    close() {
      void task.destroy();
    },
  };
}
