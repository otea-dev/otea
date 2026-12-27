import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { keepLooks, looksOf, picturesOfItem } from '../app/diagram-looks.ts';
import { closeStyleQuestions, setDiagramStyle } from '../app/diagram-style.ts';
import type { Project } from '../app/project.ts';
import { InvalidQuery, RejectedRequest } from './errors.ts';
import type { OteaEnv, Session } from './session.ts';
import { assertWritable, HUMAN_IN_UI, looksRequest, styleRequest, surfaceOf } from './writes.ts';

// How the person wants their diagrams to look, said on the desk or a paired phone and nowhere else
// (no command or tool of an agent reaches these): what they chose for the boxes and arrows of one
// (app/diagram-looks.ts, kept beside their places and guarded the same way: no event, no feed
// change, no agent is given it), and their usual style (app/diagram-style.ts).

const MAX_LOOKS_BYTES = 128 * 1024;

function tooLarge(): never {
  throw new RejectedRequest(413, 'body_too_large', 'That is more than any diagram’s looks');
}

export type DiagramDoors = {
  auth: Session;
  machine: DatabaseSync;
  // Every project of this computer the server can open.
  projects(): Project[];
  // What waits for the person here changed.
  notify(): void;
  // Something of the whole computer changed: every open page reads again.
  changed(): void;
};

export function diagramApi(project: Project, doors: DiagramDoors): Hono<OteaEnv> {
  return (
    new Hono<OteaEnv>()
      .get('/items/:id/diagram-looks', (c) => {
        const file = c.req.query('file');
        if (!file) throw new InvalidQuery('file is the diagram’s name');
        return c.json({ file, looks: looksOf(project, c.req.param('id'), file) });
      })
      // The item's pictures a box may wear: previewed and drawn through the evidence route.
      .get('/items/:id/diagram-pictures', (c) =>
        c.json({ pictures: picturesOfItem(project, c.req.param('id')) }),
      )
      .post(
        '/items/:id/diagram-looks',
        bodyLimit({ maxSize: MAX_LOOKS_BYTES, onError: tooLarge }),
        async (c) => {
          assertWritable(c, doors.auth);
          const request = await looksRequest(c);
          const looks = keepLooks(project, {
            id: c.req.param('id'),
            ...request,
            ...HUMAN_IN_UI,
            surface: surfaceOf(c),
          });
          return c.json({ file: request.file, looks });
        },
      )
      .post('/diagram-style', async (c) => {
        assertWritable(c, doors.auth);
        const style = await styleRequest(c);
        setDiagramStyle(doors.machine, style);
        // Said here, the assistant's question about it stops waiting wherever it was asked.
        if (style) {
          const at = new Date().toISOString();
          for (const each of doors.projects()) closeStyleQuestions(each, at);
        }
        doors.notify();
        doors.changed();
        return c.json({ liking: style ?? null });
      })
  );
}
