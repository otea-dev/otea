// The phone was captured as a touch screen (a coarse pointer that cannot hover), and the app's styles size and lay out
// for it. A page of the site is seen with a mouse, so the phone's page reads its style sheets as the touch screen
// would: a rule for a coarse pointer (or one that cannot hover) applies, and one for a fine pointer does not.
const YES = '(min-width: 0px)';
const NEVER = '(min-width: 100000px)';

export function asTouchScreen(doc: Document) {
  // (the film's pointer is a finger's ring here, never an arrow: scenes/engine.ts)
  doc.documentElement.dataset.touch = '';
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        const text = rule.media.mediaText;
        const next = text
          .replace(/\(\s*(?:any-)?pointer:\s*coarse\s*\)|\(\s*(?:any-)?hover:\s*none\s*\)/g, YES)
          .replace(/\(\s*(?:any-)?pointer:\s*fine\s*\)|\(\s*(?:any-)?hover:\s*hover\s*\)/g, NEVER);
        if (next !== text) rule.media.mediaText = next;
      }
      if ('cssRules' in rule) visit((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of doc.styleSheets) {
    try {
      visit(sheet.cssRules);
    } catch {
      // a sheet from another origin cannot be read, and the app has none
    }
  }
}
