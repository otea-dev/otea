import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import type { HarnessFound, HarnessId } from '../../../src/core/assistant-link.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import { harnessNote } from '../link-words.ts';

// The agents of this computer on one lane, yours being the one its node stands on: what the server
// found, with what each lacks, and «Otro agente» with its command. A tap picks; the arrows only
// move the focus, so nothing connects by walking the list. While another one is picked and not saved,
// the node stays on the one connected and a line runs from it to the other: it reaches it when that
// one answers, goes back when it does not, and once saved the node is there.

function arrows(event: KeyboardEvent<HTMLDivElement>): void {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (!step || !(event.target instanceof HTMLButtonElement)) return;
  const all = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]')];
  const at = all.indexOf(event.target);
  if (at < 0) return;
  event.preventDefault();
  all[(at + step + all.length) % all.length]?.focus();
}

type Run = { from: string; to: string; top: number; height: number; down: boolean };

// Where the line goes, from the rows as they are laid out; kept after the draft ends, to leave.
function useRun(from: string | undefined, to: string | undefined) {
  const list = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState<Run>();
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !from || !to || from === to) return;
    const measure = () => {
      const middle = (id: string) => {
        const node = el.querySelector<HTMLElement>(`[data-harness="${id}"] .link-node`);
        const row = node?.parentElement;
        return node && row ? row.offsetTop + node.offsetTop + node.offsetHeight / 2 : undefined;
      };
      const [a, b] = [middle(from), middle(to)];
      if (a === undefined || b === undefined) return;
      setRun({ from, to, top: Math.min(a, b), height: Math.abs(b - a), down: b > a });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const look = new ResizeObserver(measure);
    look.observe(el);
    return () => look.disconnect();
  }, [from, to]);
  return { list, run };
}

export function HarnessList({
  harnesses,
  picked,
  draft,
  now,
  onPick,
  command,
  onCommand,
  onSubmitCommand,
  submitLabel,
  disabled = false,
}: {
  harnesses: readonly HarnessFound[];
  picked: HarnessId | undefined;
  // How the one picked is doing while it is not saved, and the one connected meanwhile.
  draft?: 'choose' | 'trying' | 'ready' | 'failed';
  now?: HarnessId | undefined;
  onPick: (harness: HarnessId) => void;
  command: string;
  onCommand: (command: string) => void;
  // Enter in the command's box, and the button beside it where the list is the only way to connect.
  onSubmitCommand: () => void;
  submitLabel?: string;
  disabled?: boolean;
}) {
  const { list, run } = useRun(now, draft ? picked : undefined);
  const saved = !draft && run?.to === picked;
  const row = (id: HarnessId, name: string, version: string | undefined, note: string) => (
    // biome-ignore lint/a11y/useSemanticElements: a row drawn whole as the choice
    <button
      key={id}
      type="button"
      className="link-row"
      role="radio"
      aria-checked={picked === id}
      data-harness={id}
      data-draft={picked === id ? draft : undefined}
      data-now={(draft && now === id) || undefined}
      disabled={disabled}
      onClick={() => onPick(id)}
    >
      <i className="link-node" aria-hidden="true" />
      <span className="link-name">
        <b>{name}</b>
        {version ? <code>{version}</code> : null}
      </span>
      <span className="link-note">
        {[draft && now === id ? t('link.list.now') : '', note].filter(Boolean).join(' · ')}
      </span>
    </button>
  );
  return (
    <div
      ref={list}
      className="link-list"
      role="radiogroup"
      aria-label={t('link.list.aria')}
      onKeyDown={arrows}
    >
      {run ? (
        <i
          key={`${run.from} ${run.to}`}
          className="link-run"
          aria-hidden="true"
          data-step={draft && now !== picked ? draft : 'gone'}
          style={{
            top: run.top,
            height: run.height,
            // Drawn from the one connected; it leaves towards the node: the new one's, once saved.
            transformOrigin: run.down === saved ? 'bottom' : 'top',
          }}
        />
      ) : null}
      {harnesses
        .filter((h) => h.id !== 'custom')
        .map((h) =>
          h.installed ? (
            row(h.id, h.name, h.version, harnessNote(h))
          ) : (
            <p key={h.id} className="link-row" data-missing="">
              <i className="link-node" aria-hidden="true" />
              <span className="link-name">
                <b>{h.name}</b>
              </span>
              <span className="link-note">
                {harnessNote(h)}
                {h.site ? (
                  <>
                    {' · '}
                    <a
                      href={h.site}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t('link.list.getOf', { name: h.name })}
                    >
                      {t('link.list.get')}
                    </a>
                  </>
                ) : null}
              </span>
            </p>
          ),
        )}
      {row('custom', t('link.custom.name'), undefined, t('link.custom.note'))}
      {picked === 'custom' && !disabled ? (
        <form
          className="link-command"
          onSubmit={(event) => {
            event.preventDefault();
            if (command.trim()) onSubmitCommand();
          }}
        >
          <input
            className="pj-input"
            value={command}
            aria-label={t('link.custom.aria')}
            placeholder="goose acp"
            spellCheck={false}
            autoCapitalize="off"
            onChange={(event) => onCommand(event.target.value)}
          />
          {submitLabel ? (
            <Button type="submit" size="sm" disabled={command.trim() === ''}>
              {submitLabel}
            </Button>
          ) : null}
          <small>{t('link.custom.speaks')}</small>
        </form>
      ) : null}
    </div>
  );
}
