// Dictation transcribed on this computer, over HTTP (app/voice-computer.ts). For the signed-in desk
// and a paired device, from the page's own origin: no command or tool of an agent reaches it. The
// audio is read into memory and handed on; neither it nor the words are logged.
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { fromPcm, MAX_PIECE } from '../../ui/src/voice/wire.ts';
import { type ComputerVoice, type VoiceRefusal, VoiceRefused } from '../app/voice-computer.ts';
import { RejectedRequest } from './errors.ts';
import { clientOf, type OteaEnv, type Session } from './session.ts';
import { assertConfigurable, assertOrigin, assertSignedIn } from './writes.ts';

const ModelId = z.enum(['parakeet', 'whisper']);
const LoadBody = z.object({ model: ModelId });
const OpenBody = z.object({
  model: ModelId,
  lang: z.enum(['es', 'en']),
  // Which tap this is, and whether it asks again for a dictation the computer lost.
  page: z.string().max(64).optional(),
  again: z.boolean().optional(),
});
const EndBody = z.object({ at: z.number().int().min(0) });
const MAX_JSON = 1024;
// How long the answer to a piece waits for the words being worked out, to carry them itself.
const WORDS_WAIT_MS = 250;

const REFUSED: Record<VoiceRefusal, { status: 404 | 409 | 413 | 429; message: string }> = {
  voice_no_session: { status: 404, message: 'No such dictation: it ended' },
  voice_taken: { status: 409, message: 'This device goes on dictating in another window' },
  voice_gap: { status: 409, message: 'Audio is missing before this piece' },
  voice_busy: { status: 429, message: 'The computer is taking other dictations' },
  voice_rate: { status: 429, message: 'Audio is arriving too fast; wait a moment' },
  voice_too_long: { status: 413, message: 'A dictation takes at most 30 minutes' },
  voice_model_missing: { status: 409, message: 'The speech model is not on this computer yet' },
};

const tooLarge = (): never => {
  throw new RejectedRequest(413, 'body_too_large', 'Send at most two seconds of audio at a time');
};

export function voiceApi(voice: ComputerVoice | undefined, auth: Session): Hono<OteaEnv> {
  // Who asks, checked before anything is read: a dictation is its device's own.
  const guard = (c: Context, write: boolean): { voice: ComputerVoice; owner: string } => {
    assertSignedIn(c, auth, 'dictate');
    if (write) assertOrigin(c);
    if (!voice) {
      throw new RejectedRequest(404, 'voice_unavailable', 'This server does not transcribe');
    }
    const client = clientOf(c);
    return { voice, owner: client.kind === 'device' ? `device:${client.device.id}` : 'desk' };
  };
  const body = async <T>(c: Context, schema: z.ZodType<T>, expected: string): Promise<T> => {
    const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new RejectedRequest(400, 'invalid_body', `Expected ${expected}`);
    return parsed.data;
  };
  const model = (c: Context) => {
    const parsed = ModelId.safeParse(c.req.param('model'));
    if (!parsed.success) throw new RejectedRequest(404, 'not_found', 'No such speech model');
    return parsed.data;
  };
  const small = bodyLimit({ maxSize: MAX_JSON, onError: tooLarge });
  const session = (c: Context) => c.req.param('id') ?? '';

  const api = new Hono<OteaEnv>()
    .get('/', async (c) => {
      const view = await guard(c, false).voice.view();
      // Deleting the computer's model is the computer's desk's; a phone only asks for it.
      return c.json({ ...view, deletable: auth.canConfigure(c) });
    })
    .post('/load', small, async (c) => {
      const { voice } = guard(c, true);
      const { model } = await body(c, LoadBody, '{"model": "parakeet" | "whisper"}');
      const error = await voice.load(model);
      return c.json(error ? { error } : {});
    })
    // The person said yes to the size, on the desk or the phone.
    .post('/models/:model/download', (c) => {
      guard(c, true).voice.download(model(c));
      return c.json({}, 202);
    })
    .post('/models/:model/stop', (c) => {
      guard(c, true).voice.stop(model(c));
      return c.json({});
    })
    .post('/models/:model/delete', async (c) => {
      const { voice } = guard(c, true);
      assertConfigurable(c, auth);
      await voice.remove(model(c));
      return c.json({});
    })
    .post('/sessions', small, async (c) => {
      const { voice, owner } = guard(c, true);
      const { model, lang, page, again } = await body(
        c,
        OpenBody,
        '{"model": string, "lang": "es" | "en"}',
      );
      const from = page === undefined ? undefined : { page, again: again === true };
      return c.json({ session: await voice.open(owner, model, lang, from) }, 201);
    })
    .post(
      '/sessions/:id/audio',
      bodyLimit({ maxSize: MAX_PIECE * 2, onError: tooLarge }),
      async (c) => {
        const { voice, owner } = guard(c, true);
        if (c.req.header('content-type') !== 'application/octet-stream') {
          throw new RejectedRequest(
            415,
            'unsupported_media_type',
            'Send the audio as application/octet-stream',
          );
        }
        const at = c.req.query('at') ?? '';
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        if (!/^\d{1,9}$/.test(at) || bytes.length % 2 !== 0) {
          throw new RejectedRequest(
            400,
            'invalid_body',
            'Expected ?at=<sample> and 16-bit samples',
          );
        }
        voice.hear(owner, session(c), Number(at), fromPcm(bytes));
        return c.json(await voice.words(owner, session(c), WORDS_WAIT_MS));
      },
    )
    .post('/sessions/:id/end', small, async (c) => {
      const { voice, owner } = guard(c, true);
      const { at } = await body(c, EndBody, '{"at": samples}');
      return c.json(await voice.end(owner, session(c), at));
    })
    .post('/sessions/:id/cancel', (c) => {
      const { voice, owner } = guard(c, true);
      voice.cancel(owner, session(c));
      return c.json({});
    });
  api.onError((error) => {
    if (!(error instanceof VoiceRefused)) throw error;
    const { status, message } = REFUSED[error.code];
    throw new RejectedRequest(
      status,
      error.code,
      message,
      error.received === undefined ? undefined : ({ received: error.received } as never),
    );
  });
  return api;
}
