// The frame of the phone itself (/scene/phone/screen/): a page of 390 px that the scene's own frame shows
// inside a phone. It plays nothing by itself: the scene drives it through `window.__phone`.
import { keepFitted } from '../fit-baked.ts';
import { guarded } from '../frame-kit.ts';
import { asTouchScreen } from '../touch-screen.ts';
import { type PhoneFrames, PhoneScreen } from './screen.ts';

guarded(async () => {
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const capture = (await import(`./frames/${lang}.json`)).default as { phone: PhoneFrames };
  asTouchScreen(document);
  const root = document.getElementById('root') as HTMLElement;
  const phone = new PhoneScreen(root, { ...capture.phone, lang, source: 'capture' });
  keepFitted(root);
  Object.assign(window, { __phone: phone });
  document.documentElement.dataset.phoneReady = '1';
});
