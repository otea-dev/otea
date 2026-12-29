// The types of logic.js, for its tests. The panel does not serve this file.

export interface Fields {
  state: string;
  version: string;
  reply: string;
}

export function takesVersion(state: string): boolean;
export function savedOf(standing: { state: string; version?: string; reply?: string }): Fields;
export function same(draft: Fields, saved: Fields): boolean;
export function merge(base: Fields, mine: Fields, current: Fields): Fields;
export function restore(
  kept: { draft: Fields; saved: Fields } | undefined,
  current: Fields,
): Fields | undefined;
export function waits(standing: { state: string; reply?: string }): boolean;
export function answered(standing: { state: string; reply?: string }): boolean;
export function unknownWrite(status: number | undefined, body?: { error?: string }): boolean;
export function halfSaid(failed: { done: unknown[]; uncertain: boolean }): string;
