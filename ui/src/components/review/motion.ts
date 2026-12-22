import { reduced } from '../../motion/reduced.ts';
import * as line from './line-motion.ts';
import * as classic from './transition.ts';

// The review's way in and out: the line concepts (`window.__OTEA_MOTION__` = contorno, cuerda or
// hilo: line-motion.ts), else the card that grows (bold, mid: transition.ts). With less motion every
// concept is the short crossfade of the second.

export type { Exit, Leave, Origin, Run } from './transition.ts';
export { fallAside, takeOrigin } from './transition.ts';

const lines = (): boolean => line.conceptOf() !== null && !reduced();

export const enter: typeof classic.enter = (root, o) =>
  lines() ? line.enter(root, o) : classic.enter(root, o);

export const leave: typeof classic.leave = (root, o, kind, ask) =>
  lines() ? line.leave(root, o, kind, ask) : classic.leave(root, o, kind, ask);

export const moveAfterMs: typeof classic.moveAfterMs = (kind) =>
  lines() ? line.moveAfterMs(kind) : classic.moveAfterMs(kind);

export const followRoute: typeof classic.followRoute = (kind) =>
  lines() ? line.flowRoute(kind) : classic.followRoute(kind);
