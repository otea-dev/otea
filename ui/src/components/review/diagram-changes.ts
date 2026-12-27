// What changed in a diagram between two rounds, in lines for the list beside its drawing.

import { compareDiagrams, type DiagramDoc } from '../../../../src/core/diagram.ts';
import { t } from '../../i18n/i18n.ts';
import { rv } from './words.ts';

export type ChangeLine = {
  key: string;
  status: 'add' | 'remove' | 'change';
  // What kind of line it is, before its name («New node»); a change says its fields after it.
  word?: string;
  // A renamed box, under the name it had.
  from?: string;
  name: string;
  sub?: string;
  // The box a note from this line goes on, by its label.
  pin?: string;
};

const STATUS = { added: 'add', removed: 'remove', changed: 'change', moved: 'change' } as const;

const zoneName = (doc: DiagramDoc, id: string | undefined) =>
  id === undefined ? t('live.noZone') : (doc.zones.find((z) => z.id === id)?.label ?? id);

// One line for each change the server, the canvas and `otea show` count (compareDiagrams), so
// every place gives the same number.
export function changeLines(was: DiagramDoc, now: DiagramDoc): ChangeLine[] {
  return compareDiagrams(was, now).map((c, place): ChangeLine => {
    if (c.change === 'retitled')
      return { key: 'title', status: 'change', name: t('live.retitled') };
    if (c.change === 'form')
      // With its place: one note edited is one removed and one added under the same number.
      return { key: `form:${c.what}:${c.id}:${place}`, status: 'change', name: t('live.reshaped') };
    const key = `${c.change}:${c.what}:${c.id}`;
    const status = STATUS[c.change];
    const doc = c.change === 'removed' ? was : now;
    const nameOf = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
    let name: string;
    if (c.what === 'connection') {
      const e = doc.edges.find((x) => x.id === c.id);
      name = e ? `${nameOf(e.from)} → ${nameOf(e.to)}${e.label ? ` (${e.label})` : ''}` : c.id;
    } else if (c.what === 'zone') {
      name = t('live.zoneNamed', { name: doc.zones.find((z) => z.id === c.id)?.label ?? c.id });
    } else name = nameOf(c.id);
    if (c.change === 'added' || c.change === 'removed') {
      const added = c.change === 'added';
      return {
        key,
        status,
        name,
        ...(c.what === 'box'
          ? { word: rv(added ? 'diagram.nodeAdded' : 'diagram.nodeRemoved') }
          : {}),
        ...(c.what === 'connection'
          ? { word: rv(added ? 'diagram.edgeAdded' : 'diagram.edgeRemoved') }
          : {}),
        ...(c.what === 'box' && added ? { pin: name } : {}),
      };
    }
    const fields = c.change === 'changed' ? c.fields : [];
    const renamed = c.what === 'box' ? fields.find((f) => f.field === 'label') : undefined;
    const sub =
      c.change === 'moved'
        ? t('live.movedZone', { from: zoneName(was, c.from), to: zoneName(now, c.to) })
        : fields
            .filter((f) => f !== renamed)
            .map((f) =>
              f.field === 'zone'
                ? t('live.movedZone', {
                    from: zoneName(was, f.before),
                    to: zoneName(now, f.after),
                  })
                : t(`live.field.${f.field as 'label'}`),
            )
            .join(', ');
    return {
      key,
      status,
      name,
      ...(renamed?.before === undefined ? {} : { from: renamed.before }),
      ...(sub ? { sub } : {}),
      ...(c.what === 'box' ? { pin: name } : {}),
    };
  });
}
