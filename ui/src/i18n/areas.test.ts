import { describe, expect, it } from 'vitest';
import { board as enBoard } from './en/board.ts';
import { boardReview as enBoardReview } from './en/board-review.ts';
import { boardStudio as enBoardStudio } from './en/board-studio.ts';
import { catalog as enCatalog } from './en/catalog.ts';
import { common as enCommon } from './en/common.ts';
import { computer as enComputer } from './en/computer.ts';
import { detail as enDetail } from './en/detail.ts';
import { guide as enGuide } from './en/guide.ts';
import { hablar as enHablar } from './en/hablar.ts';
import { itemV2 as enItemV2 } from './en/item-v2.ts';
import { landing as enLanding } from './en/landing.ts';
import { link as enLink } from './en/link.ts';
import { live as enLive } from './en/live.ts';
import { phone as enPhone } from './en/phone.ts';
import { projects as enProjects } from './en/projects.ts';
import { reports as enReports } from './en/reports.ts';
import { rules as enRules } from './en/rules.ts';
import { shell as enShell } from './en/shell.ts';
import { studioEditor as enStudioEditor } from './en/studio-editor.ts';
import { studioHome as enStudioHome } from './en/studio-home.ts';
import { studioPreview as enStudioPreview } from './en/studio-preview.ts';
import { surfaces as enSurfaces } from './en/surfaces.ts';
import { toca as enToca } from './en/toca.ts';
import { topics as enTopics } from './en/topics.ts';
import { voice as enVoice } from './en/voice.ts';
import { en } from './en.ts';
import { board as esBoard } from './es/board.ts';
import { boardReview as esBoardReview } from './es/board-review.ts';
import { boardStudio as esBoardStudio } from './es/board-studio.ts';
import { catalog as esCatalog } from './es/catalog.ts';
import { common as esCommon } from './es/common.ts';
import { computer as esComputer } from './es/computer.ts';
import { detail as esDetail } from './es/detail.ts';
import { guide as esGuide } from './es/guide.ts';
import { hablar as esHablar } from './es/hablar.ts';
import { itemV2 as esItemV2 } from './es/item-v2.ts';
import { landing as esLanding } from './es/landing.ts';
import { link as esLink } from './es/link.ts';
import { live as esLive } from './es/live.ts';
import { phone as esPhone } from './es/phone.ts';
import { projects as esProjects } from './es/projects.ts';
import { reports as esReports } from './es/reports.ts';
import { rules as esRules } from './es/rules.ts';
import { shell as esShell } from './es/shell.ts';
import { studioEditor as esStudioEditor } from './es/studio-editor.ts';
import { studioHome as esStudioHome } from './es/studio-home.ts';
import { studioPreview as esStudioPreview } from './es/studio-preview.ts';
import { surfaces as esSurfaces } from './es/surfaces.ts';
import { toca as esToca } from './es/toca.ts';
import { topics as esTopics } from './es/topics.ts';
import { voice as esVoice } from './es/voice.ts';
import { es } from './es.ts';

// The catalog is split by area so the slices never edit the same file: every key lives in exactly
// one area, and the Spanish area holds exactly the keys of its English one.
const AREAS = {
  common: [enCommon, esCommon],
  shell: [enShell, esShell],
  toca: [enToca, esToca],
  board: [enBoard, esBoard],
  detail: [enDetail, esDetail],
  surfaces: [enSurfaces, esSurfaces],
  catalog: [enCatalog, esCatalog],
  phone: [enPhone, esPhone],
  hablar: [enHablar, esHablar],
  guide: [enGuide, esGuide],
  itemV2: [enItemV2, esItemV2],
  landing: [enLanding, esLanding],
  projects: [enProjects, esProjects],
  topics: [enTopics, esTopics],
  studioPreview: [enStudioPreview, esStudioPreview],
  studioEditor: [enStudioEditor, esStudioEditor],
  studioHome: [enStudioHome, esStudioHome],
  boardStudio: [enBoardStudio, esBoardStudio],
  boardReview: [enBoardReview, esBoardReview],
  voice: [enVoice, esVoice],
  link: [enLink, esLink],
  live: [enLive, esLive],
  computer: [enComputer, esComputer],
  reports: [enReports, esReports],
  rules: [enRules, esRules],
} as const;

describe('i18n areas', () => {
  it('puts every key in one area only', () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [area, [english]] of Object.entries(AREAS)) {
      for (const key of Object.keys(english)) {
        const other = seen.get(key);
        if (other) twice.push(`${key} in ${other} and ${area}`);
        seen.set(key, area);
      }
    }
    expect(twice).toEqual([]);
    expect([...seen.keys()].sort()).toEqual(Object.keys(en).sort());
  });

  it.each(Object.entries(AREAS))(
    'says every %s key in Spanish too',
    (_area, [english, spanish]) => {
      expect(Object.keys(spanish).sort()).toEqual(Object.keys(english).sort());
    },
  );

  it('builds both catalogs from the same keys', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });
});
