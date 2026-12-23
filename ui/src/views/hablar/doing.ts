import { t } from '../../i18n/i18n.ts';

// What the assistant is doing with a tool, in the person's words. The harness says it as a command
// or as «Tool: what it is about»; what is not known here is shown as it came.

export type Doing = { words?: string; data?: string };

const shortPath = (path: string) => path.split(/[/\\]/).filter(Boolean).slice(-2).join('/');

function oteaDoing(verb: string, id: string): Doing {
  if (verb === 'pending') return { words: t('live.doing.pending') };
  if (verb === 'conversation') return { words: t('live.doing.talk') };
  if (verb === 'create') return { words: t('live.doing.create') };
  if (verb === 'update' && id) return { words: t('live.doing.update', { id }) };
  if (verb === 'show' && id) return { words: t('live.doing.show', { id }) };
  return { words: t('live.doing.otea') };
}

export function doingOf(doing: string): Doing {
  const text = doing.split('\n')[0]?.trim() ?? '';
  const otea = /^(?:npx )?otea(?:\.cmd)? ([a-z-]+)(?: ([A-Z]+-\d+))?/.exec(text);
  if (otea) return oteaDoing(otea[1] ?? '', otea[2] ?? '');
  if (text === 'Grep' || text === 'Glob') return { words: t('live.doing.searchFiles') };
  const [, tool = '', about = ''] = /^([A-Za-z]+): (.+)$/.exec(text) ?? [];
  if (tool === 'Read') return { words: t('live.doing.read'), data: shortPath(about) };
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool))
    return { words: t('live.doing.write'), data: shortPath(about) };
  if (tool === 'WebSearch') return { words: t('live.doing.search', { pattern: about }) };
  if (/^(Task|Agent|agent)$/.test(tool)) return { words: t('live.doing.agent') };
  return { data: text };
}
