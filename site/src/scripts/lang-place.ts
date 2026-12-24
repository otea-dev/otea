// The language link is a real link to the other language's page. Where the visitor is on the home travels
// with it: the install block once it is in the top part of the window, the journey once it has begun,
// else the top. The address's own hash is where they were on arriving, not where they are: it is kept
// only where there is no home to read (the docs, whose link already points at the same page).
for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-lang-link]')) {
  const plain = a.getAttribute('href') ?? '';
  const place = () => {
    const install = document.getElementById('instalar');
    let hash = location.hash;
    if (install) {
      const line = innerHeight * 0.3;
      const journey = document.getElementById('como-funciona');
      hash = '';
      if (journey && scrollY > innerHeight * 0.5) hash = '#como-funciona';
      if (install.getBoundingClientRect().top <= line) hash = '#instalar';
    }
    a.setAttribute('href', plain.split('#')[0] + hash);
  };
  // pointer, keyboard and assistive technology all end in a click; the middle button and the context menu do not
  a.addEventListener('click', place);
  a.addEventListener('auxclick', place);
  a.addEventListener('contextmenu', place);
  a.addEventListener('focus', place);
}
