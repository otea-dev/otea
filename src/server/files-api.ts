import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { detachEvidence } from '../app/evidence.ts';
import { markStored } from '../app/evidence-marks.ts';
import { attachFiles } from '../app/intake.ts';
import type { Project } from '../app/project.ts';
import { MAX_MARKS_BYTES } from '../core/marks.ts';
import type { OteaEnv, Session } from './session.ts';
import {
  assertWritable,
  attachRequest,
  HUMAN_IN_UI,
  MAX_CREATE_BYTES,
  storedMarksRequest,
} from './writes.ts';

// What the person does with the files of an item that exists, from the desk or a paired phone.

export type FilesDoors = {
  auth: Session;
  notify(): void;
  tooLarge(): never;
};

export function itemFilesApi(project: Project, doors: FilesDoors): Hono<OteaEnv> {
  return (
    new Hono<OteaEnv>()
      // Files the person adds to an item that exists, from its page.
      .post(
        '/items/:id/evidence',
        bodyLimit({ maxSize: MAX_CREATE_BYTES, onError: doors.tooLarge }),
        async (c) => {
          assertWritable(c, doors.auth, true);
          const files = await attachRequest(c);
          const evidence = attachFiles(project, { id: c.req.param('id'), ...HUMAN_IN_UI }, files);
          doors.notify();
          return c.json(evidence, 201);
        },
      )
      // The person takes off a file they attached (the history keeps it).
      .post('/items/:id/evidence/:evidence/remove', (c) => {
        assertWritable(c, doors.auth);
        const entry = detachEvidence(project, {
          id: c.req.param('id'),
          evidence: Number(c.req.param('evidence')),
          ...HUMAN_IN_UI,
        });
        doors.notify();
        return c.json(entry);
      })
      // What the person marks on a picture they attached, after it was stored.
      .post(
        '/items/:id/evidence/:evidence/marks',
        bodyLimit({ maxSize: 2 * MAX_MARKS_BYTES, onError: doors.tooLarge }),
        async (c) => {
          assertWritable(c, doors.auth);
          const sent = await storedMarksRequest(c);
          const entry = markStored(project, {
            id: c.req.param('id'),
            evidence: Number(c.req.param('evidence')),
            ...sent,
            ...HUMAN_IN_UI,
          });
          doors.notify();
          return c.json(entry);
        },
      )
  );
}
