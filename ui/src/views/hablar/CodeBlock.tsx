import { useCopy } from '../../components/AgentPrompt.tsx';
import { CopyGlyph } from '../../components/CopyCommand.tsx';
import { t } from '../../i18n/i18n.ts';

// A diff or a table is read by its columns: wrapped, its lines no longer line up, so it keeps its
// width and scrolls sideways. Anything else (prose for another agent, a command, a list) wraps.
export function wrapsWell(text: string): boolean {
  const lines = text.split('\n');
  const diff = lines.some((line) => /^(@@ |diff --git |\+\+\+ |--- )/.test(line));
  const table = lines.filter((line) => (line.match(/\|/g)?.length ?? 0) >= 2).length >= 2;
  return !diff && !table;
}

// The code a reply fenced: wrapped at the column's width with its line breaks and indentation kept, and
// an always-visible, quiet «Copiar» in the box's corner, above the text (never over it), that copies
// the text exactly as it was written, whatever way it is wrapped on screen.
export function CodeBlock({ text }: { text: string }) {
  const [copied, copy] = useCopy(text);
  return (
    <div className="hb-codebox" data-scroll={wrapsWell(text) ? undefined : ''}>
      <div className="hb-codebar">
        <button type="button" className="hb-ccopy" onClick={copy}>
          <CopyGlyph />
          {copied ? t('hablar.block.copied') : t('hablar.block.copy')}
        </button>
      </div>
      <pre className="hb-code">{text}</pre>
    </div>
  );
}
