import { useApp } from '../../app/context.tsx';
import type { Chip } from '../../conversation.ts';
import { t } from '../../i18n/i18n.ts';
import { AgentMark } from '../../kit/index.ts';
import { NodeGlyph } from '../../lanes/NodeGlyph.tsx';

// An item as a line: its node as it looks now, its id, its title and how it stands. It opens the
// item. The head of a topic lists its items with it.
export function ItemKid({ chip }: { chip: Chip }) {
  const app = useApp();
  const body = (
    <>
      {chip.look ? (
        <NodeGlyph look={chip.look} size={22} />
      ) : (
        <i className="hb-draft" aria-hidden="true" />
      )}
      <span className="hb-id">{chip.id}</span>
      {chip.title ? (
        <span className="hb-kt" data-tip={chip.title}>
          {chip.title}
        </span>
      ) : null}
      <span className="hb-kst" data-state={chip.state}>
        {chip.agent ? <AgentMark name={chip.agent} decorative /> : null}
        {t(chip.state, { first: chip.first ?? '' })}
      </span>
    </>
  );
  return chip.look ? (
    <button type="button" className="hb-kid" onClick={() => app.openItem(chip.id)}>
      {body}
    </button>
  ) : (
    <div className="hb-kid">{body}</div>
  );
}
