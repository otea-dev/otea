// «Código»: the diagram as Mermaid text, beside the drawing. Writing changes the drawing; a line
// that does not read is pointed at and the drawing stays as it was.

import { useEffect, useRef, useState } from 'react';
import type { Problem } from '../format/mermaid-read.ts';
import { Button, Icon } from '../seams/controls.tsx';

type Props = {
  text: string;
  problems: readonly Problem[];
  onText: (text: string) => void;
  onCopy: () => void;
  onClose: () => void;
};

export function CodePanel({ text, problems, onText, onCopy, onClose }: Props) {
  const gutter = useRef<HTMLDivElement>(null);
  const lines = text.split('\n').length;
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
        <div ref={gutter} className="pg-gutter" aria-hidden="true">
          {Array.from({ length: lines }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a line's number is its place
            <span key={i} data-bad={(late && problems.some((p) => p.line === i + 1)) || undefined}>
              {i + 1}
            </span>
          ))}
        </div>
        <textarea
          value={text}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          aria-label="Diagrama en formato Mermaid"
          aria-invalid={late && !!first}
          onChange={(e) => onText(e.target.value)}
          onScroll={(e) => {
            if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
          }}
        />
      </div>
      <footer>
        <p className="pg-problem" role="status" data-bad={(late && !!first) || undefined}>
          {late && first
            ? `Línea ${first.line}: ${first.text}. El dibujo queda como estaba.`
            : 'Formato Mermaid. Lo que escribas cambia el dibujo.'}
        </p>
        <Button size="sm" onClick={onCopy}>
          Copiar para GitHub
        </Button>
      </footer>
    </section>
  );
}
