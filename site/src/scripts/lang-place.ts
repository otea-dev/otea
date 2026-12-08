// The language pill is a real link to the other language's page. Where the visitor is on the landing travels with it:
// the block being read (the header marks it, `aria-current="location"`) or the hash already in the address, so the other
// language opens on the same section. The docs' pill already points at the same page; a hash there is kept too.
for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-lang-link]')) {
  const plain = a.getAttribute('href') ?? '';
  const place = () => {
    const read = document.querySelector<HTMLAnchorElement>(
      '.bar [data-nav][aria-current="location"]',
    );
    const hash = location.hash || (read ? new URL(read.href).hash : '');
    a.setAttribute('href', plain.split('#')[0] + hash);
  };
  // pointer, keyboard and assistive technology all end in a click; the middle button and the context menu do not
  a.addEventListener('click', place);
  a.addEventListener('auxclick', place);
  a.addEventListener('contextmenu', place);
  a.addEventListener('focus', place);
}
