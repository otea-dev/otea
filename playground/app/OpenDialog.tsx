// «Abrir»: any file this page gives, a pasted Mermaid text, an example or a blank sheet.

import { useEffect, useRef, useState } from 'react';
import { EXAMPLES } from '../examples.ts';
import { type Diagram, emptyDiagram, IMAGE_BYTES } from '../format/diagram.ts';
import { type Opened, openBytes, openText } from '../format/open.ts';
import { Button, Icon } from '../seams/controls.tsx';

export async function openFile(file: File): Promise<Opened> {
  if (file.size > IMAGE_BYTES) return { ok: false, why: 'El archivo es demasiado grande.' };
  return openBytes(new Uint8Array(await file.arrayBuffer()));
}

export const blank = (): Diagram => ({
  ...emptyDiagram(),
  nodes: [{ id: 'caja', label: 'Caja nueva' }],
});

type Props = {
  onOpened: (opened: Opened) => void;
  onClose: () => void;
};

export function OpenDialog({ onOpened, onClose }: Props) {
  const [pasted, setPasted] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} className="pg-open" aria-label="Abrir un diagrama" onClose={onClose}>
      <header>
        <h2>Abrir un diagrama</h2>
        <button type="button" className="dl-x" aria-label="Cerrar" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <label className="pg-drop">
        <b>Elige un archivo o suéltalo en la página</b>
        <span>PNG o SVG exportado desde aquí, JSON o Mermaid</span>
        <input
          type="file"
          accept=".json,.png,.svg,.mmd,.mermaid,.md,.txt"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) onOpened(await openFile(file));
            e.target.value = '';
          }}
        />
      </label>
      <textarea
        value={pasted}
        rows={5}
        spellCheck={false}
        aria-label="Pega un diagrama Mermaid"
        placeholder={'O pega Mermaid:\nflowchart LR\n  A[Pedido] --> B[Pago]'}
        onChange={(e) => setPasted(e.target.value)}
      />
      <div className="pg-row">
        <Button size="sm" disabled={!pasted.trim()} onClick={() => onOpened(openText(pasted))}>
          Abrir lo pegado
        </Button>
      </div>
      <h3>Ejemplos</h3>
      <div className="pg-row">
        {EXAMPLES.map((example) => (
          <Button
            key={example.title}
            size="sm"
            onClick={() => onOpened({ ok: true, diagram: example })}
          >
            {example.title}
          </Button>
        ))}
        <Button size="sm" variant="text" onClick={() => onOpened({ ok: true, diagram: blank() })}>
          En blanco
        </Button>
      </div>
    </dialog>
  );
}
