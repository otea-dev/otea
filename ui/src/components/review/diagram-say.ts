import type { Proposal } from '../../../../src/core/note-place.ts';
import { t } from '../../i18n/i18n.ts';

// A change the person proposes to a diagram, in their language: what was asked for, with the names
// the diagram had when it was asked (the server keeps them with the note; ids where it has none).
// The agent reads the same change in English from the server (core/note-place.ts).
export function proposalSay(p: Proposal): string {
  switch (p.op) {
    case 'add-edge': {
      const ends = { from: p.fromName ?? p.from, to: p.toName ?? p.to };
      const said = p.label
        ? t('live.say.addEdgeLabel', { ...ends, label: p.label })
        : t('live.say.addEdge', ends);
      return !p.style || p.style === 'sync' ? said : `${said} (${t(`live.style.${p.style}`)})`;
    }
    case 'add-node':
      return p.zone === undefined
        ? t('live.say.addNode', { name: p.label })
        : t('live.say.addNodeIn', { name: p.label, zone: p.zoneName ?? p.zone });
    case 'move-zone': {
      const name = p.name ?? p.node;
      return p.zone === undefined
        ? t('live.say.moveOut', { name })
        : t('live.say.moveZone', { name, zone: p.zoneName ?? p.zone });
    }
    default: {
      const what = p.node !== undefined ? 'box' : p.zone !== undefined ? 'zone' : 'connection';
      const name = p.name ?? p.node ?? p.zone ?? p.edge ?? '';
      if (p.op === 'remove') return t(`live.say.remove.${what}`, { name });
      if (p.edge !== undefined) return t('live.say.relabel', { name, to: p.to });
      return t('live.say.rename', { name, to: p.to });
    }
  }
}
