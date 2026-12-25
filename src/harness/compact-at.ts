// Where a program is to summarise the conversation, in tokens of context. What a session begins with
// (tools, skills, servers, rules) comes back whole after each summary, so one that begins heavy gets
// the same room to talk and not a summary every few turns. `start`: what a new session of this
// project was seen to begin with; nothing is known of it before the first.
const LEAST = 117_000;
const ROOM = 70_000;

export const compactAt = (start = 0): number => Math.max(LEAST, start + ROOM);
