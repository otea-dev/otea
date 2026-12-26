import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ago, item, NOW } from '../../derive/fixtures.ts';
import type { CollectionView } from '../../types.ts';
import { Pasos } from './Pasos.tsx';

describe('a card whose holder left', () => {
  it('says when they left once', () => {
    const gone = item({
      id: 'G',
      turn: 'agent',
      state: 'fixing',
      expiredLease: { holder: 'claude-b', expiresAt: ago(7), gone: true },
    });
    const html = renderToStaticMarkup(
      <Pasos
        collection={{ name: 'Errores', prefix: 'ERR', types: [] } as unknown as CollectionView}
        columns={[{ key: 'fixing', label: 'Fixing' }] as never}
        cards={new Map([['fixing', [{ item: gone, kids: [] }]]])}
        now={NOW}
        feed={[]}
        all={[gone]}
        selected={undefined}
        onOpen={() => undefined}
        reveal={false}
      />,
    );
    expect(html.match(/left at \d\d:\d\d/g)).toHaveLength(1);
  });
});
