import { language, t } from '../i18n/i18n.ts';

// When the last look that answered did, as the line says it: «comprobado ahora» for a look of the last
// minute, «hoy a las 14:05», «ayer a las 18:40», else the day. The words are the page's language; the
// clock and the month follow it too. A time that cannot be formatted (a number no clock has) says
// nothing: the line never breaks for it.
const JUST_NOW_MS = 60_000;

const dayOf = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

export function checkedLabel(at: number, now: number): string {
  try {
    const lang = language();
    if (now - at < JUST_NOW_MS && at <= now + JUST_NOW_MS) return t('update.look.checked.now');
    const time = new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit' }).format(at);
    // «a la 1:07» but «a las 14:05»: the one o'clock hours take the singular.
    const one = lang === 'es' && new Date(at).getHours() === 1;
    const days = Math.round((dayOf(now) - dayOf(at)) / 86_400_000);
    if (days === 0)
      return t(one ? 'update.look.checked.todayOne' : 'update.look.checked.today', { time });
    if (days === 1) {
      return t(one ? 'update.look.checked.yesterdayOne' : 'update.look.checked.yesterday', {
        time,
      });
    }
    const date = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric' })
      .format(at)
      .replace(/\.$/, '');
    return t('update.look.checked.day', { date });
  } catch {
    return '';
  }
}
