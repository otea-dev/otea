// The language pill is a real link to the other language's page. Where the visitor is on the landing travels with it: the section
// being read (the demos are three sections under one link of the nav, and the other language opens on the one he is in, not on the
// first), else the foot of the page (the story that closes it: no section of the nav is its own), else the top. The address's own
// hash is where he was when he arrived, not where he is: it is only kept where there is no landing to read (the docs, whose pill
// already points at the same page).
const SECTIONS = ['what', 'talk', 'handoff', 'phone', 'install', 'not'];
for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-lang-link]')) {
  const plain = a.getAttribute('href') ?? '';
  const place = () => {
    const story = document.getElementById('story-title');
    let hash = location.hash;
    if (story) {
      const bar = document.querySelector('.bar')?.getBoundingClientRect().height ?? 0;
      const line = bar + innerHeight * 0.3;
      hash = '';
      for (const id of SECTIONS) {
        const s = document.getElementById(id);
        if (s && s.getBoundingClientRect().top <= line) hash = `#${id}`;
      }
      const foot = document.querySelector('footer.foot');
      if (foot && foot.getBoundingClientRect().top <= line) hash = '#story-title';
    }
    a.setAttribute('href', plain.split('#')[0] + hash);
  };
  // pointer, keyboard and assistive technology all end in a click; the middle button and the context menu do not
  a.addEventListener('click', place);
  a.addEventListener('auxclick', place);
  a.addEventListener('contextmenu', place);
  a.addEventListener('focus', place);
}
