import { fetchConversation } from './api.ts';
import type { ConversationView } from './conversation.ts';

// The newest messages are asked for by two: the thread, and the assistant's mark, which reads them
// to know whether the assistant holds the last one. Asked at the same state of the project, they are
// one request.

const NEWEST = 100;

let under: { version: number; read: Promise<ConversationView> } | undefined;

// The thread's: always a request of its own, which another may join while it is under way.
export function readNewest(version: number, signal: AbortSignal): Promise<ConversationView> {
  const read = fetchConversation({ limit: NEWEST }, signal);
  const mine = { version, read };
  under = mine;
  const done = () => {
    if (under === mine) under = undefined;
  };
  read.then(done, done);
  return read;
}

// Another's: the request under way for this state of the project, else (or when that one was given
// up) its own.
export function joinNewest(version: number, signal: AbortSignal): Promise<ConversationView> {
  const own = () => fetchConversation({ limit: NEWEST }, signal);
  return under?.version === version ? under.read.catch(own) : own();
}
