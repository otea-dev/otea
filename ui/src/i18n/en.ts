import { board } from './en/board.ts';
import { boardReview } from './en/board-review.ts';
import { boardStudio } from './en/board-studio.ts';
import { catalog } from './en/catalog.ts';
import { common } from './en/common.ts';
import { computer } from './en/computer.ts';
import { detail } from './en/detail.ts';
import { guide } from './en/guide.ts';
import { hablar } from './en/hablar.ts';
import { itemV2 } from './en/item-v2.ts';
import { landing } from './en/landing.ts';
import { link } from './en/link.ts';
import { live } from './en/live.ts';
import { phone } from './en/phone.ts';
import { projects } from './en/projects.ts';
import { reports } from './en/reports.ts';
import { rules } from './en/rules.ts';
import { shell } from './en/shell.ts';
import { studioEditor } from './en/studio-editor.ts';
import { studioHome } from './en/studio-home.ts';
import { studioPreview } from './en/studio-preview.ts';
import { surfaces } from './en/surfaces.ts';
import { toca } from './en/toca.ts';
import { topics } from './en/topics.ts';
import { voice } from './en/voice.ts';

// The interface in English: the source every other language follows, key by key and hole by hole.
// A plural has one form per plural category, picked by its {count}.
export const en = {
  ...common,
  ...shell,
  ...toca,
  ...board,
  ...detail,
  ...surfaces,
  ...catalog,
  ...boardStudio,
  ...studioHome,
  ...studioEditor,
  ...studioPreview,
  ...phone,
  ...boardReview,
  ...hablar,
  ...landing,
  ...projects,
  ...topics,
  ...guide,
  ...voice,
  ...itemV2,
  ...link,
  ...live,
  ...computer,
  ...reports,
  ...rules,
} as const;
