// The routes of an invited person's reports (app/reports.ts). The invitation is saved and removed on
// this computer's signed-in desk alone; the draft and its sending are the desk's and a paired
// phone's, from the page's own origin, as are «Mis reportes» and the news of what a version brings
// of them. No command and no tool of an agent reaches any of them.
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { Env } from '../app/project.ts';
import { originOf } from '../app/report-data.ts';
import {
  discardDraft,
  myReports,
  removeInvitation,
  reportDraft,
  reportNews,
  reportsState,
  saveDraft,
  saveInvitation,
  sendReport,
  toldNews,
} from '../app/reports.ts';
import { OTEA_VERSION } from '../cli/version.ts';
import { REPORT_KINDS, REPORT_LIMITS, REPORT_PLACES, REPORT_PLATFORMS } from '../core/reports.ts';
import { RejectedRequest } from './errors.ts';
import { clientOf, type OteaEnv, type Session } from './session.ts';
import { assertConfigurable, assertWritable } from './writes.ts';

// A picture is what its bytes say, as the service judges it.
function pictureBytes(data: string): number | undefined {
  const bytes = Buffer.from(data, 'base64');
  if (bytes.toString('base64') !== data) return undefined;
  const head = bytes.subarray(0, 12).toString('latin1');
  const known =
    head.startsWith('\x89PNG\r\n\x1a\n') ||
    head.startsWith('\xff\xd8\xff') ||
    (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP');
  return known ? bytes.length : undefined;
}

const Mark = z.strictObject({
  number: z.number().int().min(1).max(99),
  text: z.string().max(REPORT_LIMITS.markText).regex(/\S/),
});

const Content = z
  .strictObject({
    kind: z.enum(REPORT_KINDS),
    text: z.string().max(REPORT_LIMITS.text).regex(/\S/),
    from: z.enum(REPORT_PLACES).optional(),
    platform: z.enum(REPORT_PLATFORMS).optional(),
    pictures: z
      .array(
        z.strictObject({
          data: z.string().refine((data) => pictureBytes(data) !== undefined),
          marks: z.array(Mark).max(REPORT_LIMITS.marks).optional(),
        }),
      )
      .max(REPORT_LIMITS.pictures)
      .optional(),
    data: z
      .strictObject({
        version: z
          .string()
          .regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,20})?$/)
          .optional(),
        system: z.string().max(80).optional(),
        window: z.string().max(40).optional(),
        page: z.string().max(120).optional(),
        errors: z
          .array(z.string().max(REPORT_LIMITS.errorText))
          .max(REPORT_LIMITS.errors)
          .optional(),
      })
      .optional(),
  })
  .refine(({ kind, data }) => data === undefined || kind === 'bug')
  .refine(
    ({ pictures = [] }) =>
      pictures.reduce((sum, each) => sum + (pictureBytes(each.data) ?? 0), 0) <=
      REPORT_LIMITS.allPicturesBytes,
  )
  .refine((content) => Buffer.byteLength(JSON.stringify(content)) <= REPORT_LIMITS.body);

const origin = (c: Context) =>
  originOf(clientOf(c).kind === 'device', c.req.header('user-agent') ?? '');

const CodeBody = z.strictObject({ code: z.string().max(200) });
const SendBody = z.strictObject({ key: z.string().max(64) });
const ToldBody = z.strictObject({ numbers: z.array(z.number().int().positive()).max(50) });

async function bodyAs<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const said = schema.safeParse(await c.req.json().catch(() => undefined));
  // What was sent is never said back: it could be the code.
  if (!said.success)
    throw new RejectedRequest(400, 'invalid_body', 'The body is not what this asks for');
  return said.data;
}

export function reportsApi(env: Env, auth: Session, changed: () => void): Hono<OteaEnv> {
  const tooLarge = () => {
    throw new RejectedRequest(413, 'too_large', 'This is too large to send');
  };
  const limit = bodyLimit({ maxSize: REPORT_LIMITS.body + 4096, onError: tooLarge });
  return new Hono<OteaEnv>()
    .get('/reports', (c) => c.json(reportsState(env, origin(c))))
    .post('/reports/invitation', limit, async (c) => {
      assertConfigurable(c, auth);
      const { code } = await bodyAs(c, CodeBody);
      const result = await saveInvitation(env, code);
      if (result.outcome === 'saved') changed();
      return c.json(result);
    })
    .post('/reports/invitation/remove', (c) => {
      assertConfigurable(c, auth);
      removeInvitation(env);
      changed();
      return c.json(reportsState(env, origin(c)));
    })
    .get('/reports/mine', async (c) => {
      const mine = await myReports(env, OTEA_VERSION);
      return c.json(mine);
    })
    .get('/reports/news', async (c) => {
      const news = await reportNews(env, OTEA_VERSION, changed);
      return c.json({ news });
    })
    .post('/reports/news/told', limit, async (c) => {
      assertWritable(c, auth);
      const { numbers } = await bodyAs(c, ToldBody);
      toldNews(env, OTEA_VERSION, numbers);
      // Every open desk and phone drops the notice.
      changed();
      return c.json({ news: null });
    })
    .get('/reports/draft', (c) => c.json({ draft: reportDraft(env) }))
    .post('/reports/draft', limit, async (c) => {
      assertWritable(c, auth);
      return c.json({ draft: saveDraft(env, await bodyAs(c, Content)) });
    })
    .post('/reports/draft/discard', limit, async (c) => {
      assertWritable(c, auth);
      const { key } = await bodyAs(c, SendBody);
      discardDraft(env, key);
      return c.json({ draft: null });
    })
    .post('/reports/send', limit, async (c) => {
      assertWritable(c, auth);
      const { key } = await bodyAs(c, SendBody);
      const result = await sendReport(env, key);
      // Every open page reads the invitation again: the button goes.
      if (result.outcome === 'revoked') changed();
      return c.json(result);
    });
}
