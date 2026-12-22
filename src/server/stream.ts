import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { ChangeFeed } from './changes.ts';
import type { Cuts } from './cuts.ts';
import type { Session } from './session.ts';

export type LiveStreams = {
  handle(c: Context): Response;
  closeAll(): void;
};

// Every change sends `change`. When `presence` is given, a change that also moved the agents'
// presence (a new agent, its harness, when it was last seen, what it holds) sends `presence` too,
// so a view of the agents alone can read them again without reloading the rest. A stream whose
// browser is signed in no longer is ended (`cuts`).
export function liveStreams(
  feed: ChangeFeed,
  auth: Session,
  cuts: Cuts,
  presence?: () => string,
): LiveStreams {
  const open = new Set<() => void>();
  return {
    handle: (c) => {
      const keeps = auth.keeps(c);
      return streamSSE(c, async (stream) => {
        const { promise: ended, resolve } = Promise.withResolvers<void>();
        let seen = presence?.();
        const unsubscribe = feed.subscribe(
          () => {
            void stream.writeSSE({ event: 'change', data: '' });
            if (!presence) return;
            const now = presence();
            if (now === seen) return;
            seen = now;
            void stream.writeSSE({ event: 'presence', data: '' });
          },
          { desk: true },
        );
        const end = () => {
          unsubscribe();
          forget();
          open.delete(end);
          resolve();
        };
        const forget = cuts.add(keeps, end);
        open.add(end);
        stream.onAbort(end);
        await stream.writeSSE({ event: 'ready', data: '' });
        await ended;
      });
    },
    closeAll() {
      for (const end of open) end();
    },
  };
}
