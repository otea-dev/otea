import { type AssistantAgents, isAssistantAgents } from '../core/agent-prompts.ts';
import { OteaError } from '../core/errors.ts';
import type { Context } from './context.ts';

// «The assistant may start agents: yes / ask me / no», the project's setting (D-83cf99). It is read
// into the assistant's role text (`otea prompt --role assistant`, the desk's copy of it), which says
// to launch workers and the refiner, to ask first, or never to. Set on the desk only: an agent could
// otherwise lift the limit meant for it.

export type { AssistantAgents };

export function assistantAgents(ctx: Context): AssistantAgents {
  const row = ctx.db.prepare('SELECT mode FROM assistant_agents WHERE id = 1').get() as
    | { mode: string }
    | undefined;
  return isAssistantAgents(row?.mode) ? row.mode : 'yes';
}

export function setAssistantAgents(ctx: Context, mode: unknown): AssistantAgents {
  if (!isAssistantAgents(mode))
    throw new OteaError('invalid_fields', 'The assistant may start agents: yes, ask or no');
  ctx.db
    .prepare(
      'INSERT INTO assistant_agents (id, mode) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET mode = excluded.mode',
    )
    .run(mode);
  return mode;
}
