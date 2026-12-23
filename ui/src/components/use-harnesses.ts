import { useCallback } from 'react';
import type { HarnessFound } from '../../../src/core/assistant-link.ts';
import { fetchHarnesses } from '../api.ts';
import { useRemote } from '../hooks.ts';

const NONE: readonly HarnessFound[] = [];

// What is on this computer, read again after a check. Only the signed-in desk may ask.
export function useHarnesses(
  may: boolean,
  version = 0,
): { found: readonly HarnessFound[]; read: boolean; error: string | undefined } {
  const load = useCallback(
    (signal: AbortSignal) => (may ? fetchHarnesses(signal) : Promise.resolve([])),
    [may],
  );
  const remote = useRemote(load, version, 'live');
  return {
    found: remote.status === 'ready' ? remote.value : NONE,
    read: remote.status === 'ready',
    error: remote.status === 'failed' ? remote.message : undefined,
  };
}
