// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../test-dom.tsx';
import type { Evidence } from '../types.ts';
import { keepEvidenceText } from './evidence/TextViews.tsx';
import { Delivered } from './Triage.tsx';

// D-aab435 (real-n2): Review one by one offered Approve on a code change showing only the names of
// its diff files. The card shows what changed, file by file, before Approve.

afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

let page: Mounted | undefined;
let seq = 1200;
const diff = (text: string, by: 'otea' | 'agent', filename: string): Evidence => {
  const id = ++seq;
  keepEvidenceText(`/api/evidence/${id}/file`, text);
  return {
    id,
    itemId: 'CAM-7',
    role: 'single',
    module: null,
    kind: 'diff',
    filename,
    contentType: 'text/x-diff',
    size: 100,
    sha256: '',
    caption: null,
    createdAt: '2026-01-01T00:00:00Z',
    actor: by === 'otea' ? { kind: 'otea', name: 'otea' } : { kind: 'agent', name: 'brush' },
    channel: 'cli',
  };
};

const BRANCH =
  'diff --git a/src/bookings.ts b/src/bookings.ts\n--- a/src/bookings.ts\n+++ b/src/bookings.ts\n@@ -1,2 +1,3 @@\n keep\n-old\n+new\n+more\n' +
  'diff --git a/test/bookings.test.ts b/test/bookings.test.ts\n--- a/test/bookings.test.ts\n+++ b/test/bookings.test.ts\n@@ -1 +1 @@\n-a\n+b\n';

const round = (files: Evidence[]) => ({
  figures: [],
  fields: [],
  files,
  gate: undefined,
  pending: false,
});

describe('the diff on a Review one by one card', () => {
  it('says what changed, file by file with its lines, folded, before Approve', async () => {
    const own = diff(BRANCH, 'otea', 'otea-branch-0919761.diff');
    const theirs = diff(
      'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-1\n+2\n',
      'agent',
      'CAM-7.diff',
    );
    page = mount(<Delivered round={round([theirs, own])} />);
    await settle();
    const card = page.root.querySelector('details.tc-diff');
    expect(card).not.toBeNull();
    // One line says how much changed; the branch's own diff is the one shown, not the agent's file.
    expect(card?.querySelector('summary')?.textContent).toContain('2 files');
    expect(card?.querySelector('summary')?.textContent).toContain('+3');
    expect(card?.querySelector('summary')?.textContent).toContain('−2');
    const files = [...(card?.querySelectorAll('.ev-diff-file') ?? [])];
    expect(files.map((f) => f.querySelector('.ev-path')?.textContent)).toEqual([
      'src/bookings.ts',
      'test/bookings.test.ts',
    ]);
    // Folded by file; the changed lines are there to open.
    expect(files.every((f) => !f.hasAttribute('open'))).toBe(true);
    expect(card?.textContent).toContain('new');
  });

  it('shows nothing of a diff when the round hands in none', async () => {
    page = mount(<Delivered round={round([])} />);
    await settle();
    expect(page.root.querySelector('.tc-diff')).toBeNull();
  });
});
