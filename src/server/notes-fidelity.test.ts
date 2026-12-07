import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { leaveNote } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import { publishAs } from '../app/testing.ts';
import { creatures } from '../core/board/testing.ts';
import { selectEvents } from '../store/queries.ts';
import { createServer, type OteaServer } from './server.ts';
import { memoryProject, request, TOKEN } from './testing.ts';

const agent = { kind: 'agent' as const, name: 'quill' };
const person = { kind: 'human' as const, name: 'person' };
const PADDED = ['  leading and trailing  ', 'trailing newline\n', '\tleading tab', '﻿bom start'];

// Truth audit pilot 2026-11-30: the person's note came back from GET /api/items/:id/notes trimmed
// (leading and trailing spaces, a trailing newline, a leading tab, a BOM). The cause was the write,
// which trimmed it before storing, so the database held other words than the person typed. A note is
// stored and shown as written; only one with nothing in it is refused.
describe('the notes of an item over the API', () => {
  let project: Project;
  let server: OteaServer;

  beforeEach(() => {
    project = memoryProject();
    publishAs(project, creatures(), 'bcri');
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  const notes = async (id: string) =>
    JSON.stringify(await (await request(server, `/p/memory-aaaaaa/api/items/${id}/notes`)).json());
  const escaped = (text: string) => JSON.stringify(text).slice(1, -1);

  it('says a note of the person as stored', async () => {
    for (const [at, text] of PADDED.entries()) {
      const { id } = createItem(
        project,
        { collection: 'Criaturas', title: `N${at}`, fields: { fdesc: 'D' }, actor: person },
        undefined,
      );
      claimItem(project, { id, actor: agent });
      leaveNote(project, { id, text, actor: person, channel: 'ui' });
      const stored = selectEvents(project.db, id)
        .filter(({ type }) => type === 'note_left')
        .map(({ data }) => data.text);

      expect(await notes(id), JSON.stringify(text)).toContain(escaped(String(stored[0])));
      expect(stored[0]).toBe(text);
    }
  });
});
