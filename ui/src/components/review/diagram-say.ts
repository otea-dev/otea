import type { DiagramDoc } from '../../../../src/core/diagram.ts';
import type { AnyPlace, Proposal } from '../../../../src/core/note-place.ts';
import { t } from '../../i18n/i18n.ts';

// The words of a note, wherever one is shown: a change proposed on a diagram may have none of the
// person's, and says what it asks for.
export function noteSaid(text: string, place: AnyPlace | undefined): string {
  return text.trim() === '' && place?.kind === 'proposal' ? proposalSay(place) : text;
}

// Whether what an earlier round asked to add is in this one: the box by its id or its name, the
// arrow by its ends. Where it is, `false` while it is missing, undefined for what adds nothing.
export function addedNow(
  p: Proposal,
  doc: Pick<DiagramDoc, 'nodes' | 'edges'>,
): { node: string } | { edge: string } | false | undefined {
  const box = (id: string | undefined, name: string | undefined) =>
    doc.nodes.find((n) => n.id === id) ?? doc.nodes.find((n) => n.label === name);
  if (p.op === 'add-node') {
    const found = box(p.id, p.label);
    return found ? { node: found.id } : false;
  }
  if (p.op !== 'add-edge') return undefined;
  const from = box(p.from, p.fromName)?.id;
  const to = box(p.to, p.toName)?.id;
  const found = doc.edges.find((e) => e.from === from && e.to === to);
  return found ? { edge: found.id } : false;
}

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
      if (!p.style || p.style === 'sync') return said;
      // A dashed message of a sequence is an answer: nothing there waits or not.
      return `${said} (${t(p.sequence && p.style === 'async' ? 'live.stroke.reply' : `live.style.${p.style}`)})`;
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
