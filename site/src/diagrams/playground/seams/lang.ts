// Which of its two languages the page is in: what its own `<html lang>` says. With no page (the
// tests), Spanish.
export const english = typeof document !== 'undefined' && document.documentElement.lang === 'en';

export const say = (es: string, en: string): string => (english ? en : es);
