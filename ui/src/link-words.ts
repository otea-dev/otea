import type {
  AssistantLink,
  HarnessCheck,
  HarnessFound,
  HarnessId,
  LinkFailure,
  LinkFailureKind,
} from '../../src/core/assistant-link.ts';
import { language, t } from './i18n/i18n.ts';

// What the page says of the assistant's connection, in one place: Settings, the first time and the
// strip over the box say a failure with the same words.

// The failures whose own words are shown: a service's, and why an account cannot be used.
const SAYS: ReadonlySet<LinkFailureKind> = new Set(['refused', 'account']);

// `waiting`: a message of the person's has no answer yet.
export function failureParts(
  failure: Omit<LinkFailure, 'at'>,
  { name, waiting = false }: { name: string; waiting?: boolean },
): { what: string; kept: string; todo: string; said?: string } {
  const { kind, said } = failure;
  return {
    what: t(`live.fail.${kind}`, { name }),
    kept: t(waiting ? 'live.fail.waiting' : 'live.fail.kept'),
    // One that closed says when it answers, and the button beside it says the rest.
    todo: kind === 'ended' && waiting ? '' : t(`live.fail.${kind}.do`),
    ...(SAYS.has(kind) && said ? { said } : {}),
  };
}

// What happened, that what was written is kept, and what to do.
export function failureWords(failure: Omit<LinkFailure, 'at'>, name: string): string {
  const { what, kept, todo, said } = failureParts(failure, { name });
  return [what, kept, todo, said && `«${said}»`].filter(Boolean).join(' ');
}

// Why one that was only opened to see that it answers did not: nothing was written to it yet.
export function triedWords({ kind, said }: Omit<LinkFailure, 'at'>, name: string): string {
  const words = t(`link.tried.${kind}`, { name });
  return SAYS.has(kind) && said ? `${words} «${said}»` : words;
}

const FAILURE_KINDS: Record<LinkFailureKind, true> = {
  'not-found': true,
  'signed-out': true,
  protocol: true,
  silent: true,
  ended: true,
  refused: true,
  permission: true,
  account: true,
};

// A check that could not run answers `harness_failed`, its message the kind and, after a colon, the
// harness's own words: null for any other refusal.
export function harnessFailure(body: unknown): Omit<LinkFailure, 'at'> | null {
  const error = (body as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
  if (error?.code !== 'harness_failed' || typeof error.message !== 'string') return null;
  const [kind = '', ...rest] = error.message.split(': ');
  if (!Object.hasOwn(FAILURE_KINDS, kind)) return null;
  const said = rest.join(': ');
  return { kind: kind as LinkFailureKind, ...(said && { said }) };
}

// What is known of one agent beside its name: from its last check, never a list by name.
export function harnessNote(harness: HarnessFound): string {
  if (!harness.installed) return t('link.harness.missing');
  const lacks = (harness.check?.steps ?? [])
    .filter((s) => s.result === 'missing')
    .map((s) => t(`link.lacks.${s.step}`));
  return [
    harness.untried ? t('link.harness.untried') : '',
    lacks.length ? t('link.lacks', { what: lacks.join(t('link.lacks.join')) }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

// What the person should know before this agent opens in the project; none when there is nothing.
export function cautionWords(harness: HarnessFound | undefined, id?: HarnessId): string | null {
  // What the person's own command opens is known only once it runs.
  if (id === 'custom') return t('link.customPermissions');
  if (!harness) return null;
  const { name, brings, ownPermissions, writesHome } = harness;
  return (
    [
      brings?.length ? t('link.brings', { name, files: brings.join(', ') }) : '',
      ownPermissions ? t('link.ownPermissions', { name }) : '',
      writesHome ? t('link.writesHome', { name }) : '',
    ]
      .filter(Boolean)
      .join(' ') || null
  );
}

// What a check found that should work and does not; none when all of it does.
export function changedWords(check: HarnessCheck, name: string): string | null {
  const broken = check.steps.filter((s) => s.result === 'broken');
  if (!broken.length) return null;
  const words = t('link.state.changed', {
    count: broken.length,
    name,
    version: check.version,
    what: broken.map((s) => t(`link.lacks.${s.step}`)).join(t('link.lacks.join')),
  });
  // Said only when all of it was tried.
  return check.kind === 'full' ? `${words} ${t('link.state.rest')}` : words;
}

export type LinkStateLine = {
  // Which of the section's conditions it is: it decides the dot and what can be done.
  kind: 'busy' | 'elsewhere' | 'signed-out' | 'failed' | 'cannot' | 'changed' | 'ok' | 'untested';
  text: string;
};

function testedWhen(at: string, now: number): string {
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(Date.parse(at)) === day(now)) return t('link.state.today');
  const date = new Intl.DateTimeFormat(language(), { day: 'numeric', month: 'short' });
  return t('link.state.on', { date: date.format(Date.parse(at)) });
}

// The one line that says how the chosen agent is: what is happening to it now first, then what
// its last check of this version found.
export function linkStateLine(
  link: AssistantLink,
  check: HarnessCheck | undefined,
  o: {
    name: string;
    probing: boolean;
    now: number;
    // The version Otea's whole check last ran with, before it was released.
    checkedWith?: string | undefined;
  },
): LinkStateLine {
  const { name } = o;
  if (link.elsewhere) return { kind: 'elsewhere', text: t('link.state.elsewhere') };
  if (o.probing) return { kind: 'busy', text: t('link.state.probing', { name }) };
  if (link.state === 'starting') return { kind: 'busy', text: t('link.state.starting', { name }) };
  if (link.state === 'failed' && link.failure)
    return link.failure.kind === 'signed-out'
      ? { kind: 'signed-out', text: t('link.state.signedOut', { name }) }
      : { kind: 'failed', text: failureWords(link.failure, name) };
  const broken = (check?.steps ?? []).filter((s) => s.result === 'broken');
  const version = check?.version ?? '';
  if (broken.some((s) => s.step === 'start' || s.step === 'talk'))
    return { kind: 'cannot', text: t('link.state.cannot', { name, version }) };
  const changed = check && changedWords(check, name);
  if (changed) return { kind: 'changed', text: changed };
  if (check?.kind !== 'full') {
    const here = link.version ?? version;
    const text =
      !o.checkedWith || !here
        ? t('link.state.untested')
        : o.checkedWith === here
          ? t('link.state.same')
          : t('link.state.other', { with: o.checkedWith });
    return { kind: 'untested', text };
  }
  return { kind: 'ok', text: t('link.state.ok', { when: testedWhen(check.at, o.now) }) };
}
