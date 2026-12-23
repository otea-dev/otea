// «Código»: the diagram as Mermaid text, beside the drawing. Writing changes the drawing; a line
// that does not read is pointed at and the drawing stays as it was. The lines that hold places,
// looks and routes are out of sight until asked for, and then written and read like the rest.

import { useEffect, useState } from 'react';
import type { Problem } from '../format/mermaid-read.ts';
import { META } from '../format/mermaid-read.ts';
import { Button, Icon } from '../seams/controls.tsx';

type Props = {
  text: string;
  problems: readonly Problem[];
  // Are the lines of positions in `text`?
  full: boolean;
  onFull: (full: boolean) => void;
  onText: (text: string) => void;
  onCopy: () => void;
  onCopyForAgent: () => void;
  onClose: () => void;
};

export function CodePanel(props: Props) {
  const { text, problems, full, onFull, onText, onCopy, onCopyForAgent, onClose } = props;
  const lines = text.split('\n');
  const first = problems[0];
  // Said after a pause: a line half written is not a mistake yet.
  const [late, setLate] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each letter starts the pause again
  useEffect(() => {
    setLate(false);
    const timer = setTimeout(() => setLate(true), 700);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <section className="pg-code dl-float" aria-label="Código">
      <header>
        <h2>Código</h2>
        <button type="button" className="dl-x" aria-label="Cerrar" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div className="pg-editor">
        {/* The words are painted here, line by line with their numbers, and the writing is done in
            a clear box laid exactly over them: so a long line folds and keeps its number. */}
        <div className="pg-sheet">
          <div aria-hidden="true">
            {lines.map((line, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: a line's number is its place
                key={i}
                className="pg-line"
                data-meta={META.test(line) || undefined}
                data-bad={(late && problems.some((p) => p.line === i + 1)) || undefined}
              >
                <span className="pg-no">{i + 1}</span>
                <span className="pg-words">{line || '\u200b'}</span>
              </div>
            ))}
          </div>
          <textarea
            value={text}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label="Diagrama en formato Mermaid"
            aria-invalid={late && !!first}
            onChange={(e) => onText(e.target.value)}
          />
        </div>
      </div>
      <footer>
        <p className="pg-problem" role="status" data-bad={(late && !!first) || undefined}>
          {late && first
            ? `Línea ${first.line}: ${first.text}. El dibujo queda como estaba.`
            : 'Formato Mermaid. Lo que escribas cambia el dibujo.'}
        </p>
        <label className="pg-switch">
          <input type="checkbox" checked={full} onChange={(e) => onFull(e.target.checked)} />
          Ver posiciones y recorridos
        </label>
        {full ? null : (
          <p className="pg-kept">
            Al copiar o descargar van también las posiciones, estilos y recorridos
          </p>
        )}
        <div className="pg-copies">
          <Button size="sm" onClick={onCopy}>
            Copiar para GitHub
          </Button>
          <Button size="sm" onClick={onCopyForAgent}>
            Copiar para un agente
          </Button>
        </div>
      </footer>
    </section>
  );
}
