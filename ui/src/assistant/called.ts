import type { AssistantLink } from '../../../src/core/assistant-link.ts';
import type { AssistantView } from '../conversation.ts';

type Held = {
  assistant?: AssistantView | null | undefined;
  assistantLink?: AssistantLink | undefined;
};

// The name of the post, given to an assistant that nobody named.
const POST = /^assistant(-\d+)?$/;

// The assistant as every status calls it: one Otea holds that has no name of its own is called by
// its program's («Claude Code está conectado»). For the eye only: its records keep its name.
export function calledAssistant({ assistant, assistantLink: link }: Held) {
  return (
    assistant && {
      ...assistant,
      name: calledBy(assistant.name, { assistant, assistantLink: link }),
    }
  );
}

// The same for a name read from a record (who asks): only the assistant's own is changed.
export function calledBy(name: string, { assistant, assistantLink: link }: Held): string {
  const held = link?.mode === 'direct' && (assistant?.name ?? name) === name && POST.test(name);
  return (held ? link.harnessName : undefined) ?? name;
}
