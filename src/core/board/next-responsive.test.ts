import { describe, expect, it } from 'vitest';
import { responsiveCheck } from '../width-lens.ts';
import { type NextInput, nextText } from './next.ts';
import { tareasDeRepo } from './testing.ts';

// Where the person accepted the Responsive check (Width Lens), the agent doing the item is told, in
// what `otea next` prints, to run it itself (Otea never does) and to hand its folder in.
const input = (extra: Partial<NextInput> = {}): NextInput => ({
  id: 'TAR-3',
  title: 'Precios',
  round: 0,
  fields: { frepo: 'web', fbranch: 'feat/precios' },
  evidence: {},
  position: { step: 'simpl', phase: 'doing' },
  missing: [],
  ...extra,
});

describe('what next says of the Responsive check', () => {
  const accepted = { run: responsiveCheck().run, mode: 'fail' as const };

  it('says nothing where the person accepted none', () => {
    expect(nextText(tareasDeRepo(), input())).not.toMatch(/Width Lens/);
  });

  it('tells the agent to run it itself with its own page, and to hand the folder in, before the handoff', () => {
    const text = nextText(tareasDeRepo(), input({ responsive: accepted }));
    expect(text).toContain('Otea does not run it');
    // The item's own folder, and the command as the person accepted it.
    expect(text).toContain('npx -y @width-lens/cli@');
    expect(text).toContain('--shots .otea/tmp/width-lens/TAR-3');
    expect(text).not.toContain('<id>');
    expect(text).toContain('<url>');
    expect(text).toContain('--responsive .otea/tmp/width-lens/TAR-3');
    // What each exit means: only exit 2 is neither a pass nor a fault of the change.
    expect(text).toMatch(/exit 0.*exit 1.*exit 2/is);
    expect(text).toMatch(/faults.*fix/is);
  });

  it('says exactly what a handoff is refused for, as it is checked and no more', () => {
    const text = nextText(tareasDeRepo(), input({ responsive: accepted }));
    expect(text).toMatch(/refused/);
    expect(text).toContain('overflow, edge, cut, spill, overlap');
    expect(text).toMatch(/whatever its exit code says/);
    expect(text).toContain('--fail-on');
    expect(text).toMatch(/format Otea does not read/);
    // It says it checks the report, and never that the page is fine.
    expect(text).not.toMatch(/passes|is fine|all good/i);
  });

  it('says a check that only informs asks for no fixes, and still hands the folder in', () => {
    const text = nextText(
      tareasDeRepo(),
      input({ responsive: { run: responsiveCheck('inform').run, mode: 'inform' } }),
    );
    expect(text).toContain('only informs');
    expect(text).toContain('--responsive .otea/tmp/width-lens/TAR-3');
  });

  it('is not said to the reviewer of the round', () => {
    const text = nextText(
      tareasDeRepo(),
      input({ responsive: accepted, position: { step: 'simpl', phase: 'review' } }),
    );
    expect(text).not.toMatch(/Width Lens/);
  });
});
