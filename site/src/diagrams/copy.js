/* Copying the guide for agents (the words come from guide.js), and the theme of a page brought back
   by the back button: it is read again, as it may have been changed on another page meanwhile. */
(() => {
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // a browser that does not let a page write the clipboard: the old way
    }
    const field = document.createElement('textarea');
    field.value = text;
    field.style.cssText = 'position:fixed;opacity:0';
    document.body.append(field);
    field.select();
    const done = document.execCommand('copy');
    field.remove();
    return done;
  };
  const said = document.querySelector('[data-said]');
  let hush;
  for (const button of document.querySelectorAll('[data-copy-guide]'))
    button.addEventListener('click', async () => {
      const done = await copy(window.DG_GUIDE);
      if (done) button.dataset.copied = '';
      said.textContent = done ? window.DG_SAY.copied : window.DG_SAY.not;
      button.focus();
      clearTimeout(hush);
      hush = setTimeout(() => {
        said.textContent = '';
        for (const x of document.querySelectorAll('[data-copied]')) delete x.dataset.copied;
      }, 4500);
    });

  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    let chosen = null;
    try {
      chosen = localStorage.getItem('starlight-theme');
    } catch {
      return;
    }
    if (
      (chosen === 'light' || chosen === 'dark') &&
      chosen !== document.documentElement.dataset.theme
    )
      location.reload();
  });
})();
