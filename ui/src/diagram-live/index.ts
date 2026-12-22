// The one door for the review: the canvas, dagre and their styles load only when a hand-in has a
// diagram to draw.

import { lazy } from 'react';

export type { DiagramFile } from './format.ts';
export const LiveDiagram = lazy(() => import('./LiveDiagram.tsx'));
