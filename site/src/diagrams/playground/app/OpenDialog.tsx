// «Abrir»: any file this page gives, a pasted Mermaid text, an example or a blank sheet.

import { useEffect, useRef, useState } from 'react';
import { EXAMPLES } from '../examples.ts';
import { type Diagram, emptyDiagram, IMAGE_BYTES } from '../format/diagram.ts';
import { type Opened, openBytes, openText } from '../format/open.ts';
import { Button, Icon } from '../seams/controls.tsx';
import { say } from '../seams/lang.ts';

export async function openFile(file: File): Promise<Opened> {
  if (file.size > IMAGE_BYTES)
    return { ok: false, why: say('El archivo es demasiado grande.', 'The file is too large.') };
  return openBytes(new Uint8Array(await file.arrayBuffer()));
}

export const blank = (): Diagram => ({
  ...emptyDiagram(),
  nodes: [{ id: say('caja', 'box'), label: say('Caja nueva', 'New box') }],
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
    <dialog
      ref={dialog}
      className="pg-open"
      aria-label={say('Abrir un diagrama', 'Open a diagram')}
      onClose={onClose}
    >
      <header>
        <h2>{say('Abrir un diagrama', 'Open a diagram')}</h2>
        <button
          type="button"
          className="dl-x"
          aria-label={say('Cerrar', 'Close')}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <label className="pg-drop">
        <b>
          {say('Elige un archivo o suéltalo en la página', 'Choose a file or drop it on the page')}
        </b>
        <span>
          {say(
            'PNG o SVG exportado desde aquí, JSON o Mermaid',
            'A PNG or SVG exported from here, JSON or Mermaid',
          )}
        </span>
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
        aria-label={say('Pega un diagrama Mermaid', 'Paste a Mermaid diagram')}
        placeholder={say(
          'O pega Mermaid:\nflowchart LR\n  A[Pedido] --> B[Pago]',
          'Or paste Mermaid:\nflowchart LR\n  A[Order] --> B[Payment]',
        )}
        onChange={(e) => setPasted(e.target.value)}
      />
      <div className="pg-row">
        <Button size="sm" disabled={!pasted.trim()} onClick={() => onOpened(openText(pasted))}>
          {say('Abrir lo pegado', 'Open what was pasted')}
        </Button>
      </div>
      <h3>{say('Ejemplos', 'Examples')}</h3>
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
          {say('En blanco', 'Blank')}
        </Button>
      </div>
    </dialog>
  );
}
