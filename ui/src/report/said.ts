// The data of a report of an error in the person's words. What is sent keeps its form
// (app/report-data.ts); this says the same facts, and a value it does not know as it is.
// The type alone: core/fault.ts runs on the server, and its values never go into the page.
import type { ViewName } from '../../../src/core/fault.ts';
import type { ReportPlace, ReportPlatform } from '../../../src/core/reports.ts';
import { t } from '../i18n/i18n.ts';

const PLACES = {
  toca: 'toca.title',
  atasco: 'nav.atasco',
  board: 'report.place.board',
  triage: 'triage.title',
  projects: 'projects.title',
  settings: 'nav.settings',
  performance: 'nav.performance',
  preferences: 'prefs.title',
  rules: 'rules.title',
  guide: 'report.place.guide',
  hablar: 'hablar.nav',
  lan: 'lan.title',
  studio: 'report.place.studio',
  modules: 'app.modules',
  brief: 'brief.title',
  computer: 'computer.title',
  pair: 'lan.title',
} as const satisfies Record<ViewName, string>;

function page(value: string): string {
  const [name, rest] = value.split(', ', 2);
  if (!name || !Object.hasOwn(PLACES, name)) return value;
  const place = t('report.place', { name: t(PLACES[name as ViewName]) });
  return rest === 'item open' ? t('report.place.item', { place }) : place;
}

const KINDS = {
  app: 'report.window.app',
  browser: 'report.window.browser',
  phone: 'report.window.phone',
} as const;

const PLATFORMS = { windows: 'Windows', mac: 'Mac', linux: 'Linux', android: 'Android' } as const;

export const platformSaid = (platform: ReportPlatform): string =>
  platform === 'ios' ? t('report.platform.ios') : PLATFORMS[platform];

export const placeSaid = (from: ReportPlace): string => t(KINDS[from]);

function windowSaid(value: string): string {
  const found = /^(app|browser|phone)(?: (\d+)x(\d+))?$/.exec(value);
  if (!found) return value;
  const kind = t(KINDS[found[1] as keyof typeof KINDS]);
  return found[2] ? `${kind}, ${found[2]} × ${found[3]}` : kind;
}

const system = (value: string): string =>
  value.replace(/; phone (Android|iOS|unknown)$/, (_, name: string) =>
    name === 'unknown' ? t('report.system.phone') : t('report.system.phoneOn', { name }),
  );

export function dataSaid(key: 'version' | 'system' | 'window' | 'page', value: string): string {
  if (key === 'page') return page(value);
  if (key === 'window') return windowSaid(value);
  return key === 'system' ? system(value) : value;
}
