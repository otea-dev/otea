// What a form draws besides boxes and arrows: its lines (lifelines, the line of time, the rows), the
// areas of its frames and its words. The words are elements, so they wrap and are read by a
// screen reader as they stand.

import { t } from '../../i18n/i18n.ts';
import type { Scene, Text } from './scene.ts';
import './forms.css';

export function FormShapes({ scene }: { scene: Scene }) {
  return (
    <g className="dl-form">
      {scene.areas.map((a) => (
        <rect
          key={a.key}
          className="dl-form-area"
          x={a.rect.x}
          y={a.rect.y}
          width={a.rect.w}
          height={a.rect.h}
          rx={14}
        />
      ))}
      {scene.lines.map((l) => (
        <line
          key={l.key}
          className="dl-form-line"
          data-kind={l.kind}
          x1={l.from.x}
          y1={l.from.y}
          x2={l.to.x}
          y2={l.to.y}
        />
      ))}
      {scene.dots.map((d) => (
        <circle key={`${d.x}:${d.y}`} className="dl-form-dot" cx={d.x} cy={d.y} r={4.5} />
      ))}
    </g>
  );
}

export function FormText({ text, id }: { text: Text; id?: string | undefined }) {
  const { kind, rect } = text;
  return (
    <div
      id={id}
      className="dl-form-text"
      data-kind={kind}
      data-align={text.align}
      data-hue={text.hue}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
    >
      <p>
        {kind === 'frame' && text.frame ? <b>{t(`live.frame.${text.frame}`)}</b> : null}
        {kind === 'branch' && text.frame ? (
          <b>{t(text.frame === 'together' ? 'live.frame.and' : 'live.frame.or')}</b>
        ) : null}
        {text.text ? <span>{text.text}</span> : null}
      </p>
    </div>
  );
}
