import type { AssistantStatus } from '../conversation.ts';
import { t } from '../i18n/i18n.ts';

// What the assistant's mark says in words, for whoever cannot see it: its status line as Hablar
// says it («sol está escuchando»), and what it asks of the person when it asks. Every place the mark
// stands (the phone's button, the floating button, the panel's head, Hablar's title) describes
// itself with this one text.
export function orbStatusText(
  assistant: Pick<AssistantStatus, 'name' | 'state'> | null | undefined,
  asked: number,
  // The PC cannot be reached: what the phone kept of the assistant is not news.
  unreachable = false,
  // It holds a message and works on it (`saysWorking`): the header's words, from the same judgement.
  working = false,
): string {
  if (assistant === undefined || unreachable) return '';
  if (assistant === null) return t('orb.none');
  const state = t(
    working && assistant.state !== 'offline'
      ? 'hablar.status.working'
      : `hablar.status.${assistant.state}`,
    { name: assistant.name },
  );
  if (asked === 0) return state;
  // What the assistant asked still waits for the person while it is away, and the badge counts it:
  // said as what it is, never as something that waits for the assistant.
  return `${state}. ${t(assistant.state === 'offline' ? 'orb.askedOffline' : 'orb.asks', { count: asked })}`;
}
