import { useMemo, useState } from 'react';
import type { ResponsiveView } from '../../../../src/app/responsive.ts';
import { quoteAgent } from '../../../../src/core/quote.ts';
import type { Fault, ReportSummary } from '../../../../src/core/width-lens.ts';
import { headlineOf } from '../../../../src/core/width-lens.ts';
import { evidenceFileUrl } from '../../api.ts';
import { BoxMarks, type PictureMarks } from '../../components/evidence/box-marks.ts';
import { EvidenceReader } from '../../components/evidence/EvidenceViewer.tsx';
import { listOf, t } from '../../i18n/i18n.ts';
import { Dialog } from '../../kit/pop/Dialog.tsx';

// The Responsive card on an item's page: what a Width Lens report says of the page at several widths
// (src/app/responsive.ts), in plain words, and a way to read the capture of a width with the boxes of
// its problems drawn on it, in the reader the page already has. It says what the report says and no
// more: a run that could not measure is neither a pass nor a failure of the change, a page bigger than
// the detector reads may have more problems, a format it does not read is said so. The page's own
// words (a label, a text) come from the page that was measured, and are drawn as text only.

// The faults the card names; the rest are counted.
const LISTED = 5;
const KNOWN_ERRORS = new Set(['no-browser', 'load-failed', 'timeout', 'bad-arguments', 'internal']);

function headlineText(summary: ReportSummary): string {
  if (summary.exitCode === 2) return t('rsp.head.failed');
  const { problems, widths } = headlineOf(summary);
  if (problems > 0)
    return t('rsp.head.problems', { count: problems, widths: listOf(widths.map(String)) });
  // A report that measured at least one width is the only one read here (src/core/width-lens.ts).
  return t('rsp.head.none', { widths: listOf(summary.widths.map(({ width }) => String(width))) });
}

// When the report says it measured, as the person's computer writes a date; as written when it is none.
function whenText(iso: string): string {
  const at = Date.parse(iso);
  return Number.isFinite(at)
    ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : iso;
}

const boxesAt = (fault: Fault, width: number) =>
  fault.sightings.find((each) => each.width === width)?.boxes ?? [];

export function ResponsiveCard({
  item,
  responsive,
  phone = false,
}: {
  item: string;
  responsive: ResponsiveView;
  phone?: boolean;
}) {
  const { reading, shots, mode, current } = responsive;
  // The reader: open at a width, with a fault's boxes strong when it was opened from that fault.
  const [reading_, setReading] = useState<{ width: number; fault?: number } | null>(null);
  const summary = reading.kind === 'ok' ? reading.summary : undefined;
  const marks = useMemo(() => {
    const map = new Map<number, PictureMarks>();
    if (!summary) return map;
    for (const { width, evidence } of shots) {
      const measured = summary.widths.find((each) => each.width === width);
      if (!measured) continue;
      map.set(evidence.id, {
        width: measured.width,
        height: measured.height,
        boxes: summary.faults.flatMap((fault, at) =>
          boxesAt(fault, width).map((box) => ({ ...box, strong: reading_?.fault === at })),
        ),
      });
    }
    return map;
  }, [summary, shots, reading_?.fault]);

  const at = reading_ === null ? -1 : shots.findIndex(({ width }) => width === reading_.width);
  const widthsOfShots = new Set(shots.map(({ width }) => width));
  const faults = summary?.faults ?? [];

  return (
    <section
      className="wl-card"
      aria-label={t('rsp.byAgent', { agent: responsive.by })}
      data-item={item}
      data-phone={phone || undefined}
    >
      <h3 className="wl-head" data-state={summary ? `exit-${summary.exitCode}` : 'unknown'}>
        {summary ? headlineText(summary) : t('rsp.head.unknown')}
      </h3>
      {!current ? <p className="wl-note">{t('rsp.round')}</p> : null}
      {responsive.olderThanRound ? <p className="wl-note wl-err">{t('rsp.older')}</p> : null}
      {mode === 'inform' && summary && summary.exitCode === 1 ? (
        <p className="wl-note">{t('rsp.inform')}</p>
      ) : null}

      {reading.kind === 'unknown-format' ? (
        <p className="wl-note">
          {t('rsp.unknown', { format: reading.format })}{' '}
          <a href={evidenceFileUrl(responsive.report.id)} target="_blank" rel="noreferrer">
            {t('rsp.fileOnly')}
          </a>
        </p>
      ) : null}

      {summary?.exitCode === 2 ? (
        <>
          <p className="wl-note wl-err">
            {t(
              KNOWN_ERRORS.has(summary.error?.code ?? '')
                ? (`rsp.err.${summary.error?.code}` as 'rsp.err.internal')
                : 'rsp.err.other',
              { code: summary.error?.code ?? 'unknown' },
            )}
          </p>
          {summary.error?.message ? (
            // The report's own words, as the agent's data: quoted, never Otea's.
            <p className="wl-note">
              {t('rsp.err.said', { message: quoteAgent(summary.error.message) })}
            </p>
          ) : null}
          <p className="wl-note">{t('rsp.err.note')}</p>
        </>
      ) : null}

      {faults.length > 0 ? (
        <ul className="wl-faults">
          {faults.slice(0, LISTED).map((fault, index) => {
            const first = fault.widths.find((width) => widthsOfShots.has(width));
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: faults have no identity but their place in the report
              <li key={index} data-kind={fault.kind}>
                <span className="wl-kind">{t(`rsp.kind.${fault.kind}`)}</span>{' '}
                <span className="wl-label" dir="auto">
                  {fault.label}
                </span>{' '}
                <span className="wl-at">
                  {t('rsp.at', { widths: listOf(fault.widths.map(String)) })}
                </span>
                {first === undefined ? null : (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="btn quiet sm wl-see"
                      aria-label={t('rsp.open', { width: first })}
                      onClick={() => setReading({ width: first, fault: index })}
                    >
                      {t('rsp.see')}
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {summary && faults.length + summary.omitted > LISTED ? (
        <p className="wl-note">
          {t('rsp.more.listed', { count: faults.length + summary.omitted - LISTED })}
        </p>
      ) : null}

      {summary?.truncated ? <p className="wl-note">{t('rsp.more.big')}</p> : null}
      {summary && (summary.partial || summary.omitted > 0) ? (
        <p className="wl-note">{t('rsp.more.some')}</p>
      ) : null}

      {summary && summary.widths.length > 0 ? (
        <div className="wl-captures">
          <span className="wl-cap-label">{t('rsp.captures')}</span>
          {summary.widths.map((measured) =>
            widthsOfShots.has(measured.width) ? (
              <button
                key={measured.width}
                type="button"
                className="btn quiet sm wl-w"
                aria-label={t('rsp.open', { width: measured.width })}
                onClick={() => setReading({ width: measured.width })}
              >
                {measured.width}
              </button>
            ) : (
              <span key={measured.width} className="wl-w wl-none">
                {measured.shotNote
                  ? t('rsp.noshot', { width: measured.width, note: measured.shotNote })
                  : measured.width}
              </span>
            ),
          )}
        </div>
      ) : null}

      {/* Whose report it is, the address and the time it names: Otea reads what it was handed, and cannot
          tell who ran the tool or on what, so it never says «measured with» or «measured by». */}
      <p className="wl-by">
        {t('rsp.byAgent', { agent: responsive.by })}
        {summary?.url ? (
          <>
            {' '}
            ·{' '}
            <span className="wl-url" dir="auto">
              {summary.url}
            </span>
          </>
        ) : null}
        {summary?.measuredAt
          ? ` · ${t('rsp.measuredAt', { when: whenText(summary.measuredAt) })}`
          : null}
        {' · '}
        <a href={responsive.page} target="_blank" rel="noreferrer">
          {t('rsp.about')}
        </a>
      </p>

      <Dialog
        open={reading_ !== null && at >= 0}
        label={t('evidence.reader.title')}
        onClose={() => setReading(null)}
        size="lg"
        className="rd-dialog wl-reader"
      >
        <div className="rd-head" data-i>
          <span className="rd-title">{t('rsp.title', { width: reading_?.width ?? 0 })}</span>
          <span className="wl-chips">
            {shots.map(({ width }) => (
              <button
                key={width}
                type="button"
                className="btn quiet sm wl-w"
                aria-current={width === reading_?.width ? 'true' : undefined}
                onClick={() => setReading({ width })}
              >
                {width}
              </button>
            ))}
          </span>
          <button type="button" className="btn quiet" onClick={() => setReading(null)}>
            {t('evidence.reader.close')}
          </button>
        </div>
        <div data-i>
          <BoxMarks.Provider value={marks}>
            <EvidenceReader
              evidence={shots.map(({ evidence }) => evidence)}
              at={Math.max(0, at)}
              onAt={(index) => {
                const next = shots[index];
                if (next) setReading({ width: next.width });
              }}
              phone={phone}
            />
          </BoxMarks.Provider>
        </div>
      </Dialog>
    </section>
  );
}
