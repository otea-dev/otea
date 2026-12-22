// A send-back from the review takes its notes as the reason: the page's own box for the reason
// opens (it always does, and it is where the move is made), and the notes are written in it and sent,
// so the person is asked nothing twice. Prototype: the page's box is driven from outside; the real
// build passes the reason to the move.

const frame = (): Promise<void> => new Promise((go) => requestAnimationFrame(() => go()));

// The page's open box for a reason: a text area that is not the review's own, and the button that
// sends it.
function boxOf(): { area: HTMLTextAreaElement; send: HTMLButtonElement | null } | null {
  const area = [...document.querySelectorAll<HTMLTextAreaElement>('textarea')].find(
    (a) => !a.closest('.rv') && a.offsetParent !== null && a.value === '',
  );
  if (!area) return null;
  const holder =
    area.closest<HTMLElement>('form, [role="dialog"], .notes-slot, .p-sb') ?? area.parentElement;
  const send =
    [...(holder?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      (b) => /^(Enviar|Send)\b/.test(b.textContent?.trim() ?? '') && !b.closest('.rv'),
    ) ?? null;
  return { area, send };
}

const setValue = (area: HTMLTextAreaElement, text: string): void => {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  set?.call(area, text);
  area.dispatchEvent(new Event('input', { bubbles: true }));
};

// Waits for the page's box, writes the notes in it, lets them be seen a moment and sends.
export async function writeReason(text: string, seenMs = 480): Promise<boolean> {
  let box = boxOf();
  for (let i = 0; i < 90 && !box; i++) {
    await frame();
    box = boxOf();
  }
  if (!box) return false;
  setValue(box.area, text);
  await new Promise((go) => window.setTimeout(go, seenMs));
  // The box may have re-drawn while the text went in.
  const now = boxOf() ?? { area: box.area, send: box.send };
  const send = now.send ?? box.send;
  if (!send || send.disabled) return false;
  send.click();
  return true;
}
