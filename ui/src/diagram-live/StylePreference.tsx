// The person's usual style, on the Preferences page: the same three choices, and the small diagram
// they give.

import { t } from '../i18n/i18n.ts';
import { MiniDiagram } from './MiniDiagram.tsx';
import { StyleChoices } from './StylePanel.tsx';
import { keepStyle, useStyle } from './style-pref.ts';
import './looks.css';

export function StylePreference() {
  const style = useStyle();
  return (
    <div className="dl-preference">
      <StyleChoices style={style} onStyle={keepStyle} />
      <MiniDiagram style={style} />
      <p className="gnote">{t('style.prefNote')}</p>
    </div>
  );
}
