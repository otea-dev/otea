import type { App } from '../app/context.tsx';
import { useHarnesses } from '../components/use-harnesses.ts';
import { directCandidate } from './moments.ts';

// Whether this computer holds an agent Otea can open, read only for who could be offered the direct
// way (`on`: the guide may still tell it). A command of the person's own (`custom`) is no agent found.
export function useOpenableAgent(app: App, on: boolean): boolean {
  const may = on && directCandidate(app);
  const { found } = useHarnesses(may);
  return may && found.some((h) => h.id !== 'custom' && h.installed);
}
