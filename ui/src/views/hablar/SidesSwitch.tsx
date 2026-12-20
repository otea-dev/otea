import { t } from '../../i18n/i18n.ts';
import { IconButton } from '../../kit/index.ts';
import { keepLook, markPressed, otherLook, useWantedLook } from './sides-look.ts';

// The button over the right lane that sets the lanes together or apart. It names what a press does («Separar
// los carriles» / «Juntar los carriles»), draws what it will leave (two lanes, one far from the other or
// close), and a polite line says what it did, so a reader hears the result without finding it. It keeps
// the choice; the page moves the lanes when the choice changes (`useSides`).
export function SidesSwitch({ history }: { history: boolean | undefined }) {
  const look = useWantedLook(history);
  const to = otherLook(look);
  const label = t(to === 'apart' ? 'hablar.lanes.apart' : 'hablar.lanes.together');
  return (
    <>
      <IconButton
        className="sd-switch"
        aria-label={label}
        data-tip={label}
        data-to={to}
        data-guide="lanes-switch"
        onClick={() => {
          keepLook(to);
          markPressed();
        }}
      >
        <svg className="ic sd-ic" viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
          <path className="a" d="M3.25 2.25V13.75" />
          <circle className="a" cx="3.25" cy="10.5" r="2.15" />
          <g className="y">
            <path d="M12.75 2.25V13.75" />
            <circle className="ko" cx="12.75" cy="5.5" r="3.4" />
            <circle cx="12.75" cy="5.5" r="2.15" />
          </g>
        </svg>
      </IconButton>
      <span className="visually-hidden" role="status">
        {t(look === 'apart' ? 'hablar.lanes.isApart' : 'hablar.lanes.isTogether')}
      </span>
    </>
  );
}
