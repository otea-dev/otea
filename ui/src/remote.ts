import type { Connection } from './hooks.ts';
import { language, t } from './i18n/i18n.ts';
import { refusalWords } from './refusals.ts';

export type Remote<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'failed'; message: string };

export const unreachable = () => t('error.unreachable');

export function afterFailure<T>(
  previous: Remote<T>,
  error: unknown,
  connection: Connection,
): Remote<T> {
  const lost = error instanceof TypeError;
  if (previous.status === 'ready' && (lost || connection !== 'live')) return previous;
  if (lost) return { status: 'failed', message: unreachable() };
  return { status: 'failed', message: error instanceof Error ? error.message : t('common.failed') };
}

export const signIn = () => t('error.signIn');

// A refusal in the language on screen, from its code and details. The server's own message, which is
// English, only for a refusal this UI does not know: on a page in another language it is quoted inside
// a sentence of that language, never shown as if it were the page's.
export function serverMessage(body: unknown, status: number): string {
  if (status === 401) return signIn();
  const error = (body as { error?: { message?: unknown } } | undefined)?.error;
  const words = refusalWords(error);
  if (words !== undefined) return words;
  if (typeof error?.message !== 'string') return t('error.requestFailed', { status });
  return language() === 'en' ? error.message : t('error.refusedInEnglish', { why: error.message });
}
