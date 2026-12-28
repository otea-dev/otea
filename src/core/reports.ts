// A report from an invited person, as the desk, the phone and this computer's server speak of it.
// The limits are the reports service's (services/reports/src/report.ts), which is no part of the
// package; src/server/reports.test.ts holds the two together.

export const REPORT_KINDS = ['bug', 'suggestion', 'question', 'comment'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

// Where the person sends it from, as this computer's server tells it (app/report-data.ts).
export const REPORT_PLACES = ['app', 'browser', 'phone'] as const;
export type ReportPlace = (typeof REPORT_PLACES)[number];
export const REPORT_PLATFORMS = ['windows', 'mac', 'linux', 'android', 'ios'] as const;
export type ReportPlatform = (typeof REPORT_PLATFORMS)[number];
// `platform` is missing when it cannot be told: the person is asked.
export type ReportOrigin = { from: ReportPlace; platform?: ReportPlatform | undefined };

export const REPORT_LIMITS = {
  body: 1024 * 1024,
  text: 8000,
  pictures: 3,
  // Of all of them together.
  allPicturesBytes: 512 * 1024,
  errors: 10,
  errorText: 500,
  marks: 20,
  markText: 500,
} as const;

export type ReportMark = { number: number; text: string };
// `data` is base64 with no `data:` prefix.
export type ReportPicture = { data: string; marks?: ReportMark[] | undefined };

export type ReportContent = {
  kind: ReportKind;
  text: string;
  from?: ReportPlace | undefined;
  platform?: ReportPlatform | undefined;
  pictures?: ReportPicture[] | undefined;
  // With `kind: 'bug'` only.
  data?:
    | {
        version?: string | undefined;
        system?: string | undefined;
        window?: string | undefined;
        page?: string | undefined;
        errors?: string[] | undefined;
      }
    | undefined;
};

// The one reading every surface has of the invitation. `available` is false while this Otea has no
// service to send to: nothing of reports is shown then. `revoked`: the service said the code no
// longer works, so the button goes until a new one is saved. `from` and
// `platform`: what a report sent by whoever asks says of where it was sent from.
export type ReportsState =
  | { available: false }
  | { available: true; invited: false; revoked?: true }
  | ({ available: true; invited: true; name: string } & ReportOrigin);

export type ReportDraft = ReportContent & { key: string };

export type InvitationResult =
  | { outcome: 'saved'; name: string }
  // `mistyped`: a typing error; `refused`: not an invitation that works.
  | { outcome: 'mistyped' | 'refused' | 'offline' | 'unavailable' }
  | { outcome: 'too_many' | 'service'; retryAfter?: number };

// How a report the person sent stands, as the service reads it from its issue. `version`
// comes with `done` (where it is) or `in_progress` (where it is meant to be), and not always. `reply`:
// what the author wrote for the person, such as why it will not be done.
export const REPORT_STANDINGS = ['received', 'in_progress', 'done', 'not_planned'] as const;
export type ReportStanding = (typeof REPORT_STANDINGS)[number];
export type MyReport = {
  number: number;
  title: string;
  state: ReportStanding;
  version?: string | undefined;
  reply?: string | undefined;
};

// «Mis reportes». `ok`: as the service says it now. `offline` and `service`: it could not be read,
// so `reports` is what was last read, at `at` (null: never), and it is never said as current. `off`:
// no invitation that works, so nothing is shown.
export type MyReports =
  | { outcome: 'ok'; reports: MyReport[]; at: number }
  | { outcome: 'offline' | 'service'; reports: MyReport[]; at: number | null }
  | { outcome: 'off' };

// «Esta versión incluye algo que reportaste»: what to say, or nothing to say. `version` is the one
// that runs; every report in it was closed as done in that version or an earlier one.
export type ReportNews = { version: string; reports: { number: number; title: string }[] } | null;

export type SendResult =
  | { outcome: 'sent'; number: number }
  // `changed`: the kept draft is not the one the page shows. `refused`: the service will not take
  // it as it is. `revoked`: the invitation no longer works.
  | { outcome: 'offline' | 'revoked' | 'refused' | 'changed' | 'not_invited' | 'unavailable' }
  // `retryAfter` in seconds. `service`: it failed, or it is not known whether it arrived.
  | { outcome: 'too_many' | 'service'; retryAfter?: number };
