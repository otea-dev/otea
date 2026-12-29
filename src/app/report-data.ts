// The one place that says what a report of an error carries besides the person's words: the `data`
// of the reports service (services/reports), in its names and limits. Nothing here names a folder,
// a user, a project or an item.
import os from 'node:os';
import type { ViewName } from '../core/fault.ts';
import type { ReportOrigin, ReportPlace, ReportPlatform } from '../core/reports.ts';
import { errorLines } from './fault-log.ts';

export type ReportData = {
  version?: string;
  system: string;
  window: string;
  page?: string;
  errors: string[];
};

export type ReportAsk = {
  home: string;
  version: string;
  // A paired device; else this computer's desk, in the app's window or in a browser.
  phone: boolean;
  userAgent: string;
  view?: ViewName | undefined;
  // An item's page is open over the view. Which one is never said.
  item?: boolean;
  width?: number | undefined;
  height?: number | undefined;
  errors?: number | undefined;
};

// The system's name and the numbers of its release, never the build's own words, which on a custom
// kernel can name its builder.
function computer(): string {
  const release = /^\d+(\.\d+)*/.exec(os.release())?.[0] ?? '';
  const name = process.platform === 'win32' ? os.version() : os.type();
  return `${name} ${release}`.trim();
}

// A phone's browser freezes the version it says, so only the name of its system is true.
const phoneSystem = (userAgent: string): string =>
  /Android/.test(userAgent) ? 'Android' : /iPhone|iPad/.test(userAgent) ? 'iOS' : 'unknown';

// Said by any report, not only one of an error: the desktop app, a browser or a phone.
const sentFrom = (phone: boolean, userAgent: string): ReportPlace =>
  phone ? 'phone' : /\bElectron\//.test(userAgent) ? 'app' : 'browser';

const HERE: Partial<Record<NodeJS.Platform, ReportPlatform>> = {
  win32: 'windows',
  darwin: 'mac',
  linux: 'linux',
};

// The desk is this computer's. Of a paired device only its browser speaks: an iPad says it is a Mac
// and an Android asked for the computer's page says it is a Linux, so neither is taken as true.
function platformOf(phone: boolean, userAgent: string): ReportPlatform | undefined {
  if (!phone) return HERE[process.platform];
  if (/Android/.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'ios';
  return /Windows NT/.test(userAgent) ? 'windows' : undefined;
}

export function originOf(phone: boolean, userAgent: string): ReportOrigin {
  const platform = platformOf(phone, userAgent);
  return { from: sentFrom(phone, userAgent), ...(platform ? { platform } : {}) };
}

const size = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isInteger(value) && value > 0 && value < 100_000
    ? value
    : undefined;

export function reportData(ask: ReportAsk): ReportData {
  const version = /^\d+\.\d+\.\d+/.exec(ask.version)?.[0];
  const kind = sentFrom(ask.phone, ask.userAgent);
  const width = size(ask.width);
  const height = size(ask.height);
  const system = ask.phone ? `${computer()}; phone ${phoneSystem(ask.userAgent)}` : computer();
  return {
    ...(version ? { version } : {}),
    system: system.slice(0, 80),
    window: width && height ? `${kind} ${width}x${height}` : kind,
    ...(ask.view ? { page: ask.item ? `${ask.view}, item open` : ask.view } : {}),
    errors: errorLines(ask.home, ask.errors),
  };
}
